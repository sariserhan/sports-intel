import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres, { type Sql } from "postgres";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchBooks, type Books } from "../../src/dashboard/books.js";
import type { Board, BoardGame } from "../../src/dashboard/builder.js";
import { createIntelDatabase, databaseUrl } from "./harness.js";

let database: Awaited<ReturnType<typeof createIntelDatabase>>;
let sql: Sql;
let dir: string;

beforeEach(async () => {
  database = await createIntelDatabase();
  sql = database.sql;
  dir = await mkdtemp(join(tmpdir(), "books-"));
});
afterEach(async () => {
  await database.drop();
  await rm(dir, { recursive: true, force: true });
});

const now = new Date();
const soon = new Date(now.getTime() + 6 * 3_600_000).toISOString();
const event = (home: string, away: string, prices: [number, number, number?]) => ({
  id: `${home}-${away}`, sport_key: "x", commence_time: soon, home_team: home, away_team: away,
  bookmakers: [{ key: "betmgm", last_update: now.toISOString(), markets: [{ key: "h2h", outcomes: [
    { name: home, price: prices[0] }, { name: away, price: prices[1] }, ...(prices[2] ? [{ name: "Draw", price: prices[2] }] : [])] }] }],
});
const game = (competition: string, home: string, away: string): BoardGame => ({
  id: competition, sport: "x", competition, kickoff: soon.slice(0, 16) + "Z", home, away, hold: { home: [], away: [], total: [] },
  legs: [{ m: "winner", s: "home", l: null, t: `${home} to win`, p: 2, f: 0.5, c: 0.5, u: true }],
});
const board: Board = { games: [game("nba", "LA Clippers", "Boston Celtics"), game("eng.1", "Arsenal", "Chelsea")], history: {} };

async function storeSoccer(price = 1.9) {
  const [run] = await sql<{ id: string }[]>`insert into ingest_runs (source_id, job, parser_version) values ('the-odds-api-free', 'test', 't') returning id`;
  const body = Buffer.from(JSON.stringify([event("Arsenal", "Chelsea", [price, 4.2, 3.6])]));
  await sql`insert into source_artifacts (source_id, logical_path, sha256, byte_size, body, first_run_id)
    values ('the-odds-api-free', 'en.1/2026-12-03T05.json', ${String(price)}, ${body.length}, ${body}, ${run!.id})`;
}

