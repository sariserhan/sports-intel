import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod/v4";
import {
  BOOKMAKERS,
  SOCCER_CODES,
  US_SPORTS,
  findEvent,
  legPrice,
  parseBookEvents,
  sharpChance,
  type BookEvent,
  type Books,
  type Lines,
} from "./books.js";
import type { BoardGame } from "./builder.js";
import type { Ask, Exchanges } from "./exchanges.js";
import { v4For, type V4Data } from "./v4.js";
import type { V5Data } from "./v5.js";

export const VALUE_V2 = { kind: "data:value-v2", version: 1, status: "experimental" } as const;
const LOG = "research/out/value_v2_log.json";
const RECORD = "research/out/value_v2_record.json";
const sides = ["home", "draw", "away"] as const;
type Side = (typeof sides)[number];
type Quote = { name: string; at: number; chances: number[]; depth: boolean };
const age = 6 * 3600_000;
const fresh = (at: number, now: number) => at <= now && now - at < age;
const flip = (side: Side, swapped: boolean) => (!swapped || side === "draw" ? side : side === "home" ? "away" : "home");

// Full outcome sets only. Missing size is not evidence of executable depth.
export function midpoint(quotes: (Ask | undefined)[]) {
  const mid: number[] = [];
  for (const q of quotes) {
    if (!q || q.bid === null || !(q.bid > 0 && q.bid <= q.ask && q.ask < 1 && q.ask - q.bid <= 0.04000001)) return null;
    if (q.depth !== undefined && !(q.depth >= 10)) return null;
    mid.push((q.bid + q.ask) / 2);
  }
  const total = mid.reduce((a, b) => a + b, 0);
  if (total < 0.95 || total > 1.05) return null;
  return { chances: mid.map((x) => x / total), depth: quotes.every((q) => q?.depth !== undefined) };
}

function venues(
  g: BoardGame,
  outcomes: Side[],
  ex: Exchanges | null,
  now: number,
  pairs: [Record<string, Lines>, boolean][],
) {
  const result = new Map<string, Quote>();
  function include(name: string, at: number, quotes: (Ask | undefined)[]) {
    const p = midpoint(quotes);
    if (p && fresh(at, now) && (result.get(name)?.at ?? 0) < at) result.set(name, { name, at, ...p });
  }
  if (ex)
    for (const venue of ["kalshi", "polymarket"] as const) {
      const m = findEvent(g, ex[venue], venue === "kalshi" ? 4 * 3600_000 : 900_000);
      if (m && (g.sport === "soccer") === !!m.ev.draw_ask)
        include(
          venue,
          Date.parse(ex.fetched),
          outcomes.map((s) => m.ev[`${flip(s, m.swapped)}_ask`]),
        );
    }
  for (const [lines, swapped] of pairs)
    for (const [key, line] of Object.entries(lines)) {
      const name = /^betfair_ex_(eu|uk|au)$/.test(key) ? "betfair" : key;
      if (!!line.h2h?.draw !== (g.sport === "soccer") || !!line.lay?.draw !== (g.sport === "soccer")) continue;
      if (!["matchbook", "betfair", "smarkets"].includes(name) || !line.layAt) continue;
      const back = Date.parse(line.at),
        lay = Date.parse(line.layAt);
      if (!fresh(back, now) || !fresh(lay, now) || Math.abs(back - lay) > 300_000) continue;
      include(
        name,
        Math.min(back, lay),
        outcomes.map((s) => {
          const side = flip(s, swapped);
          return { bid: 1 / (line.lay?.[side] ?? 0), ask: 1 / (line.h2h?.[side] ?? 0) };
        }),
      );
    }
  return [...result.values()];
}

export function assess(price: number, chance: number | undefined) {
  if (chance === undefined) return null;
  return chance * price >= 1.02;
}

