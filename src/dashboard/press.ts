import { existsSync, readFileSync } from "node:fs";

import type { Board } from "./builder.js";

/**
 * Local press: headlines from each league's own country and language (research/press.py), matched
 * to the two teams of each game on Build a slip and tagged by topic. Shown for reading before a bet;
 * nothing here changes a chance.
 */
export const PRESS_PATH = "research/out/press.json";

export type PressItem = { t: string; u: string; p: string; lang: string; at: string; tags: string[] };
export type Press = { built: string; feeds: number; failed: string[]; games: Record<string, { home?: PressItem[]; away?: PressItem[] }> };
export type BoardPress = { built: string; feeds: number; failed: string[]; games: number };

export function loadPress(path = PRESS_PATH): Press | null {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, "utf8")) as Press; } catch { return null; }
}

const safe = (items: PressItem[] | undefined) => (items ?? []).filter((it) => /^https?:\/\//.test(it.u) && typeof it.t === "string");

/** Puts each game's headlines on it (game.press) and returns when they were read; null with no press file. */
export function attachPress(board: Board, press: Press | null): BoardPress | null {
  if (!press) return null;
  let games = 0;
  for (const g of board.games) {
    const p = press.games?.[g.id];
    if (!p) continue;
    const home = safe(p.home); const away = safe(p.away);
    if (!home.length && !away.length) continue;
    g.press = { home, away };
    games += 1;
  }
  return { built: press.built, feeds: press.feeds, failed: press.failed ?? [], games };
}
