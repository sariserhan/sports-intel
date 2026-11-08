import { describe, expect, it } from "vitest";

import { arrangePredictions, type Dashboard } from "../../src/dashboard/data.js";
import { escapeHtml, lateness, profitChart, renderDashboard, transferBars, triple } from "../../src/dashboard/page.js";
import { dashboardHandler, isLocalRequest } from "../../src/dashboard/server.js";

const PORT = 4310;
const local = { host: `127.0.0.1:${PORT}` };

const bet = (overrides: Partial<Dashboard["bets"][number]> = {}): Dashboard["bets"][number] => ({
  code: "en.1", home: "Arsenal FC", away: "Chelsea FC", selection: "home", odds: 2, model: 0.6, market: 0.5, expected: 0.2, stake: 10, kickoff: new Date("2026-11-07T15:00:00Z"), profit: null, score: null, state: "waiting", ...overrides,
});

function dashboard(overrides: Partial<Dashboard> = {}) {
  return {
    loadedAt: new Date("2026-11-07T15:00:00Z"), runs: [], bets: [], predictions: [], transfer: [], counts: { usable: 0, fixtures: 0 },
    ledger: { verified: true, forecasts: 180, decisions: 44, bets: 16, oddsRows: 25233, artifacts: 20 },
    forward: { totals: { fixtures: 45, predictions: 180 }, freshness: [] },
    forecasts: { settled: 0, scores: [], byType: [], underdogs: [], calibration: [] },
    paper: { pause: { status: "paused", recorded_at: new Date("2026-11-07T09:28:53Z") }, paper: null, roiInterval: null, coverage: [], budget: { storageMb: 1, transferMb: 1, computeCuHours: 0, oddsCredits: 1 } },
    ...overrides,
  } as unknown as Dashboard;
}

function call(handler: ReturnType<typeof dashboardHandler>, request: { url?: string; method?: string; headers?: Record<string, string> }) {
  return new Promise<{ status: number; body: string; headers: Record<string, string> }>((resolve) => {
    let [status, headers] = [0, {} as Record<string, string>];
    const response = {
      writeHead(code: number, sent: Record<string, string>) { [status, headers] = [code, sent]; return response; },
      end(body: string) { resolve({ status, body, headers }); },
    };
    void handler({ url: "/", method: "GET", headers: local, ...request } as never, response as never);
  });
}

describe("predictions", () => {
  const forecast = (model: string, market: string, probabilities: Record<string, number>, overrides = {}) => ({
    key: "en.1|a|b", code: "en.1", home: "Arsenal FC", away: "Chelsea FC", kickoff: new Date("2026-11-08T16:30:00Z"), day: "2026-11-08", model, market, probabilities, dc: null, outcome: null, ft_home: 2, ft_away: 1, ...overrides,
  });

  it("puts every model's forecast for a match on one row, beside the market and the study's decision", () => {
    const [match] = arrangePredictions([
      forecast("lightgbm", "1x2", { home: 0.5, draw: 0.3, away: 0.2 }, { dc: { home: 0.4, draw: 0.3, away: 0.3 } }), forecast("elo", "1x2", { home: 0.6, draw: 0.2, away: 0.2 }),
      forecast("lightgbm", "over25", { yes: 0.55, no: 0.45 }), forecast("lightgbm", "btts", { yes: 0.6, no: 0.4 }),
    ], [{ key: "en.1|a|b", kickoff: new Date("2026-11-07T20:00:00Z"), market: { probabilities: { home: 0.45, draw: 0.3, away: 0.25 }, books: 20, observedAt: new Date() } } as never], [{ key: "en.1|a|b", decision: "bet", selection: "home", odds: "2.10" }]);
    expect(match).toMatchObject({ day: "2026-11-07", lightgbm: { home: 0.5 }, elo: { home: 0.6 }, dixonColes: { home: 0.4 }, market: { books: 20 }, over25: 0.55, btts: 0.6, decision: { bet: true, odds: 2.1 } });
  });

  it("shows a score only once the forecast is settled", () => {
    const open = arrangePredictions([forecast("lightgbm", "1x2", { home: 0.5, draw: 0.3, away: 0.2 })], [], []);
    expect(open[0]).toMatchObject({ outcome: null, score: null, market: null, decision: null });
    const settled = arrangePredictions([forecast("lightgbm", "1x2", { home: 0.5, draw: 0.3, away: 0.2 }, { outcome: "home" })], [], []);
    expect(settled[0]).toMatchObject({ outcome: "home", score: "2-1" });
  });

  it("bolds the likeliest outcome", () => {
    expect(triple({ home: 0.2, draw: 0.3, away: 0.5 }, "Elo")).toContain("20 · 30 · <b>50</b>");
    expect(triple(null, "Elo")).toContain("none");
  });
});

