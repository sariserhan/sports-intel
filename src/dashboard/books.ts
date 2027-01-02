import { privateCache } from "../db/transfer-cache.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { Sql } from "postgres";

import { GuardedHttpClient } from "../ingest/http.js";
import { ledgerDeps } from "../ingest/pipeline.js";
import { getSource } from "../registry/sources.js";
import { US_RESERVE, creditBudget, requestOdds, SOURCE_ID as ODDS_SOURCE_ID } from "../sources/odds/theoddsapi.js";
import type { Board, BoardGame, BoardLeg } from "./builder.js";

/**
 * Other sportsbooks' prices beside DraftKings' on Build a slip, so a leg can be bet where it pays
 * most. Soccer's come free from the price files the daily soccer collection already stores (its US
 * region carries BetMGM, DraftKings and FanDuel). The American sports cost a credit a call, so they
 * get only what the soccer prices and scores leave under their monthly ceiling, one sport a call,
 * the longest-waiting sport with games first. Nothing here is written to odds_snapshots.
 */
export const BOOKS_PATH = "research/out/books.json";
export const BOOKS_SOURCE_ID = "the-odds-api-books";
/** US books shown beside DraftKings: BetMGM (where the owner bets) and the free-plan books. Up to 10 named books cost one region. */
/** espnbet is theScore Bet (ESPN Bet renamed; The Odds API kept the key). Hard Rock Bet, Bally Bet and betPARX are US books the soccer files lack (their us2 region is not collected), so they price the American sports only. */
export const BOOKMAKERS = ["betmgm", "draftkings", "fanduel", "betrivers", "espnbet", "hardrockbet", "ballybet", "betparx"] as const;
/**
 * Pinnacle, the sharpest book, is the yardstick: where BetMGM pays more than Pinnacle's margin-free
 * price, the page says so. The soccer files carry it (their EU region); the American sports' call
 * names it among its bookmakers, which costs nothing more, since up to 10 bookmakers count as one region.
 */
export const SHARP = "pinnacle";
/**
 * European sportsbooks, soccer only: the stored soccer files already carry The Odds API's EU region
 * (for Pinnacle), so they cost nothing. Build a slip offers them behind their own "European books"
 * switch, off by default, since none is licensed in a US state; Value never offers them. Left out:
 * the exchanges (shown as exchanges), 1xBet, and the offshore books that take US bets unlicensed.
 */
export const EU_BOOKS = ["unibet_fr", "unibet_nl", "unibet_se", "williamhill", "betsson", "nordicbet", "sport888", "betvictor", "leovegas_se", "coolbet", "marathonbet", "tipico_de", "winamax_fr", "winamax_de", "betclic_fr", "pmu_fr", "codere_it"] as const;
export type EuBook = (typeof EU_BOOKS)[number];
export const EU_BOOK_NAMES: Record<EuBook, string> = {
  unibet_fr: "Unibet (FR)", unibet_nl: "Unibet (NL)", unibet_se: "Unibet (SE)", williamhill: "William Hill", betsson: "Betsson", nordicbet: "NordicBet", sport888: "888sport",
  betvictor: "BetVictor", leovegas_se: "LeoVegas (SE)", coolbet: "Coolbet", marathonbet: "Marathon Bet", tipico_de: "Tipico (DE)", winamax_fr: "Winamax (FR)", winamax_de: "Winamax (DE)",
  betclic_fr: "Betclic (FR)", pmu_fr: "PMU (FR)", codere_it: "Codere (IT)",
};
export type Bookmaker = (typeof BOOKMAKERS)[number] | typeof SHARP | EuBook;
/*
 * Not fetched: Caesars (williamhill_us) and Fanatics, which The Odds API sends only on paid plans; this
 * project stays on the free one. Asking for them returns nothing, so they are left out on purpose.
 */
