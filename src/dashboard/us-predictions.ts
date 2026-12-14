import { sportTag } from "./sport-names.js";
import { existsSync, readFileSync } from "node:fs";

import { COMPETITIONS } from "./weekly.js";
import { at, kick } from "./localtime.js";
import { liveAttrs, US_SPORT } from "./live-scores.js";
import { flagCrest, flagOf } from "./flags.js";

/**
 * Basketball and American football on the Predictions tab: research/multi/us_predictions.py keeps
 * three chances per game from before kickoff (the engine's Elo, the market without its margin, and
 * the chance the picks use) and scores them once the game is played.
 */
export type UsRow = {
  id: string; league: string; kickoff: string; home: string; away: string;
  elo: number | null; market: number; engine: number; at: string | null; late?: boolean;
  hs?: number; as_?: number; won?: number;
};
type Score = { n: number; hit: number; logloss: number };
export type UsPredictions = {
  built: string; leagues: string[]; games: UsRow[]; since: string | null;
  record: Record<string, { n: number; elo?: Score; market?: Score; engine?: Score }>;
};

export const US_PREDICTIONS_PATH = "research/out/us_predictions.json";

export function loadUsPredictions(path = US_PREDICTIONS_PATH): UsPredictions | null {
  if (!existsSync(path)) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as UsPredictions;
    return Array.isArray(data.games) ? data : null;
  } catch {
    return null;
  }
}

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const clock = (iso: string) => iso.slice(11, 16);
const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const name = (code: string) => COMPETITIONS[code] ?? code;
/** Enough settled games before a gap between two sources means much; below it the table says so. */
export const US_ENOUGH = 200;

/** Home and away in percent, the likelier side in bold. */
function pair(home: number | null, who: string, row: UsRow) {
  if (home === null) return `<span class="muted" tabindex="0" data-tip="Elo needs a few games this season from both teams first.">none</span>`;
  const [h, a] = [Math.round(home * 100), 100 - Math.round(home * 100)];
  const text = home >= 0.5 ? `<b>${h}</b> · ${a}` : `${h} · <b>${a}</b>`;
  return `<span class="triple" tabindex="0" data-tip="${e(`${who}: ${row.home} ${pct(home)}, ${row.away} ${pct(1 - home)}`)}">${text}</span>`;
}

function result(row: UsRow) {
  if (row.won === undefined) return `<span class="muted">–</span>`;
  if (row.won === 0.5) return `<b>${row.hs}–${row.as_}</b> <span class="muted small">tie</span>`;
  if (Math.round(row.engine * 100) === 50) return `<b>${row.hs}–${row.as_}</b> <span class="muted small">no favourite</span>`;
  const right = (row.engine > 0.5) === (row.won === 1);
  return `<b>${row.hs}–${row.as_}</b> <span class="small ${right ? "good-text" : "muted"}">${right ? "✓ favourite won" : "✕ upset"}</span>`;
}

