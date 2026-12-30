import { describe, expect, it, vi } from "vitest";

import { AccessDeniedError, BudgetExceededError, GuardedHttpClient, HttpFetchError, type HttpDeps, type LedgerEntry } from "../../src/ingest/http.js";
import { SourceBlockedError, getSource } from "../../src/registry/sources.js";

const source = getSource("openfootball-football-json");
const URL_OK = "https://raw.githubusercontent.com/openfootball/football.json/abc/2025-26/en.1.json";

function harness(responses: Array<Response | Error>, overrides: Partial<HttpDeps> = {}) {
  const ledger: LedgerEntry[] = [];
  const sleeps: number[] = [];
  let clock = 1_000;
  const queue = [...responses];
  const fetchMock = vi.fn(async () => {
    const next = queue.shift();
    if (!next) throw new Error("no response queued");
    if (next instanceof Error) throw next;
    return next;
  });
  const deps: HttpDeps = {
    fetch: fetchMock as unknown as typeof fetch,
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    now: () => clock,
    requestsToday: async () => ledger.length,
    record: async (entry) => { ledger.push(entry); },
    ...overrides,
  };
  return { client: new GuardedHttpClient(source, deps), ledger, sleeps, fetchMock };
}

describe("GuardedHttpClient", () => {
  it("refuses to be built for a blocked source", () => {
    const { fetchMock } = harness([]);
    expect(() => new GuardedHttpClient(getSource("the-odds-api"), { fetch: fetchMock } as never)).toThrow(SourceBlockedError);
  });

  it("refuses an undeclared host before any request", async () => {
    const { client, fetchMock } = harness([]);
    await expect(client.get("https://www.espn.com/data")).rejects.toThrow(/not an allowed host/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses plain HTTP", async () => {
    await expect(harness([]).client.get("http://raw.githubusercontent.com/x")).rejects.toThrow(/non-HTTPS/);
  });

  it("sends no credentials and refuses to follow redirects by itself", async () => {
    const { client, fetchMock } = harness([new Response("{}")]);
    await client.get(URL_OK);
    const init = (fetchMock.mock.calls as unknown as Array<[string, RequestInit]>)[0]![1];
    expect(init.redirect).toBe("manual");
    expect(Object.keys(init.headers as object).sort()).toEqual(["Accept", "User-Agent"]);
  });

  it("limits the Actions token to OpenFootball API calls and keeps it out of the ledger", async () => {
    const urls = [
      "https://api.github.com/repos/openfootball/football.json/commits?per_page=100",
      URL_OK,
      "https://api.github.com/repos/openfootball/football.json-other/commits",
      "https://api.github.com:8443/repos/openfootball/football.json/commits",
    ];
    const { client, fetchMock, ledger } = harness(urls.map(() => new Response("{}")), { openfootballToken: "test-token" });
    for (const url of urls) await client.get(url);
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(calls.map(([, init]) => new Headers(init.headers).get("authorization")))
      .toEqual(["Bearer test-token", null, null, null]);
    expect(JSON.stringify(ledger)).not.toContain("test-token");
  });

  it("does not retry a denied authenticated GitHub request anonymously", async () => {
    const { client, fetchMock } = harness([new Response(null, { status: 403 })], { openfootballToken: "test-token" });
    await expect(client.get("https://api.github.com/repos/openfootball/football.json/commits")).rejects.toThrow(AccessDeniedError);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("stops on a redirect", async () => {
    const { client, ledger } = harness([new Response(null, { status: 302, headers: { location: "https://elsewhere.example" } })]);
    await expect(client.get(URL_OK)).rejects.toThrow(HttpFetchError);
    expect(ledger[0]?.outcome).toBe("redirect_refused");
  });

  it.each([401, 403, 451])("does not retry a %i", async (status) => {
    const { client, fetchMock, ledger } = harness([new Response(null, { status })]);
    await expect(client.get(URL_OK)).rejects.toThrow(AccessDeniedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(ledger[0]?.outcome).toBe("access_denied");
  });

  it("honours Retry-After on a 429", async () => {
    const { client, sleeps } = harness([new Response(null, { status: 429, headers: { "retry-after": "7" } }), new Response("{}")]);
    await client.get(URL_OK);
    expect(sleeps).toContain(7000);
  });

  it("backs off on a 5xx and gives up after four attempts", async () => {
    const failing = Array.from({ length: 4 }, () => new Response(null, { status: 503 }));
    const { client, fetchMock, ledger } = harness(failing);
    await expect(client.get(URL_OK)).rejects.toThrow(/after 4 attempts/);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(ledger).toHaveLength(4);
  });

  it("retries a network error", async () => {
    const { client, ledger } = harness([new Error("reset"), new Response("{}")]);
    await client.get(URL_OK);
    expect(ledger.map((entry) => entry.outcome)).toEqual(["network_error", "ok"]);
  });

  it("does not retry a 404", async () => {
    const { client, fetchMock } = harness([new Response(null, { status: 404 })]);
    await expect(client.get(URL_OK)).rejects.toThrow(/404/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("throttles to the declared interval", async () => {
    const { client, sleeps } = harness([new Response("{}"), new Response("{}")]);
    await client.get(URL_OK);
    await client.get(URL_OK);
    expect(sleeps).toEqual([source.quota.minIntervalMs]);
  });

  it("stops at the daily budget, and counts retries against it", async () => {
    const atLimit = harness([], { requestsToday: async () => source.quota.maxRequestsPerDay });
    await expect(atLimit.client.get(URL_OK)).rejects.toThrow(BudgetExceededError);
    expect(atLimit.fetchMock).not.toHaveBeenCalled();

    let used = source.quota.maxRequestsPerDay - 2;
    const retrying = harness(Array.from({ length: 4 }, () => new Response(null, { status: 500 })), { requestsToday: async () => used++ });
    await expect(retrying.client.get(URL_OK)).rejects.toThrow(BudgetExceededError);
    expect(retrying.fetchMock).toHaveBeenCalledTimes(2);
  });
});