describe("other books' prices", () => {
  it("reads the stored soccer prices as the first query of a fresh connection, with a cache", async () => {
    // books:fetch opens its own connection, and this query is its first: a text[] parameter went out
    // as "" there ("malformed array literal"), and Build a slip kept old prices.
    vi.stubEnv("INTEL_CACHE_DIR", dir);
    vi.stubEnv("INTEL_CACHE_KEY", "test-only");
    try {
      await storeSoccer();
      for (let round = 0; round < 2; round++) {   // first with no cache, then with one key cached
        const fresh = postgres(databaseUrl(database.name), { max: 1, onnotice: () => {} });
        try {
          const books = await fetchBooks(fresh, { board: null, path: join(dir, "books.json"), now });
          expect(books.soccer["en.1"]!.events).toHaveLength(1);
        } finally { await fresh.end({ timeout: 2 }); }
      }
    } finally { vi.unstubAllEnvs(); }
  });

  it("reuses exact price files, rechecks corrections and expiry, and tolerates a lost cache key", async () => {
    vi.stubEnv("INTEL_CACHE_DIR", dir);
    vi.stubEnv("INTEL_CACHE_KEY", "test-only");
    try {
      const read = (at = now) => fetchBooks(sql, { board: null, path: join(dir, "books.json"), now: at });
      await storeSoccer();
      const first = await read();
      expect(first.soccer["en.1"]!.events).toHaveLength(1);
      expect(await read()).toEqual(first);
      vi.stubEnv("INTEL_CACHE_KEY", "rotated");
      expect(await read()).toEqual(first);
      await storeSoccer(2.1);
      const updated = await read();
      expect(updated.soccer["en.1"]!.events[0]!.books.betmgm!.h2h!.home).toBe(2.1);
      expect(await read()).toEqual(updated);
      expect(await read(new Date(now.getTime() + 48 * 3600000))).toMatchObject({ soccer: {}, wide: {} });
    } finally { vi.unstubAllEnvs(); }
  });

  it("reads soccer from the stored price files and calls the American sports within the spare credits", async () => {
    await storeSoccer();
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify([event("Los Angeles Clippers", "Boston Celtics", [2.2, 1.7])]), {
        status: 200, headers: { "content-type": "application/json", "x-requests-used": "41", "x-requests-remaining": "459", "x-requests-last": "1" },
      });
    }) as typeof fetch;
    const path = join(dir, "books.json");
    const books = await fetchBooks(sql, { apiKey: "secret-key", board, path, now, fetchImpl: fake });

    expect(books.soccer["en.1"]!.events[0]!.books.betmgm!.h2h).toEqual({ home: 1.9, away: 4.2, draw: 3.6 });
    expect(Object.keys(books.sports)).toEqual(["basketball_nba"]);
    expect(books.credits).toMatchObject({ used: 0, spent: 1 });
    expect(calls).toHaveLength(1);
    expect(decodeURIComponent(calls[0]!)).toContain("basketball_nba/odds?bookmakers=betmgm,draftkings,fanduel,betrivers,espnbet,hardrockbet,ballybet,betparx,pinnacle&markets=h2h");
    expect(JSON.parse(await readFile(path, "utf8")) as Books).toEqual(books);

    // The key never reaches a stored URL; the account's count goes where the soccer ceiling reads it.
    const ledger = await sql<{ url: string; source_id: string }[]>`select url, source_id from request_ledger`;
    expect(ledger).toHaveLength(1);
    expect(ledger[0]!.source_id).toBe("the-odds-api-books");
    expect(ledger[0]!.url).not.toContain("secret-key");
    expect(await sql`select source_id, used, last_call from odds_quota_log`).toEqual([{ source_id: "the-odds-api-free", used: 41, last_call: 1 }]);
    expect(await sql`select status from ingest_run_outcomes o join ingest_runs r on r.id = o.run_id where r.source_id = 'the-odds-api-books'`).toEqual([{ status: "succeeded" }]);
  });

  it("counts its request limit by UTC day, so yesterday's calls do not block today's", async () => {
    const [run] = await sql<{ id: string }[]>`insert into ingest_runs (source_id, job, parser_version) values ('the-odds-api-books', 'test', 't') returning id`;
    const midnight = Date.parse(now.toISOString().slice(0, 10) + "T00:00:00Z");
    const log = (at: number) => sql`insert into request_ledger (run_id, source_id, url, host, attempt, http_status, outcome, bytes, requested_at)
      select ${run!.id}, 'the-odds-api-books', 'https://api.the-odds-api.com/x', 'api.the-odds-api.com', 1, 200, 'ok', 1, ${new Date(at)} from generate_series(1, 6)`;
    let calls = 0;
    const fake = (async () => { calls += 1; return new Response(JSON.stringify([event("Los Angeles Clippers", "Boston Celtics", [2.2, 1.7])]), { status: 200, headers: { "content-type": "application/json" } }); }) as typeof fetch;
    const read = (name: string) => fetchBooks(sql, { apiKey: "k", board, path: join(dir, name), now, fetchImpl: fake });
    await log(midnight - 1000);
    expect(Object.keys((await read("a.json")).sports)).toEqual(["basketball_nba"]);
    const before = calls;
    await log(midnight);
    await read("b.json");
    expect(calls).toBe(before);
  });

  it("remembers when a sport was priced after its games have started", async () => {
    const path = join(dir, "books.json");
    const at = new Date(now.getTime() - 3_600_000).toISOString();
    await writeFile(path, JSON.stringify({ fetched: at, soccer: {}, credits: null, note: null,
      sports: { basketball_nba: { at, markets: ["h2h"], events: [{ home: "A", away: "B", commence: at, books: {} }] } } }));
    expect((await fetchBooks(sql, { board: null, path, now })).sports).toEqual({ basketball_nba: { at, markets: ["h2h"], events: [] } });
  });

  it("spends nothing when the shared budget is exhausted", async () => {
    await sql`insert into odds_quota_log (source_id, used, remaining, last_call) values ('the-odds-api-free', 500, 0, 2)`;
    const fake = (async () => { throw new Error("no call expected"); }) as typeof fetch;
    const books = await fetchBooks(sql, { apiKey: "secret-key", board, path: join(dir, "books.json"), now, fetchImpl: fake });
    expect(books.credits).toMatchObject({ used: 500, allowance: 0, spent: 0 });
    expect(books.note).toMatch(/No credits spare/);
    expect(await sql`select count(*)::int as n from ingest_runs where source_id = 'the-odds-api-books'`).toEqual([{ n: 0 }]);
  });

  it("without a key keeps the stored soccer prices and says why", async () => {
    await storeSoccer();
    const books = await fetchBooks(sql, { board, path: join(dir, "books.json"), now });
    expect(Object.keys(books.soccer)).toEqual(["en.1"]);
    expect(books.credits).toBeNull();
    expect(books.note).toMatch(/ODDS_API_KEY/);
  });
});