export function evaluate(
  games: BoardGame[],
  books: Books,
  ex: Exchanges | null,
  v4: V4Data | null,
  v5: V5Data | null,
  now: number,
  uk: BookEvent[] = [],
) {
  const rows = [];
  const challenger = new Map(v5?.payload.games.map((g) => [g.id, g]));
  for (const g of games) {
    const kickoff = Date.parse(g.kickoff);
    if (!(kickoff > now) || !/^[1-9]\d{0,11}$/.test(g.id)) continue;
    const soccer = g.sport === "soccer";
    const priced = soccer ? books.soccer[SOCCER_CODES[g.competition]!] : books.sports[US_SPORTS[g.competition]!];
    const m = priced && findEvent(g, priced.events, 900_000);
    const pin = m?.ev.books.pinnacle;
    if (!m || !pin?.h2h || !!pin.h2h.draw !== soccer || !fresh(Date.parse(pin.at), now)) continue;
    const outcomes = sides.filter((s) => soccer || s !== "draw");
    const pairs: [Record<string, Lines>, boolean][] = [[m.ev.exchanges ?? {}, m.swapped]];
    const extra = soccer && findEvent(g, uk, 900_000);
    if (extra) pairs.push([extra.ev.books, extra.swapped]);
    const sources = venues(g, outcomes, ex, now, pairs);
    const fourth = soccer ? v4For(v4, g.id, g.kickoff) : undefined;
    const fifth = soccer ? challenger.get(g.id) : undefined;
    for (const side of outcomes) {
      const l = g.legs.find((l) => l.m === "winner" && l.s === side && !l.e);
      const fair = l && sharpChance(pin, l, m.swapped);
      if (!l || !fair || !Number.isFinite(fair)) continue;
      const offers = BOOKMAKERS.flatMap((book) => {
        const line = m.ev.books[book];
        const price = line && legPrice(line, l, m.swapped);
        return line && price && price > 1 && fresh(Date.parse(line.at), now)
          ? [{ book, price, at: Date.parse(line.at) }]
          : [];
      });
      const best = offers.sort((a, b) => b.price - a.price)[0];
      if (!best) continue;
      const { book, price } = best;
      const edge = price * fair - 1;
      if (edge < 0.02 || edge > 0.25) continue;
      const index = sides.indexOf(side);
      const times = [best.at, Date.parse(pin.at), ...sources.map((s) => s.at)];
      const exchange = sources.length
        ? sources.reduce((n, q) => n + q.chances[outcomes.indexOf(side)]!, 0) / sources.length
        : undefined;
      const active4 = fourth && !fourth.heldBack && fresh(Date.parse(fourth.issuedAt), now);
      const active5 = fifth && Date.parse(fifth.kickoff) === kickoff && fresh(Date.parse(fifth.issuedAt), now);
      if (active4) times.push(Date.parse(fourth.issuedAt));
      if (active5) times.push(Date.parse(fifth.issuedAt));
      const model4 = active4 ? fourth.probabilities.V4[index] : undefined;
      const model5 = active5 && !fifth.abstain ? fifth.probabilities.V5[index] : undefined;
      const votes = { exchange: assess(price, exchange), v4: assess(price, model4), v5: assess(price, model5) };
      const models = [votes.v4, votes.v5].filter((x) => x !== null);
      const abstain = !!(active5 && fifth.abstain);
      const rating =
        votes.exchange === false || models.includes(false)
          ? "mixed"
          : !votes.exchange || !models.length || abstain
            ? "limited"
            : models.length === 2 &&
                sources.length >= 2 &&
                sources.some((q) => q.depth) &&
                sources.every((q) => assess(price, q.chances[outcomes.indexOf(side)]))
              ? "strong"
              : "supported";
      const signal = {
        id: g.id,
        kickoff: new Date(kickoff).toISOString(),
        side,
        book,
        votes,
        abstain,
        rating,
        venues: sources.map((q) => q.name),
        depth: sources.some((q) => q.depth),
        until: new Date(Math.min(kickoff, Math.min(...times) + age)).toISOString(),
      };
      rows.push({
        signal,
        sport: g.sport,
        competition: g.competition,
        home: g.home,
        away: g.away,
        market: "winner",
        line: null,
        price,
        fair,
        edge,
      });
    }
  }
  return rows;
}

const stats = z
  .array(
    z.object({
      group: z.enum(["baseline", "supported", "strong"]),
      n: z.int().nonnegative(),
      settled: z.int().nonnegative(),
      won: z.int().nonnegative(),
      closed: z.int().nonnegative(),
      clv: z.number().nullable(),
      roi: z.number().nullable(),
    }),
  )
  .max(3);

export function prepareValue(
  games: BoardGame[],
  books: Books | null,
  exchanges: Exchanges | null,
  v4: V4Data | null,
  v5: V5Data | null,
  builtAt: Date,
) {
  let uk: BookEvent[] = [];
  if (process.env.VALUE_V2_UK_FILE) {
    try {
      uk = parseBookEvents(readFileSync(process.env.VALUE_V2_UK_FILE), null);
    } catch {
      console.warn("Skipping unreadable optional UK exchange file.");
    }
  }
  let history: z.infer<typeof stats> = [];
  if (existsSync(RECORD)) {
    try {
      history = stats.parse(JSON.parse(readFileSync(RECORD, "utf8")));
    } catch {
      console.warn("Skipping invalid Value V2 history.");
    }
  }
  try {
    const rows = books ? evaluate(games, books, exchanges, v4, v5, +builtAt, uk) : [];

    const payload = { version: 1, builtAt: builtAt.toISOString(), signals: rows.map((r) => r.signal), history };
    return { payload, rows };
  } catch {
    console.warn("Skipping optional Value V2 analysis.");
    return null;
  }
}
export type ValuePayload = NonNullable<ReturnType<typeof prepareValue>>["payload"];

// Log only acknowledged publications, one immutable observation per event/side.
export function recordValue(rows: ReturnType<typeof evaluate>, time: Date, path = LOG) {
  if (!rows.length) return;
  const log = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  for (const { signal, ...entry } of rows) {
    if (+time >= Date.parse(signal.until)) continue;
    const key = [entry.competition, signal.id, signal.side].join(":");
    log[key] ??= { ...entry, ...signal, found: time.toISOString() };
  }
  writeFileSync(path, JSON.stringify(log));
}
