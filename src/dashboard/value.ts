import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { attachBooks, type Books } from "./books.js";
import { BUILDER_SCRIPT, type Board, type BoardGame, type BoardLeg, type ValueRecord } from "./builder.js";
import { attachExchanges, type Exchanges } from "./exchanges.js";
import type { Weekly } from "./weekly.js";

/**
 * The value bets' log: every leg the Value tab listed, kept at the price and fair chance it had
 * when first found, so research/value.py can score it against the closing price and the result.
 * It lives in the daily run's cache, like the forecasts' log; a game's entry is never changed
 * after its first sighting except to note when it was last seen.
 */
export const VALUE_LOG_PATH = "research/out/value_log.json";
export const VALUE_RECORD_PATH = "research/out/value_record.json";

export type ValueEntry = {
  key: string; id: string; sport: string; competition: string; kickoff: string; home: string; away: string;
  market: string; side: string; line: number | null; pick: string;
  book: string; price: number; fair: number; edge: number; found: string; last: string;
};

type Engine = {
  valueBets: (games: BoardGame[], o?: { now?: number }) => Array<{ key: string; g: BoardGame; l: BoardLeg; fair: number; edge: number; best: { book: string; net: number } }>;
};
const engine = new Function(`${BUILDER_SCRIPT}\nreturn SLIP_ENGINE;`)() as Engine;

/** Adds today's value bets to the log; a leg already logged keeps its first price, fair chance and book. */
export function logValue(log: Record<string, ValueEntry>, weekly: (Weekly & { board?: Board }) | null, books: Books | null, exchanges: Exchanges | null, now = new Date()) {
  if (!weekly?.board) return { log, added: 0, seen: 0 };
  const board = structuredClone(weekly.board);
  attachBooks(board, books);
  attachExchanges(board, exchanges);
  const at = now.toISOString().slice(0, 16) + "Z";
  let added = 0;
  const found = engine.valueBets(board.games, { now: now.getTime() });
  for (const v of found) {
    const old = log[v.key];
    if (old) { old.last = at; continue; }
    log[v.key] = {
      key: v.key, id: v.g.id, sport: v.g.sport, competition: v.g.competition, kickoff: v.g.kickoff, home: v.g.home, away: v.g.away,
      market: v.l.m, side: v.l.s, line: v.l.l, pick: v.l.t,
      book: v.best.book, price: Number(v.best.net.toFixed(4)), fair: Number(v.fair.toFixed(4)), edge: Number(v.edge.toFixed(4)), found: at, last: at,
    };
    added += 1;
  }
  return { log, added, seen: found.length };
}

export function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, "utf8")) as T; } catch { return null; }
}

export function runValueLog(weekly: Weekly | null, books: Books | null, exchanges: Exchanges | null, path = VALUE_LOG_PATH) {
  const { log, added, seen } = logValue(readJson<Record<string, ValueEntry>>(path) ?? {}, weekly, books, exchanges);
  writeFileSync(path, JSON.stringify(log));
  return { added, seen, total: Object.keys(log).length };
}

export const loadValueRecord = (path = VALUE_RECORD_PATH) => readJson<ValueRecord>(path);