function recordTable(us: UsPredictions) {
  const keys = ["all", ...us.leagues].filter((k) => us.record[k]);
  if (!keys.length) return "";
  const cell = (s: Score | undefined, best: boolean) => (s ? `<td class="n">${best ? "<b>" : ""}${s.logloss.toFixed(3)}${best ? "</b>" : ""}</td>` : `<td class="n muted">–</td>`);
  const hit = (s: Score | undefined) => (s ? `<td class="n">${pct(s.hit)}</td>` : `<td class="n muted">–</td>`);
  const rows = keys.map((k) => {
    const r = us.record[k]!;
    const losses = (["elo", "market", "engine"] as const).map((src) => r[src]?.logloss ?? Infinity);
    const best = Math.min(...losses);
    return `<tr><td>${k === "all" ? "<b>All</b>" : `${flagOf(k) ? `${flagOf(k)} ` : ""}${e(name(k))}`}</td><td class="n">${r.n}${r.n < US_ENOUGH ? ` <span class="muted small">too few</span>` : ""}</td>
      ${hit(r.elo)}${hit(r.market)}${hit(r.engine)}${cell(r.elo, losses[0] === best)}${cell(r.market, losses[1] === best)}${cell(r.engine, losses[2] === best)}</tr>`;
  }).join("");
  return `<div class="card us-record"><h3>How these forecasts have done</h3>
    <p class="muted small">Played games since ${e((us.since ?? "").slice(0, 10))}, ties left out. "Favourite won" is how often each source's likelier side won. Log-loss scores the chances themselves: lower is better, best in bold. Under ${US_ENOUGH} games a gap is mostly luck.</p>
    <div class="scroll"><table><thead><tr><th>League</th><th class="n">Games</th><th class="n">Elo: favourite won</th><th class="n">Market</th><th class="n">Engine</th><th class="n">Elo: log-loss</th><th class="n">Market</th><th class="n">Engine</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

/** The section under the football forecasts. Empty when the daily run has not written the file. */
export function renderUsPredictions(us: UsPredictions | null) {
  if (!us) return "";
  const head = `<h2 class="us-head">Basketball, ice hockey and ${sportTag("football", "American football")}</h2>
    <p class="intro"><span>The NBA, college basketball, the NHL, the NFL and college football, from this week's board and the past seven days. Each game has three home · away chances: <em class="us-src">Elo</em>, the engine's own rating of the teams from their earlier games; <em class="us-src">Market</em>, DraftKings' price without its margin; and <em class="us-src">Engine</em>, the chance the picks use. The engine's monthly tests (REFITS.md) have so far found Elo and its other factors less accurate than the market in every league, so Engine starts from Market and adds only its calibration. College basketball shows only the games on the board.</span></p>`;
  if (!us.games.length) return `${head}<p class="empty">No game this week yet. The daily run adds them each morning.</p>`;
  const leagues = us.leagues.filter((l) => us.games.some((g) => g.league === l));
  const days = Map.groupBy(us.games, (g) => g.kickoff.slice(0, 10));
  const lateTip = "Worked out after the game, from earlier games and DraftKings' price: the log began after it was played. Elo still uses only games before it.";
  return `${head}${recordTable(us)}
    <div class="toolbar"><div class="filters" role="group" aria-label="League">${["all", ...leagues].map((code, i) => `<button type="button" class="us-filter" data-league="${e(code)}" aria-pressed="${i === 0}">${code === "all" ? "" : flagCrest(code)}${e(code === "all" ? "All" : name(code))}</button>`).join("")}</div></div>
    <div id="us-predictions">${[...days].map(([day, rows]) => `<div class="day" data-day="${e(day)}"><h3>${e(dayName(day))}</h3><div class="scroll"><table class="matches"><thead><tr><th data-time>UTC</th><th>Game</th><th>Elo</th><th>Market</th><th>Engine</th><th>Result</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-league="${e(r.league)}"${kick(r.kickoff)}><td class="time">${at(r.kickoff)}</td><td class="match"><span class="team">${e(r.home)}</span> <span class="muted">v</span> <span class="team">${e(r.away)}</span><div class="muted small">${flagOf(r.league) ? `${flagOf(r.league)} ` : ""}${e(name(r.league))}${r.late ? ` · <span tabindex="0" data-tip="${e(lateTip)}">worked out after</span>` : ""}</div></td>
        <td>${pair(r.elo, "Elo", r)}</td><td>${pair(r.market, "Market", r)}</td><td>${pair(r.engine, "Engine", r)}</td><td class="nowrap" data-kind="result"${r.won === undefined ? liveAttrs(US_SPORT[r.league] ?? "", r.league, r.id, r.kickoff) : ""}>${result(r)}</td></tr>`).join("")}
    </tbody></table></div></div>`).join("")}</div>
    <p class="foot">Home · away in percent, likeliest in bold. Kept as of the last run before kickoff and never changed after.</p>`;
}

/** League buttons for the section, the same way the football ones filter their table. */
export const US_PREDICTIONS_SCRIPT = `
document.querySelectorAll(".us-filter").forEach((button)=>button.addEventListener("click",()=>{const league=button.dataset.league;
  document.querySelectorAll(".us-filter").forEach((other)=>other.setAttribute("aria-pressed",other===button));
  document.querySelectorAll("#us-predictions tr[data-league]").forEach((row)=>{row.hidden=league!=="all"&&row.dataset.league!==league});
  document.querySelectorAll("#us-predictions .day").forEach((day)=>{day.hidden=!day.querySelector("tr[data-league]:not([hidden])")})}));
`;

export const US_PREDICTIONS_STYLE = `
.us-src{font-style:normal;font-weight:700}
.us-head{margin:36px 0 6px;padding-top:24px;border-top:1px solid var(--line)}.us-record{margin:12px 0 16px}.us-record h3{margin-top:0}
.us-filter{padding:6px 12px;border-radius:999px;border:1px solid var(--line2);background:var(--surface);font-size:13px;font-weight:600;color:var(--text2)}.us-filter[aria-pressed=true]{background:var(--text);color:var(--surface);border-color:var(--text)}
`;