export const BOOK_NAMES: Record<Bookmaker, string> = { betmgm: "BetMGM", draftkings: "DraftKings", fanduel: "FanDuel", betrivers: "BetRivers", espnbet: "theScore Bet", hardrockbet: "Hard Rock Bet", ballybet: "Bally Bet", betparx: "betPARX", pinnacle: "Pinnacle", ...EU_BOOK_NAMES };

/** Board competition to The Odds API's sport key, for the sports that cost credits. */
export const US_SPORTS: Readonly<Record<string, string>> = {
  nba: "basketball_nba", mlb: "baseball_mlb", "mens-college-basketball": "basketball_ncaab", nhl: "icehockey_nhl", nfl: "americanfootball_nfl", "college-football": "americanfootball_ncaaf",
};
/** Board competition to the soccer collection's code (theoddsapi.ts ODDS_SPORTS). */
export const SOCCER_CODES: Readonly<Record<string, string>> = { "eng.1": "en.1", "esp.1": "es.1", "ita.1": "it.1", "ger.1": "de.1", "fra.1": "fr.1" };

/** Games further out are not priced yet worth spending on. */
const HORIZON_HOURS = 36;
/** A board game and a priced event this far apart in kickoff are not the same game. */
const KICKOFF_TOLERANCE_MS = 3 * 3_600_000;

export type Lines = { at: string; layAt?: string; lay?: { home?: number; away?: number; draw?: number }; h2h?: { home?: number; away?: number; draw?: number }; totals?: Array<{ line: number; over: number; under: number }>; spreads?: Array<{ line: number; home: number; away: number }> };
export type BookEvent = { exchanges?: Record<string, Lines>; home: string; away: string; commence: string; books: Partial<Record<Bookmaker, Lines>> };
export type Priced = { at: string; markets: string[]; events: BookEvent[] };
/** One game's 1X2 (or money line) at every bookmaker the stored file carries, for the Odds tab. */
export type WideEvent = { home: string; away: string; commence: string; books: Record<string, { home?: number; draw?: number; away?: number }> };
export type WidePriced = { at: string; events: WideEvent[] };
/** A cache rewrite is not a refresh. Preserve the latest actual price read after games roll off. */
export function lastPriceRead(books: Books | null): string | null {
  if (!books) return null;
  const feeds = [...Object.values(books.sports), ...Object.values(books.wide ?? {}), ...Object.values(books.soccer)];
  const times = [books.lastRead, ...feeds.filter(f => f.events.some(ev => Object.keys(ev.books).length)).map(f => f.at)];
  const newest = Math.max(...times.map(t => Date.parse(t ?? "")).filter(Number.isFinite));
  return Number.isFinite(newest) ? new Date(newest).toISOString() : null;
}

/** Only expect a feed when there is a game within the collection window. */
export function activePriceReads(board: Board | null | undefined, books: Books | null, now: Date) {
  if (!board) return undefined;
  const reads: Record<string, string | null> = {};
  for (const game of board.games) {
    const until = Date.parse(game.kickoff) - now.getTime();
    if (!(until > 0 && until <= HORIZON_HOURS * 3_600_000)) continue;
    const code = game.competition;
    const soccer = SOCCER_CODES[code];
    const sport = US_SPORTS[code];
    if (!soccer && !sport) continue;
    const feed = soccer ? books?.soccer[soccer] : books?.sports[sport!];
    reads[code] ??= null;
    if (!feed || reads[code]) continue;
    const match = findEvent(game, feed.events);
    if (match && Object.values(match.ev.books).some(lines => lines.h2h?.home || lines.h2h?.away)) {
      reads[code] = feed.at;
    }
  }
  return reads;
}

export type Books = {
  lastRead?: string | null;
  firstSeen?: Record<string, {at:string; prices:WideEvent["books"]}>;
  fetched: string;
  sports: Record<string, Priced>;
  soccer: Record<string, Priced>;
  credits: { used: number | null; allowance: number; spent: number; today: string; spentToday: number } | null;
  note: string | null;
  /** Soccer's money line at every bookmaker in the stored files (about 30, US and Europe), by league. Older files lack it. */
  wide?: Record<string, WidePriced>;
};