describe("the page", () => {
  it("escapes everything that came from a source", () => {
    expect(escapeHtml(`<script>"'&`)).not.toMatch(/[<>"']/);
    expect(renderDashboard(dashboard({ bets: [bet({ home: "<script>alert(1)</script>" })] }))).not.toContain("<script>alert");
  });

  it("says plainly when nothing has settled, and invents no figures", () => {
    const page = renderDashboard(dashboard());
    expect(page).toContain("No match is settled yet");
    expect(page).toContain("No bet has settled");
    expect(page).not.toContain("NaN");
    expect(page).not.toContain("undefined");
  });

  it("raises a failed ledger, a lapsed pause and a missing run instead of hiding them", () => {
    const page = renderDashboard(dashboard({ ledger: { verified: false, message: "The ledger does not verify" }, runs: null, paper: { ...dashboard().paper, pause: undefined } }));
    expect(page).toContain("CHANGED");
    expect(page).toContain("NOT PAUSED");
    expect(page).toContain("gh command is unavailable");
  });

  it("keeps the actual start time and only measures from the planned slot", () => {
    expect(lateness({ event: "schedule", startedAt: "2026-11-07T11:47:09Z" })).toBe("6h 30m after the 05:17 slot");
    expect(lateness({ event: "workflow_dispatch", startedAt: "2026-11-07T11:47:09Z" })).toBeNull();
  });

  it("adds up profit in the order matches were played", () => {
    expect(profitChart([bet({ profit: 10, state: "won" }), bet({ profit: -10, state: "lost" }), bet()])).toContain("after 2 bets: $0.00");
  });

  it("leaves what Neon received out of the outbound bars", () => {
    const bars = transferBars([{ kind: "wire-out:collect", runs: 1, bytes: 1_048_576 }, { kind: "wire-in:collect", runs: 1, bytes: 99_048_576 }]);
    expect(bars).toContain("collect");
    expect(bars).toContain("1.00 MB");
    expect(bars).not.toContain("wire-in");
  });
});

describe("the server", () => {
  it("answers only on this machine's own names", () => {
    expect(isLocalRequest(local, PORT)).toBe(true);
    expect(isLocalRequest({ host: `localhost:${PORT}` }, PORT)).toBe(true);
    expect(isLocalRequest({ host: `evil.example:${PORT}` }, PORT)).toBe(false);
    expect(isLocalRequest({}, PORT)).toBe(false);
    expect(isLocalRequest({ ...local, origin: "https://evil.example" }, PORT)).toBe(false);
  });

  it("refuses another site, and blocks scripts from elsewhere", async () => {
    let loads = 0;
    const handler = dashboardHandler(() => { loads += 1; return Promise.resolve(dashboard()); }, () => "page", PORT);
    expect((await call(handler, { headers: { host: "evil.example" } })).status).toBe(403);
    expect((await call(handler, { url: "/refresh", method: "POST", headers: { ...local, origin: "https://evil.example" } })).status).toBe(403);
    expect(loads).toBe(0);
    expect((await call(handler, {})).headers["content-security-policy"]).toContain("default-src 'none'");
  });

  it("lets the browser name its own origin, or the Refresh button is refused", async () => {
    // Under no-referrer, browsers send "Origin: null" with a form post.
    const handler = dashboardHandler(() => Promise.resolve(dashboard()), () => "page", PORT);
    expect((await call(handler, {})).headers["referrer-policy"]).toBe("same-origin");
    expect(isLocalRequest({ ...local, origin: "null" }, PORT)).toBe(false);
  });

  it("holds one copy, so looking at the page costs no transfer", async () => {
    let [clock, loads] = [1_000_000, 0];
    const handler = dashboardHandler(() => { loads += 1; return Promise.resolve(dashboard()); }, () => "page", PORT, () => clock);
    await call(handler, {});
    await call(handler, {});
    expect(loads).toBe(1);
    await call(handler, { url: "/refresh", method: "POST" });
    expect(loads).toBe(1);
    clock += 60_000;
    expect((await call(handler, { url: "/refresh", method: "POST" })).status).toBe(303);
    expect(loads).toBe(2);
  });

  it("offers no route that changes anything", async () => {
    const handler = dashboardHandler(() => Promise.resolve(dashboard()), () => "page", PORT);
    expect((await call(handler, { url: "/refresh" })).status).toBe(404);
    expect((await call(handler, { url: "/data", method: "POST" })).status).toBe(404);
  });
});
