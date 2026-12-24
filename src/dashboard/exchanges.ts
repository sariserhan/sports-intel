import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { Sql } from "postgres";

import { GuardedHttpClient } from "../ingest/http.js";
import { ledgerDeps } from "../ingest/pipeline.js";
import { getSource } from "../registry/sources.js";
import { findEvent } from "./books.js";
import type { Board } from "./builder.js";

/**
 * Kalshi's and Polymarket US's prices for each game winner on the board, beside DraftKings'. Both
 * publish market data without a key, so the owner's API keys are never used here: nothing touches
 * their accounts. A price is the cost of one contract that pays $1 if the side wins (the best ask),
 * in dollars, before the exchange's fee; the page adds the fee. Writes research/out/exchanges.json.
 * The owner read both exchanges' terms on 2026-12-03 and confirmed personal automated use and
 * storing prices are allowed (registry: kalshi-public, polymarket-us-public).
 */
export const EXCHANGES_PATH = "research/out/exchanges.json";
export const KALSHI_SOURCE_ID = "kalshi-public";
export const POLYMARKET_SOURCE_ID = "polymarket-us-public";
const KALSHI = "https://external-api-read.kalshi.com/trade-api/v2";
const POLY = "https://gateway.polymarket.us/v2";

/** Board competition to Kalshi's game-winner series, read from GET /series?category=Sports on 2026-12-03. */
export const KALSHI_SERIES: Readonly<Record<string, string[]>> = {
  nba: ["KXNBAGAME"], nhl: ["KXNHLGAME"], nfl: ["KXNFLGAME"], "mens-college-basketball": ["KXNCAAMBGAME"], "college-football": ["KXNCAAFGAME"],
  "eng.1": ["KXEPLGAME"], "eng.2": ["KXEFLCHAMPIONSHIPGAME"], "eng.3": ["KXEFLL1GAME"], "eng.4": ["KXEFLL2GAME"], "eng.fa": ["KXFACUPGAME"],
  "esp.1": ["KXLALIGAGAME"], "esp.2": ["KXLALIGA2GAME"], "esp.copa_del_rey": ["KXCOPADELREYGAME"], "ita.1": ["KXSERIEAGAME"], "ita.coppa_italia": ["KXCOPPAITALIAGAME"],
  "ger.1": ["KXBUNDESLIGAGAME"], "ger.2": ["KXBUNDESLIGA2GAME"], "ger.dfb_pokal": ["KXDFBPOKALGAME"], "fra.1": ["KXLIGUE1GAME"], "ned.1": ["KXEREDIVISIEGAME"],
  "tur.1": ["KXSUPERLIGGAME"], "ksa.1": ["KXSAUDIPLGAME"], "sco.1": ["KXSCOTTISHPREMGAME"], "aut.1": ["KXAUTBUNDESGAME"], "den.1": ["KXDANISHSUPERLIGAGAME", "KXDENSUPERLIGAGAME"],
  "bra.1": ["KXBRASILEIROGAME"], "bel.1": ["KXBELGIANPLGAME"], "usa.1": ["KXMLSGAME"], "uefa.champions": ["KXUCLGAME"], "uefa.europa": ["KXUELGAME"], "uefa.europa.conf": ["KXUECLGAME"],
  "jpn.1": ["KXJLEAGUEGAME"], "rsa.1": ["KXSAPSLGAME"], "aus.1": ["KXALEAGUEGAME"], "nor.1": ["KXELITESERIENGAME"], "swe.1": ["KXALLSVENSKANGAME"],
  "chi.1": ["KXCHLLDPGAME"], "arg.1": ["KXARGPREMDIVGAME"], "fra.2": ["KXLIGUE2GAME"], "ned.2": ["KXEERSTEDIVGAME"], "sco.2": ["KXSCOCHAMPGAME"],
};
/** Polymarket US: the American leagues by slug; soccer from the whole sport, matched by team names. */
const POLY_LEAGUES: Readonly<Record<string, string>> = { nba: "nba", nhl: "nhl", nfl: "nfl", "mens-college-basketball": "cbb", "college-football": "cfb" };
/** Kalshi gives no kickoff, only when it expects the market to settle, about three hours after it. */
const KALSHI_GAME_HOURS = 3;
const TOLERANCE_MS = 4 * 3_600_000;
const HORIZON_DAYS = 8;

export type Ask = { depth?: number; ask: number; bid: number | null };
export type ExchangeEvent = { home: string; away: string; commence: string; home_ask?: Ask; away_ask?: Ask; draw_ask?: Ask };
export type Exchanges = { fetched: string; kalshi: ExchangeEvent[]; polymarket: ExchangeEvent[]; faults: string[] };

const num = (x: unknown) => { const n = Number(x); return Number.isFinite(n) ? n : null; };
/** A real price to buy at: strictly between 0 and 1 dollar. */
const ask = (a: unknown, b: unknown): Ask | undefined => { const x = num(a); return x !== null && x > 0 && x < 1 ? { ask: x, bid: num(b) } : undefined; };

