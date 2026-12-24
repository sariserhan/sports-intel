import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Sql } from "postgres";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Board, BoardGame } from "../../src/dashboard/builder.js";
import { fetchExchanges, type Exchanges } from "../../src/dashboard/exchanges.js";
import { createIntelDatabase } from "./harness.js";

let database: Awaited<ReturnType<typeof createIntelDatabase>>;
let sql: Sql;
let dir: string;
beforeEach(async () => { database = await createIntelDatabase(); sql = database.sql; dir = await mkdtemp(join(tmpdir(), "ex-")); });
afterEach(async () => { await database.drop(); await rm(dir, { recursive: true, force: true }); });

const now = new Date();
const soon = new Date(now.getTime() + 6 * 3_600_000).toISOString();
const game = (competition: string, home: string, away: string): BoardGame => ({
  id: competition, sport: "x", competition, kickoff: soon.slice(0, 16) + "Z", home, away, hold: { home: [], away: [], total: [] },
  legs: [{ m: "winner", s: "home", l: null, t: `${home} to win`, p: 2, f: 0.5, c: 0.5, u: true }],
});
const board: Board = { games: [game("nba", "Phoenix Suns", "Sacramento Kings"), game("eng.1", "Arsenal", "Chelsea")], history: {} };
const end = new Date(Date.parse(soon) + 3 * 3_600_000).toISOString();

describe("Kalshi and Polymarket US prices", () => {
  it("asks only the public market data for the board's leagues, with no key, and logs every request", async () => {
    const urls: string[] = []; const headers: Array<Record<string, string>> = [];
    const fake = (async (url: string, init?: RequestInit) => {
      urls.push(url); headers.push(Object.fromEntries(new Headers(init?.headers).entries()));
      const body = url.includes("kalshi")
        ? { cursor: "", events: url.includes("KXNBAGAME") ? [{ title: "Sacramento vs Phoenix", markets: [{ yes_sub_title: "Phoenix", yes_ask_dollars: "0.61", yes_bid_dollars: "0.60", expected_expiration_time: end }] }] : [] }
        : { events: url.includes("leagues/nba") ? [{ title: "SAC Kings vs. PHO Suns", startTime: soon, markets: [{ marketType: "moneyline", bestBidQuote: { value: "0.38" }, bestAskQuote: { value: "0.40" }, marketSides: [{ long: true, team: { name: "Sacramento Kings" } }, { long: false, team: { name: "Phoenix Suns" } }] }] }] : [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const path = join(dir, "exchanges.json");
    const ex = await fetchExchanges(sql, { board, path, now, fetchImpl: fake });

    expect(urls.filter(u => u.includes("kalshi")).every(u => new URL(u).hostname === "external-api-read.kalshi.com")).toBe(true);
    expect(urls.filter((u) => u.includes("kalshi")).map((u) => new URL(u).searchParams.get("series_ticker")).sort()).toEqual(["KXEPLGAME", "KXNBAGAME"]);
    expect(urls.some((u) => u.includes("gateway.polymarket.us/v2/leagues/nba/events"))).toBe(true);
    expect(urls.some((u) => u.includes("gateway.polymarket.us/v2/sports/soccer/events"))).toBe(true);
    // No account keys or signatures ever leave.
    for (const h of headers) expect(Object.keys(h).some((k) => /kalshi-access|x-pm-|authorization/i.test(k))).toBe(false);
    expect(ex.kalshi).toHaveLength(1);
    expect(ex.polymarket[0]).toMatchObject({ home: "Sacramento Kings", away_ask: { ask: 0.62 } });
    expect(JSON.parse(await readFile(path, "utf8")) as Exchanges).toEqual(ex);
    const ledger = await sql<{ source_id: string; n: number }[]>`select source_id, count(*)::int as n from request_ledger group by 1 order by 1`;
    expect(ledger).toEqual([{ source_id: "kalshi-public", n: 2 }, { source_id: "polymarket-us-public", n: 2 }]);
    expect(await sql`select r.source_id, o.status from ingest_run_outcomes o join ingest_runs r on r.id = o.run_id order by 1`).toEqual([
      { source_id: "kalshi-public", status: "succeeded" }, { source_id: "polymarket-us-public", status: "succeeded" }]);
  });
});
