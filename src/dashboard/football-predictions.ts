import { existsSync, readFileSync } from "node:fs";

import { COMPETITIONS } from "./weekly.js";
import { US_ENOUGH } from "./us-predictions.js";
import { flagOf } from "./flags.js";

/**
 * Every other football competition on the Predictions tab, UEFA's cups among them, in the same
 * day-by-day table as the frozen model's ten leagues (page.ts predictions), with its record below:
 * research/multi/football_predictions.py keeps three home · draw · away forecasts per game from
 * before kickoff (the price-free Analyst, the market without its margin, and the chance the picks
 * use) and scores them once the game is played, on 90 minutes.
 */
type Three = [number, number, number];
export type FootballRow = {
  id: string; league: string; kickoff: string; home: string; away: string;
  analyst: Three | null; market: Three | null; engine: Three | null;
  /** The team rating and goals model, league games only (football_models.py); missing in older files. */
  rating?: Three | null; goals?: Three | null;
  hs?: number; as_?: number; won?: 0 | 1 | 2;
};
type Score = { n: number; hit: number; logloss: number };
export type FootballPredictions = {
  built: string; leagues: string[]; games: FootballRow[]; since: string | null;
  record: Record<string, { n: number; analyst?: Score; market?: Score; engine?: Score; rating?: Score; goals?: Score }>;
};

export const FOOTBALL_PREDICTIONS_PATH = "research/out/football_predictions.json";

export function loadFootballPredictions(path = FOOTBALL_PREDICTIONS_PATH): FootballPredictions | null {
  if (!existsSync(path)) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as FootballPredictions;
    return Array.isArray(data.games) ? data : null;
  } catch {
    return null;
  }
}

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const name = (code: string) => COMPETITIONS[code] ?? code;
const SOURCES = ["analyst", "market", "engine", "rating", "goals"] as const;
const SOURCE_HEAD = ["Analyst", "Market", "Calibrated odds", "Team rating", "Goals model"] as const;

function recordTable(fp: FootballPredictions) {
  const keys = ["all", ...fp.leagues].filter((k) => fp.record[k]);
  if (!keys.length) return "";
  const cell = (s: Score | undefined, best: boolean) => (s ? `<td class="n">${best ? "<b>" : ""}${s.logloss.toFixed(3)}${best ? "</b>" : ""}</td>` : `<td class="n muted">–</td>`);
  const hit = (s: Score | undefined) => (s ? `<td class="n">${pct(s.hit)}</td>` : `<td class="n muted">–</td>`);
  const rows = keys.map((k) => {
    const r = fp.record[k]!;
    // Log-loss compared only where every source has the same games would be fairer; each source's own games are shown, so the counts differ.
    const losses = SOURCES.map((src) => r[src]?.logloss ?? Infinity);
    const best = Math.min(...losses);
    return `<tr><td>${k === "all" ? "<b>All</b>" : `${flagOf(k) ? `${flagOf(k)} ` : ""}${e(name(k))}`}</td><td class="n">${r.n}${r.n < US_ENOUGH ? ` <span class="muted small">too few</span>` : ""}</td>
      ${SOURCES.map((src) => hit(r[src])).join("")}${SOURCES.map((src, i) => cell(r[src], losses[i] === best)).join("")}</tr>`;
  }).join("");
  return `<div class="card us-record">
    <p class="muted small">Played games since ${e((fp.since ?? "").slice(0, 10))}, settled on 90 minutes. "Likeliest came in" is how often each source's likeliest result happened. Log-loss scores the chances themselves: lower is better, best in bold. Each source is scored on the games it forecast, so the counts can differ. Under ${US_ENOUGH} games a gap is mostly luck.</p>
    <div class="scroll"><table><thead><tr><th>Competition</th><th class="n">Games</th>${SOURCE_HEAD.map((h, i) => `<th class="n">${i === 0 ? `${h}: likeliest came in` : h}</th>`).join("")}${SOURCE_HEAD.map((h, i) => `<th class="n">${i === 0 ? `${h}: error score` : h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

/**
 * The other competitions' record, under the merged table: their games sit in it day by day beside
 * the ten leagues (page.ts predictions), each with the Analyst as its Model. Engine, the chance the
 * picks use, is scored here only. Empty when the daily run has not written the file.
 */
export function renderFootballRecord(fp: FootballPredictions | null) {
  if (!fp) return "";
  const table = recordTable(fp);
  return table ? `<h3 class="us-head">Every other competition: how the forecasts have done</h3>
    <p class="muted small">The games outside the ten leagues, the Champions League, Europa League and Conference League among them, scored against the result: <em class="us-src">Analyst</em> (their Model above), <em class="us-src">Market</em> (DraftKings without its margin), <em class="us-src">Calibrated odds</em> (the chance the picks use), and the <em class="us-src">Team rating</em> and <em class="us-src">Goals model</em> on league games, with the settings frozen for the ten leagues and not tested outside them before.</p>${table}` : "";
}