type KalshiMarket = { yes_bid_size_fp?: string; yes_ask_size_fp?: string; yes_sub_title?: string; yes_ask_dollars?: string; yes_bid_dollars?: string; expected_expiration_time?: string | null; status?: string };
type KalshiEvent = { title: string; markets?: KalshiMarket[] };

/** Kalshi game events: "Home vs Away" with one market per team and a "Tie" market in soccer. */
export function parseKalshi(events: KalshiEvent[]): ExchangeEvent[] {
  const out: ExchangeEvent[] = [];
  for (const e of events) {
    const [home, away] = e.title.split(/\s+vs\.?\s+/i);
    const ms = e.markets ?? [];
    const end = ms.map((m) => m.expected_expiration_time).find(Boolean);
    if (!home || !away || !end || !ms.length) continue;
    const ev: ExchangeEvent = { home: home.trim(), away: away.trim(), commence: new Date(Date.parse(end) - KALSHI_GAME_HOURS * 3_600_000).toISOString() };
    for (const m of ms) {
      const who = (m.yes_sub_title ?? "").trim();
      const a = ask(m.yes_ask_dollars, m.yes_bid_dollars);
      if (!a) continue;
      if (m.yes_bid_size_fp != null && m.yes_ask_size_fp != null) {
        a.depth = Math.min(num(m.yes_bid_size_fp) ?? 0, num(m.yes_ask_size_fp) ?? 0);
      }
      if (/^(tie|draw)$/i.test(who)) ev.draw_ask = a;
      else if (who === ev.home) ev.home_ask = a;
      else if (who === ev.away) ev.away_ask = a;
    }
    if (ev.home_ask || ev.away_ask) out.push(ev);
  }
  return out;
}

type PolyQuote = { value?: string } | null | undefined;
type PolySide = { long?: boolean; team?: { name?: string } | null; description?: string };
type PolyMarket = { slug?: string; marketType?: string; sportsMarketType?: string; bestBidQuote?: PolyQuote; bestAskQuote?: PolyQuote; marketSides?: PolySide[] };
type PolyEvent = { title?: string; startTime?: string; active?: boolean; closed?: boolean; live?: boolean | null; markets?: PolyMarket[] };

/**
 * Polymarket US game events. A two-sided money line is one market: backing the "long" team costs its
 * best ask, backing the other costs one minus the best bid. A football match has a yes/no market for
 * each team and one for the draw, each backed at its best ask. Only games not yet started.
 */
export function parsePolymarket(events: PolyEvent[], now: Date): ExchangeEvent[] {
  const out: ExchangeEvent[] = [];
  for (const e of events) {
    if (!e.startTime || e.closed || e.live || Date.parse(e.startTime) <= now.getTime()) continue;
    const [home, away] = (e.title ?? "").split(/\s+vs\.?\s+/i);
    if (!home || !away) continue;
    const ev: ExchangeEvent = { home: home.trim(), away: away.trim(), commence: e.startTime };
    const teams: Array<[string, Ask]> = [];
    for (const m of e.markets ?? []) {
      // A cup tie's "to advance" counts extra time and penalties: not the 90-minute winner on the board.
      if (/advance/i.test(m.sportsMarketType ?? "")) continue;
      const bid = num(m.bestBidQuote?.value), best = num(m.bestAskQuote?.value);
      const long = (m.marketSides ?? []).find((s) => s.long);
      const other = (m.marketSides ?? []).find((s) => !s.long);
      if (m.marketType === "moneyline") {
        const a = ask(best, bid); const b = bid !== null ? ask(1 - bid, best !== null ? 1 - best : null) : undefined;
        if (long?.team?.name && a) teams.push([long.team.name, a]);
        if (other?.team?.name && b) teams.push([other.team.name, b]);
      } else if (m.marketType === "drawable_outcome") {
        const a = ask(best, bid);
        if (!a) continue;
        if (/-draw$/.test(m.slug ?? "")) ev.draw_ask = a;
        else if (long?.team?.name) teams.push([long.team.name, a]);
      }
    }
    // Sides are named in full ("Sacramento Kings") where the title abbreviates ("SAC Kings"): match by words.
    const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
    const near = (name: string, side: string) => { const a = words(name), b = words(side); let n = 0; for (const w of b) if (a.has(w)) n += 1; return n / Math.max(1, b.size); };
    for (const [name, a] of teams) {
      const h = near(name, ev.home), w = near(name, ev.away);
      if (h > w && h > 0) { ev.home_ask = a; ev.home = name; } else if (w > h && w > 0) { ev.away_ask = a; ev.away = name; }
    }
    if (ev.home_ask || ev.away_ask) out.push(ev);
  }
  return out;
}

export function loadExchanges(path = EXCHANGES_PATH): Exchanges | null {
  if (!existsSync(path)) return null;
  try {
    const d = JSON.parse(readFileSync(path, "utf8")) as Exchanges;
    return d && Array.isArray(d.kalshi) && Array.isArray(d.polymarket) ? d : null;
  } catch {
    return null;
  }
}

