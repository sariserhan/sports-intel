import { existsSync, readFileSync } from "node:fs";

import { COMPETITIONS } from "./weekly.js";
import { at, kick } from "./localtime.js";
import { US_ENOUGH } from "./us-predictions.js";

/**
 * Every other football competition on the Predictions tab, UEFA's cups among them:
 * research/multi/football_predictions.py keeps three home · draw · away forecasts per game from
 * before kickoff (the price-free Analyst, the market without its margin, and the chance the picks
 * use) and scores them once the game is played, on 90 minutes.
 */
type Three = [number, number, number];
export type FootballRow = {
  id: string; league: string; kickoff: string; home: string; away: string;
  analyst: Three | null; market: Three | null; engine: Three | null;
  hs?: number; as_?: number; won?: 0 | 1 | 2;
};
type Score = { n: number; hit: number; logloss: number };
export type FootballPredictions = {
  built: string; leagues: string[]; games: FootballRow[]; since: string | null;
  record: Record<string, { n: number; analyst?: Score; market?: Score; engine?: Score }>;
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
const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const name = (code: string) => COMPETITIONS[code] ?? code;
const SOURCES = ["analyst", "market", "engine"] as const;
const WHO = { analyst: "Analyst", market: "Market", engine: "Engine" } as const;
const NONE = {
  analyst: "The Analyst had no forecast for this game.",
  market: "No DraftKings price for this game.",
  engine: "Played before this log began: the engine's chance was not kept.",
} as const;

/** Home · draw · away in percent, the likeliest in bold. */
function three(p: Three | null, src: (typeof SOURCES)[number], row: FootballRow) {
  if (!p) return `<span class="muted" tabindex="0" data-tip="${e(NONE[src])}">none</span>`;
  const top = p.indexOf(Math.max(...p));
  const text = p.map((x, i) => (i === top ? `<b>${Math.round(x * 100)}</b>` : `${Math.round(x * 100)}`)).join(" · ");
  return `<span class="triple" tabindex="0" data-tip="${e(`${WHO[src]}: ${row.home} ${pct(p[0])}, draw ${pct(p[1])}, ${row.away} ${pct(p[2])}`)}">${text}</span>`;
}

function result(row: FootballRow) {
  if (row.won === undefined) return `<span class="muted">–</span>`;
  const p = row.engine ?? row.market ?? row.analyst;
  const said = p ? p.indexOf(Math.max(...p)) : null;
  const what = row.won === 1 ? "draw" : `${row.won === 0 ? row.home : row.away} won`;
  const mark = said === null ? "" : said === row.won ? ` <span class="small good-text">✓</span>` : ` <span class="small muted">✕</span>`;
  return `<b>${row.hs}–${row.as_}</b> <span class="muted small">${e(what)}</span>${mark}`;
}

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
    return `<tr><td>${k === "all" ? "<b>All</b>" : e(name(k))}</td><td class="n">${r.n}${r.n < US_ENOUGH ? ` <span class="muted small">too few</span>` : ""}</td>
      ${SOURCES.map((src) => hit(r[src])).join("")}${SOURCES.map((src, i) => cell(r[src], losses[i] === best)).join("")}</tr>`;
  }).join("");
  return `<div class="card us-record"><h3>How these forecasts have done</h3>
    <p class="muted small">Played games since ${e((fp.since ?? "").slice(0, 10))}, settled on 90 minutes. "Likeliest came in" is how often each source's likeliest result happened. Log-loss scores the chances themselves: lower is better, best in bold. Each source is scored on the games it forecast, so the counts can differ. Under ${US_ENOUGH} games a gap is mostly luck.</p>
    <div class="scroll"><table><thead><tr><th>Competition</th><th class="n">Games</th><th class="n">Analyst: likeliest came in</th><th class="n">Market</th><th class="n">Engine</th><th class="n">Analyst: log-loss</th><th class="n">Market</th><th class="n">Engine</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

/** The section under the frozen model's ten leagues. Empty when the daily run has not written the file. */
export function renderFootballPredictions(fp: FootballPredictions | null) {
  if (!fp) return "";
  const head = `<h2 class="us-head">Every other football competition</h2>
    <p class="intro"><span>Every football game on this week's board outside the ten leagues above, the Champions League, Europa League and Conference League among them, and the past seven days. Each game has three home · draw · away forecasts: <em class="us-src">Analyst</em>, the price-free forecast from results, chances, style and expected line-ups (with the confirmed line-ups when they were out before kickoff); <em class="us-src">Market</em>, DraftKings' price without its margin; and <em class="us-src">Engine</em>, the chance the picks use. The ten leagues above keep the frozen LightGBM model, whose study is not changed by this.</span></p>`;
  if (!fp.games.length) return `${head}<p class="empty">No game this week yet. The daily run adds them each morning.</p>`;
  const leagues = fp.leagues.filter((l) => fp.games.some((g) => g.league === l));
  const days = Map.groupBy(fp.games, (g) => g.kickoff.slice(0, 10));
  return `${head}${recordTable(fp)}
    <div class="toolbar"><div class="filters" role="group" aria-label="Competition">${["all", ...leagues].map((code, i) => `<button type="button" class="fp-filter" data-league="${e(code)}" aria-pressed="${i === 0}">${e(code === "all" ? "All" : name(code))}</button>`).join("")}</div></div>
    <div id="fp-predictions">${[...days].map(([day, rows]) => `<div class="day" data-day="${e(day)}"><h3>${e(dayName(day))}</h3><div class="scroll"><table class="matches"><thead><tr><th data-time>UTC</th><th>Match</th><th>Analyst</th><th>Market</th><th>Engine</th><th>Result</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-league="${e(r.league)}"${kick(r.kickoff)}><td class="time">${at(r.kickoff)}</td><td class="match"><span class="team">${e(r.home)}</span> <span class="muted">v</span> <span class="team">${e(r.away)}</span><div class="muted small">${e(name(r.league))}</div></td>
        ${SOURCES.map((src) => `<td>${three(r[src], src, r)}</td>`).join("")}<td class="nowrap">${result(r)}</td></tr>`).join("")}
    </tbody></table></div></div>`).join("")}</div>
    <p class="foot">Home · draw · away in percent, likeliest in bold. Kept as of the last run before kickoff and never changed after. ✓ where the Engine's likeliest result came in (the Market's, then the Analyst's, where it has none).</p>`;
}

/** Competition buttons for the section, the same way the others filter their tables. */
export const FOOTBALL_PREDICTIONS_SCRIPT = `
document.querySelectorAll(".fp-filter").forEach((button)=>button.addEventListener("click",()=>{const league=button.dataset.league;
  document.querySelectorAll(".fp-filter").forEach((other)=>other.setAttribute("aria-pressed",other===button));
  document.querySelectorAll("#fp-predictions tr[data-league]").forEach((row)=>{row.hidden=league!=="all"&&row.dataset.league!==league});
  document.querySelectorAll("#fp-predictions .day").forEach((day)=>{day.hidden=!day.querySelector("tr[data-league]:not([hidden])")})}));
`;

export const FOOTBALL_PREDICTIONS_STYLE = `
.fp-filter{padding:6px 12px;border-radius:999px;border:1px solid var(--line2);background:var(--surface);font-size:13px;font-weight:600;color:var(--text2)}.fp-filter[aria-pressed=true]{background:var(--text);color:var(--surface);border-color:var(--text)}
`;