type RawEvent = { home_team: string; away_team: string; commence_time: string; bookmakers?: Array<{ key: string; last_update?: string; markets: Array<{ key: string; last_update?: string; outcomes: Array<{ name: string; price: number; point?: number }> }> }> };

/** The Odds API's events, cut to the three books and the money line, totals and spreads. */
export function parseBookEvents(body: string | Uint8Array, keep: readonly string[] | null = [...BOOKMAKERS, SHARP]): BookEvent[] {
  const rows: unknown = JSON.parse(typeof body === "string" ? body : new TextDecoder().decode(body));
  if (!Array.isArray(rows)) throw new Error("The Odds API did not return a list.");
  return (rows as RawEvent[]).filter((r) => r && typeof r.home_team === "string" && typeof r.away_team === "string").map((r) => {
    const books: BookEvent["books"] = {};
    for (const b of r.bookmakers ?? []) {
      if (keep && !keep.includes(b.key)) continue;
      const lines: Lines = { at: b.markets[0]?.last_update ?? b.last_update ?? "" };
      for (const m of b.markets) {
        const ok = m.outcomes.filter((o) => typeof o.price === "number" && o.price > 1);
        if (m.key === "h2h" || m.key === "h2h_lay") {
          const h2h: NonNullable<Lines["h2h"]> = {};
          for (const o of ok) {
            if (o.name === r.home_team) h2h.home = o.price;
            else if (o.name === r.away_team) h2h.away = o.price;
            else if (o.name.toLowerCase() === "draw") h2h.draw = o.price;
          }
          if (m.key === "h2h_lay") {
            lines.lay = h2h;
            lines.layAt = m.last_update ?? b.last_update ?? "";
          } else {
            lines.h2h = h2h;
            lines.at = m.last_update ?? b.last_update ?? "";
          }
        } else if (m.key === "totals") {
          const over = ok.find((o) => o.name === "Over"); const under = ok.find((o) => o.name === "Under");
          if (over && under && over.point === under.point && typeof over.point === "number") lines.totals = [{ line: over.point, over: over.price, under: under.price }];
        } else if (m.key === "spreads") {
          const home = ok.find((o) => o.name === r.home_team); const away = ok.find((o) => o.name === r.away_team);
          if (home && away && typeof home.point === "number") lines.spreads = [{ line: home.point, home: home.price, away: away.price }];
        }
      }
      books[b.key as Bookmaker] = lines;
    }
    return { home: r.home_team, away: r.away_team, commence: r.commence_time, books };
  });
}

/** Soccer and scores run first. Share their remaining daily budget across the other books. */
export function booksAllowance(left: number, spentToday: number) {
  return Math.max(0, Math.min(left, getSource(BOOKS_SOURCE_ID).quota.maxRequestsPerDay - spentToday));
}

/**
 * Which sports to call, cheapest first: each sport with games in the next day and a half gets its
 * money line (1 credit), the one priced longest ago first, then the most games. Credits left over
 * add totals to the busiest sports.
 */