/** Which board competitions have games in the next eight days, so only those series are asked for. */
function competitions(board: Board | null, now: Date) {
  const until = now.getTime() + HORIZON_DAYS * 86_400_000;
  return new Set((board?.games ?? []).filter((g) => { const t = Date.parse(g.kickoff); return t > now.getTime() && t <= until; }).map((g) => g.competition));
}

async function client(sql: Sql, sourceId: string, fetchImpl?: typeof fetch) {
  const [run] = await sql<{ id: string }[]>`insert into ingest_runs (source_id, job, pinned_ref, parser_version) values (${sourceId}, 'exchanges', null, 'exchanges-1') returning id`;
  return { run: run!.id, http: new GuardedHttpClient(getSource(sourceId), ledgerDeps(sql, sourceId, run!.id, fetchImpl ? { fetch: fetchImpl } : {})) };
}
const json = (body: Uint8Array) => JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>;

/** Fetches both exchanges' open game markets for the board's competitions and writes exchanges.json. */
export async function fetchExchanges(sql: Sql, { board, path = EXCHANGES_PATH, now = new Date(), fetchImpl }: { board: Board | null; path?: string; now?: Date; fetchImpl?: typeof fetch }) {
  const comps = competitions(board, now);
  const out: Exchanges = { fetched: now.toISOString(), kalshi: [], polymarket: [], faults: [] };
  const finish = async (run: string, calls: number, faults: string[]) => {
    await sql`insert into ingest_run_outcomes (run_id, status, counts, error)
      values (${run}, ${faults.length && faults.length >= calls ? "failed" : faults.length ? "partial" : "succeeded"}, ${sql.json({ calls })}, ${faults.join(" | ") || null})`;
  };

  const series = [...new Set([...comps].flatMap((c) => KALSHI_SERIES[c] ?? []))];
  if (series.length) {
    const { run, http } = await client(sql, KALSHI_SOURCE_ID, fetchImpl);
    const faults: string[] = []; let calls = 0;
    for (const s of series) {
      let cursor = "";
      for (let page = 0; page < 5; page += 1) {
        try {
          calls += 1;
          const r = json((await http.get(`${KALSHI}/events?series_ticker=${s}&status=open&with_nested_markets=true&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`)).body);
          out.kalshi.push(...parseKalshi((r.events as KalshiEvent[]) ?? []));
          cursor = String(r.cursor ?? "");
          if (!cursor) break;
        } catch (error) { faults.push(`${s}: ${error instanceof Error ? error.message : String(error)}`); break; }
      }
    }
    await finish(run, calls, faults); out.faults.push(...faults.map((f) => `Kalshi ${f}`));
  }

  const leagues = [...new Set([...comps].map((c) => POLY_LEAGUES[c]).filter((x): x is string => Boolean(x)))];
  const soccer = [...comps].some((c) => /^[a-z]{3}\.|^uefa\./.test(c));
  if (leagues.length || soccer) {
    const { run, http } = await client(sql, POLYMARKET_SOURCE_ID, fetchImpl);
    const faults: string[] = []; let calls = 0;
    const read = async (url: string) => { calls += 1; return json((await http.get(url)).body); };
    for (const slug of leagues) {
      try { out.polymarket.push(...parsePolymarket(((await read(`${POLY}/leagues/${slug}/events?limit=200`)).events as PolyEvent[]) ?? [], now)); }
      catch (error) { faults.push(`${slug}: ${error instanceof Error ? error.message : String(error)}`); }
    }
    if (soccer) {
      for (let offset = 0; offset < 1000; offset += 200) {
        try {
          const evs = ((await read(`${POLY}/sports/soccer/events?limit=200&offset=${offset}`)).events as PolyEvent[]) ?? [];
          out.polymarket.push(...parsePolymarket(evs, now));
          if (evs.length < 200) break;
        } catch (error) { faults.push(`soccer: ${error instanceof Error ? error.message : String(error)}`); break; }
      }
    }
    await finish(run, calls, faults); out.faults.push(...faults.map((f) => `Polymarket ${f}`));
  }

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(out));
  return out;
}

/**
 * Puts each exchange's price on the board's winner legs as `ex` ({kalshi: 0.55, polymarket: 0.54},
 * dollars per $1 contract, before fees), matched by team names and a kickoff within four hours.
 */
export function attachExchanges(board: Board, ex: Exchanges | null) {
  if (!ex) return null;
  let priced = 0;
  for (const g of board.games) {
    for (const [name, events] of [["kalshi", ex.kalshi], ["polymarket", ex.polymarket]] as const) {
      const found = findEvent(g, events, TOLERANCE_MS);
      if (!found) continue;
      for (const leg of g.legs) {
        if (leg.m !== "winner") continue;
        const side = leg.s === "draw" ? "draw" : found.swapped ? (leg.s === "home" ? "away" : "home") : leg.s;
        const a = found.ev[`${side}_ask` as "home_ask" | "away_ask" | "draw_ask"];
        if (!a) continue;
        leg.ex = { ...(leg.ex ?? {}), [name]: a.ask };
        priced += 1;
      }
    }
  }
  return { fetched: ex.fetched, priced };
}