export function planCalls(board: Board | null, previous: Books | null, credits: number, now: Date) {
  const until = now.getTime() + HORIZON_HOURS * 3_600_000;
  const games = new Map<string, number>();
  for (const g of board?.games ?? []) {
    const key = US_SPORTS[g.competition];
    const at = Date.parse(g.kickoff);
    if (key && at > now.getTime() && at <= until) games.set(key, (games.get(key) ?? 0) + 1);
  }
  const last = (key: string) => (previous?.sports[key]?.at ? Date.parse(previous.sports[key]!.at) : 0);
  const rank = Object.values(US_SPORTS);
  const order = [...games.keys()].sort((a, b) => last(a) - last(b) || games.get(b)! - games.get(a)! || rank.indexOf(a) - rank.indexOf(b));
  // Protect pro leagues when the full reserve is available. On smaller balances
  // keep rotating by age rather than starving the same league every day.
  if (credits >= US_RESERVE && order.length > credits) {
    const college = (key: string) => Number(key.includes("_ncaa"));
    order.sort((a, b) => college(a) - college(b));
  }
  const calls = order.slice(0, credits).map((sport) => ({ sport, markets: ["h2h"] }));
  let left = credits - calls.length;
  for (const call of [...calls].sort((a, b) => games.get(b.sport)! - games.get(a.sport)!)) {
    if (left <= 0) break;
    call.markets.push("totals"); left -= 1;
  }
  return calls;
}

export function booksUrl(sport: string, markets: readonly string[]) {
  return `https://api.the-odds-api.com/v4/sports/${sport}/odds?bookmakers=${[...BOOKMAKERS, SHARP].join(",")}&markets=${markets.join(",")}&oddsFormat=decimal&dateFormat=iso`;
}

export function loadBooks(path = BOOKS_PATH): Books | null {
  if (!existsSync(path)) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as Books;
    return data && data.sports && data.soccer ? data : null;
  } catch {
    return null;
  }
}

/** Keeps a sport's events whose games have not started. A sport with none left stays, empty: its read time holds its place in the rotation. */
function stillAhead(prices: Record<string, Priced>, now: Date) {
  const out: Record<string, Priced> = {};
  for (const [k, v] of Object.entries(prices)) {
    out[k] = { ...v, events: v.events.filter((ev) => Date.parse(ev.commence) > now.getTime()) };
  }
  return out;
}

/** The latest stored soccer price file per league from the last day and a half. Costs nothing. */
async function soccerFromStore(sql: Sql, now: Date) {
  const since = new Date(now.getTime() - HORIZON_HOURS * 3_600_000);
  // The cached keys go as JSON, not a text[] parameter: on a fresh connection, this first query is
  // built before postgres.js knows the array types, and sent "" for the list ("malformed array literal").
  // Select the latest in-window artifact on every run. Only omit its body
  // when the exact immutable ID and content hash are in our authenticated cache.
  const cache = privateCache<Map<string, Uint8Array>>("soccer-books-v1");
  const previous = cache.read() ?? new Map<string, Uint8Array>();
  const next = new Map<string, Uint8Array>();
  const rows = await sql<{ path: string; key: string; body: string | null; at: Date }[]>`
    select logical_path as path, key, first_fetched_at as at,
      case when key in (select jsonb_array_elements_text(${sql.json([...previous.keys()])}::jsonb)) then null else encode(body, 'base64') end as body
    from (
      select distinct on (split_part(logical_path, '/', 1)) logical_path, id::text || ':' || sha256 as key, body, first_fetched_at
      from source_artifacts where source_id = ${ODDS_SOURCE_ID} and first_fetched_at >= ${since}
      order by split_part(logical_path, '/', 1), first_fetched_at desc, id desc
    ) latest`;
  const out: Record<string, Priced> = {}, wide: Record<string, WidePriced> = {};
  for (const row of rows) {
    try {
      const code = row.path.split("/")[0]!;
      const body = row.body === null ? previous.get(row.key) : Buffer.from(row.body, "base64");
      if (!body) continue;
      const all = parseBookEvents(body, null);
      next.set(row.key, body);
      const events = all.map(ev => {
        const entries = Object.entries(ev.books);
        const exchanges = Object.fromEntries(entries.filter(([, lines]) => lines.lay && lines.h2h));
        const books = Object.fromEntries(entries.filter(([key]) => key === SHARP || BOOKMAKERS.some(b => b === key) || EU_BOOKS.some(b => b === key)));
        return { ...ev, books, ...(Object.keys(exchanges).length ? { exchanges } : {}) };
      });
      out[code] = { at: row.at.toISOString(), markets: ["h2h"], events };
      wide[code] = { at: row.at.toISOString(), events: widen(all) };
    } catch {
      // An unreadable file leaves that league without other books' prices; the page still builds.
    }
  }
  try { cache.write(next); } catch { console.warn("Could not save soccer price cache"); }
  return { soccer: out, wide };
}

/** Every bookmaker's money line only: the Odds tab compares one market. */
export function widen(events: BookEvent[]): WideEvent[] {
  return events.map((ev) => ({
    home: ev.home, away: ev.away, commence: ev.commence,
    books: Object.fromEntries(Object.entries(ev.books).flatMap(([k, lines]) => (lines?.h2h && (lines.h2h.home || lines.h2h.away) ? [[k, lines.h2h]] : []))),
  }));
}

/**
 * Writes research/out/books.json: the stored soccer prices, plus today's calls for the American
 * sports within the spare credits. Without a key, or with no credits spare, it keeps what it had.
 */
export async function fetchBooks(sql: Sql, { apiKey, board, path = BOOKS_PATH, now = new Date(), fetchImpl }: { apiKey?: string; board: Board | null; path?: string; now?: Date; fetchImpl?: typeof fetch }) {
  const previous = loadBooks(path);
  const today = now.toISOString().slice(0, 10);
  const books: Books = {
    fetched: now.toISOString(), sports: stillAhead(previous?.sports ?? {}, now), ...(await soccerFromStore(sql, now)),
    credits: null, note: null,
  };
  if (!apiKey) books.note = "ODDS_API_KEY is not set, so only the stored soccer prices are shown.";
  else {
    const { used, left } = await creditBudget(sql, now);
    const spentToday = previous?.credits?.today === today ? previous.credits.spentToday : 0;
    const allowance = booksAllowance(left, spentToday);
    const calls = planCalls(board, previous, allowance, now);
    let spent = 0;
    if (calls.length) {
      const [run] = await sql<{ id: string }[]>`insert into ingest_runs (source_id, job, pinned_ref, parser_version) values (${BOOKS_SOURCE_ID}, 'books', null, 'books-1') returning id`;
      const http = new GuardedHttpClient(getSource(BOOKS_SOURCE_ID), ledgerDeps(sql, BOOKS_SOURCE_ID, run!.id, {
        // Per UTC day, like the credit budget: a rolling 24 hours let yesterday's midday calls block this morning's.
        requestsToday: async () => {
          const [row] = await sql<{ n: number }[]>`
            select count(*)::int as n from request_ledger where source_id = ${BOOKS_SOURCE_ID} and requested_at >= ${today + "T00:00:00Z"}`;
          return row!.n;
        },
        ...(fetchImpl ? { fetch: fetchImpl } : {}),
      }));
      const faults: string[] = [];
      for (const call of calls) {
        try {
          const budget = await creditBudget(sql, now);
          if (budget.left < call.markets.length) break;
          const response = await requestOdds(sql, http, booksUrl(call.sport, call.markets), apiKey, budget.used, call.markets.length);
          if (!response) break;
          spent += response.spent;
          books.sports[call.sport] = { at: now.toISOString(), markets: call.markets, events: parseBookEvents(response.body) };
        } catch (error) {
          faults.push(`${call.sport}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      await sql`insert into ingest_run_outcomes (run_id, status, counts, error)
        values (${run!.id}, ${faults.length === calls.length ? "failed" : faults.length ? "partial" : "succeeded"}, ${sql.json({ calls: calls.length, spent })}, ${faults.join(" | ") || null})`;
    }
    books.credits = { used, allowance, spent, today, spentToday: spentToday + spent };
    if (!calls.length) books.note = allowance ? "No American game in the next day and a half needed prices." : "No credits spare today for additional US prices.";
  }
  mkdirSync(dirname(path), { recursive: true });
  books.firstSeen=openingPrices(books,previous,now);
  books.lastRead = lastPriceRead({ ...books, lastRead: lastPriceRead(previous) });
  writeFileSync(path, JSON.stringify(books));
  return books;
}

/** Spellings reduced to the words that tell teams apart, the same way on both sides. */
const SAME: Record<string, string> = {
  saint: "st", state: "st", la: "los angeles",
  // Clubs ESPN and the price files spell differently, each checked against a real pair.
  hamburger: "hamburg", koln: "cologne", internazionale: "inter", rennais: "rennes",
};
const DROP = new Set(["fc", "cf", "afc", "sc", "the", "of", "university", "u", "club", "de"]);
export function nameTokens(name: string) {
  const words = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  return new Set(words.flatMap((w) => (SAME[w] ?? w).split(" ")).filter((w) => !DROP.has(w)));
}
/** Shared words over the shorter name's words: 1 when one name holds the other. */
export function nameMatch(a: string, b: string) {
  const x = nameTokens(a); const y = nameTokens(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  return shared / Math.min(x.size, y.size);
}

/**
 * The priced event for a board game: kickoffs within three hours and both names matching well,
 * the best one only when no other is as good. A neutral-site game listed the other way round
 * matches too, with its sides swapped.
 */
export function findEvent<E extends Pick<BookEvent, "home" | "away" | "commence">>(game: Pick<BoardGame, "home" | "away" | "kickoff">, events: readonly E[], tolerance = KICKOFF_TOLERANCE_MS) {
  const at = Date.parse(game.kickoff);
  const scored = events.filter((ev) => Math.abs(Date.parse(ev.commence) - at) <= tolerance).flatMap((ev) => {
    const straight = Math.min(nameMatch(game.home, ev.home), nameMatch(game.away, ev.away));
    const swapped = Math.min(nameMatch(game.home, ev.away), nameMatch(game.away, ev.home));
    return [{ ev, score: straight, swapped: false }, { ev, score: swapped, swapped: true }];
  }).filter((x) => x.score >= 0.6).sort((a, b) => b.score - a.score);
  if (!scored.length || (scored[1] && scored[1].score === scored[0]!.score && scored[1].ev !== scored[0]!.ev)) return null;
  return scored[0]!;
}

/** One book's price for a board leg, or null when that book has no such line. */
export function legPrice(lines: Lines, leg: Pick<BoardLeg, "m" | "s" | "l">, swapped: boolean) {
  const side = swapped && (leg.s === "home" || leg.s === "away") ? (leg.s === "home" ? "away" : "home") : leg.s;
  if (leg.m === "winner") return lines.h2h?.[side as "home" | "away" | "draw"] ?? null;
  if (leg.m === "total" && (leg.s === "over" || leg.s === "under")) return lines.totals?.find((t) => t.line === leg.l)?.[leg.s] ?? null;
  if (leg.m === "handicap" && (side === "home" || side === "away")) {
    // The leg's line belongs to its team, which is the event's `side`. A spread is stored as the
    // event's home line; the away team's is its negative.
    if (leg.l === null) return null;
    const homeLine = side === "home" ? leg.l : -leg.l;
    return lines.spreads?.find((s) => s.line === homeLine)?.[side] ?? null;
  }
  return null;
}

export type BoardBooks = { at: Record<string, string>; names: Record<string, string>; /** European books, soccer only: Build a slip shows them behind their own switch. */ eu?: string[] };

/** Margin-free chances from prices that cover every outcome (power method, as the engine does). */
function powerFair(prices: number[]) {
  const inv = prices.map((p) => 1 / p);
  let lo = 0.5, hi = 2;
  for (let i = 0; i < 60; i += 1) { const k = (lo + hi) / 2; if (inv.reduce((a, r) => a + r ** k, 0) > 1) lo = k; else hi = k; }
  const k = (lo + hi) / 2;
  return inv.map((r) => Math.round(r ** k * 10000) / 10000);
}

/**
 * Pinnacle's chance for a leg with its margin taken out: a money line from all its sides, or a
 * total on the same line from its over and under. Null where Pinnacle has no such price.
 */
export function sharpChance(lines: Lines | undefined, leg: Pick<BoardLeg, "m" | "s"> & { l?: number | null }, swapped: boolean) {
  if (leg.m === "total" && (leg.s === "over" || leg.s === "under")) {
    const t = lines?.totals?.find((x) => x.line === leg.l);
    if (!t) return null;
    const [over, under] = powerFair([t.over, t.under]);
    return leg.s === "over" ? over! : under!;
  }
  const h = lines?.h2h;
  if (!h || leg.m !== "winner" || !h.home || !h.away) return null;
  const sides = (h.draw ? ["home", "draw", "away"] : ["home", "away"]) as Array<"home" | "draw" | "away">;
  const fair = powerFair(sides.map((s) => h[s]!));
  const side = swapped && (leg.s === "home" || leg.s === "away") ? (leg.s === "home" ? "away" : "home") : leg.s;
  const i = sides.indexOf(side as "home" | "draw" | "away");
  return i < 0 ? null : fair[i]!;
}

/**
 * Adds each leg's price at the other books as `x` ({betmgm: 2.1, fanduel: 2.05}) and each priced
 * game's time as `xat`, for the page. Returns when each sport was priced, for the page to say.
 */
export function attachBooks(board: Board, books: Books | null): BoardBooks | null {
  if (!books) return null;
  const at: Record<string, string> = {};
  for (const g of board.games) {
    const soccer = SOCCER_CODES[g.competition];
    const sport = US_SPORTS[g.competition];
    const priced = soccer ? books.soccer[soccer] : sport ? books.sports[sport] : undefined;
    if (!priced) continue;
    const found = findEvent(g, priced.events);
    if (!found) continue;
    let any = false;
    // European books for soccer only: the American sports' call does not fetch them.
    const keys: readonly Bookmaker[] = soccer ? [...BOOKMAKERS, SHARP, ...EU_BOOKS] : [...BOOKMAKERS, SHARP];
    for (const leg of g.legs) {
      const x: Record<string, number> = {};
      for (const b of keys) {
        const lines = found.ev.books[b];
        const p = lines ? legPrice(lines, leg, found.swapped) : null;
        if (p) x[b] = p;
      }
      if (Object.keys(x).length) { leg.x = x; any = true; }
      const pf = sharpChance(found.ev.books[SHARP], leg, found.swapped);
      if (pf !== null) leg.pf = pf;
    }
    if (any) { g.xat = priced.at; at[g.competition] = priced.at; }
  }
  return { at, names: { ...BOOK_NAMES }, eu: [...EU_BOOKS] };
}

// Keep only future fixtures on this board. No second feed or database scan.
export const priceKey=(league:string,g:Pick<WideEvent,"home"|"away"|"commence">)=>JSON.stringify([league,g.home,g.away,g.commence]);
export function openingPrices(books:Books,previous:Books|null,now:Date){
  const first:NonNullable<Books["firstSeen"]>={};
  const baseline=previous?.firstSeen??(previous?openingPrices(previous,null,now):{});
  function add(league:string,at:string,games:WideEvent[]){
    for(const game of games){
      const key=priceKey(league,game);
      if(!(Date.parse(game.commence)>+now && Date.parse(at)<=+now)||!Object.keys(game.books).length)continue;
      const old=baseline[key];
      first[key]=old&&Date.parse(old.at)<=Date.parse(at)?old:{at,prices:game.books};
    }
  }
  for(const [league,p] of Object.entries(books.wide??{}))add(league,p.at,p.events);
  for(const [league,p] of Object.entries(books.sports))add(league,p.at,widen(p.events));
  return first;
}
