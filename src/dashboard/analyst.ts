import { existsSync, readFileSync } from "node:fs";

import { at, kick } from "./localtime.js";
import { COMPETITIONS, historyText, type Meeting, type Similar } from "./weekly.js";

/**
 * The Analyst tab: research/analyst/predict.py's forecasts from game data only (results, chances,
 * style, formation, expected and confirmed elevens). It never sees a price; the bookmakers' chances
 * are shown beside it only to say where it disagrees and whether it is beating them.
 */
export const ANALYST_PATH = "research/out/analyst.json";

type Forecast = { p: [number, number, number]; goals: [number, number]; over25: number; btts: number; score: string; score_p: number };
type Eleven = { formation: string | null; players: Array<[string, string]>; out: Array<[string, string]>;
  injured?: Array<{ name: string; t: string; p: string; at: string; u: string }>;
  key?: Array<{ name: string; impact: number; missing: string | null; doubt?: string | null }>;
  confirmed?: { formation: string | null; players: Array<[string, string]>; in: Array<[string, string]>; dropped: Array<[string, string]> } };
export type AnalystGame = {
  id: string; league: string; kickoff: string; home: string; away: string; early: Forecast; confirmed?: Forecast;
  xi: { home: Eleven; away: Eleven }; style: { home: Record<string, [number, number]>; away: Record<string, [number, number]> };
  market: [number, number, number] | null;
};
type Score = { games: number; log_loss: number; hit_rate: number };
export type Analyst = {
  built: string; games: Record<string, AnalystGame>;
  record: { analyst?: Score; analyst_early?: Score; bookmakers?: Score; head_to_head?: { games: number; analyst: number; bookmakers: number } };
  tested: Record<string, Score> | null;
};

/** Puts the Analyst's forecast on each board game it covers (game.an: p home/draw/away, g expected goals, c confirmed line-ups). */
export function attachAnalyst(board: { games: Array<{ id: string; [k: string]: unknown }> }, a: Analyst | null) {
  if (!a) return null;
  let n = 0;
  for (const g of board.games) {
    const x = a.games[g.id];
    if (!x) continue;
    const f = x.confirmed ?? x.early;
    g.an = { p: f.p, g: f.goals, c: x.confirmed ? 1 : 0 };
    n += 1;
  }
  return { built: a.built, games: n };
}

export function loadAnalyst(path = ANALYST_PATH): Analyst | null {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, "utf8")) as Analyst; } catch { return null; }
}

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Chances above 75% are shown in green, so a strong call stands out. */
export const SURE_CHANCE = 0.75;
const chance = (x: number) => (x > SURE_CHANCE ? `<span class="an-sure">${pct(x)}</span>` : pct(x));
const DISAGREE = 0.08;
/** Missing key players by team, as HTML: each team's name in a light pill, then its players; "" when none. */
const missingKeys = (g: AnalystGame) => ([[g.home, g.xi.home], [g.away, g.xi.away]] as Array<[string, Eleven]>)
  .map(([team, xi]) => [team, (xi.key ?? []).filter((k) => k.missing).map((k) => k.name)] as const)
  .filter(([, names]) => names.length).map(([team, names]) => `<span class="who">${e(team)}</span> ${e(names.join(", "))}`).join(" ");

/** Where the Analyst and the bookmakers part most: the result, and each one's chance of it. */
export function disagreement(g: AnalystGame) {
  if (!g.market) return null;
  const p = (g.confirmed ?? g.early).p;
  const i = [0, 1, 2].reduce((a, b) => (Math.abs(p[b]! - g.market![b]!) > Math.abs(p[a]! - g.market![a]!) ? b : a), 0);
  return { result: [`${g.home} win`, "a draw", `${g.away} win`][i]!, analyst: p[i]!, market: g.market[i]! };
}

/** Words for a style third: [low, middle, high]. Pressing is inverted: a low number presses hard. */
const STYLE_WORDS: Array<[string, string, [string, string, string]]> = [
  ["press", "Pressing", ["presses hard", "presses some", "sits off"]],
  ["poss", "Possession", ["little of the ball", "shares the ball", "keeps the ball"]],
  ["pass_acc", "Passing", ["loose passing", "steady passing", "precise passing"]],
  ["direct", "Build-up", ["short passing", "mixed", "direct, long balls"]],
  ["cross", "Crossing", ["few crosses", "some crosses", "crosses a lot"]],
  ["tempo", "Tempo", ["slow, few shots", "average tempo", "open, many shots"]],
  ["fouls", "Fouls", ["few fouls", "average fouls", "fouls a lot"]],
  ["xg_for", "Chances made", ["few chances", "average chances", "many chances"]],
  ["xg_against", "Chances allowed", ["allows few", "allows some", "allows many"]],
];

/** The largest gap between the Analyst and the bookmakers on any of home, draw, away. */
export function gap(g: AnalystGame) {
  if (!g.market) return null;
  const p = (g.confirmed ?? g.early).p;
  return Math.max(...p.map((x, i) => Math.abs(x - g.market![i]!)));
}

function threeWay(p: number[], home: string, away: string) {
  return `<span class="an-3">${[[home, p[0]], ["Draw", p[1]], [away, p[2]]].map(([label, x]) => `<span><b>${chance(x as number)}</b> <span class="muted small">${e(label)}</span></span>`).join("")}</span>`;
}

function eleven(side: Eleven, team: string) {
  const c = side.confirmed;
  const list = (c ?? side).players.map(([name, pos]) => `<li><span class="pos">${e(pos)}</span>${e(name)}</li>`).join("");
  const changes = c ? `${c.in.length ? `<p class="small"><b>In:</b> ${e(c.in.map(([n]) => n).join(", "))}</p>` : ""}${c.dropped.length ? `<p class="small"><b>Expected but not starting:</b> ${e(c.dropped.map(([n]) => n).join(", "))}</p>` : ""}${!c.in.length && !c.dropped.length ? `<p class="muted small">As expected.</p>` : ""}` : "";
  const key = (side.key ?? []).length ? `<p class="small"><b>Key players</b> <span class="muted">(goals a game they add over an average player, chances made and allowed)</span>: ${side.key!.map((k) => `${k.missing ? `<s>${e(k.name)}</s>` : e(k.name)} +${k.impact.toFixed(2)}${k.missing ? ` <span class="badge critical">missing</span>` : k.doubt ? ` <span class="badge warning">doubtful</span>` : ""}`).join(" · ")}</p>
    ${side.key!.filter((k) => k.missing || k.doubt).map((k) => `<p class="muted small">${e(k.name)}: ${e(k.missing || k.doubt)}</p>`).join("")}` : "";
  const hurt = (side.injured ?? []).filter((x) => !(side.key ?? []).some((k) => k.name === x.name && k.missing));
  const injured = hurt.length ? `<p class="small"><b>Reported out:</b> ${hurt.map((x) => `${e(x.name)} <a class="muted small" href="${e(/^https?:\/\//.test(x.u) ? x.u : "#")}" target="_blank" rel="noopener noreferrer">${e(x.p)}, ${e(x.at.slice(0, 10))}</a>`).join(" · ")}</p>` : "";
  return `<div class="an-xi">${key}${injured}<h4>${e(team)} <span class="muted small">${e((c?.formation ?? side.formation) || "formation unknown")} · ${c ? "confirmed" : "expected"}</span></h4>
    <ol>${list}</ol>${changes}${side.out.length ? `<p class="muted small">Suspended (sent off last game): ${e(side.out.map(([n]) => n).join(", "))}</p>` : ""}</div>`;
}

function styleTable(g: AnalystGame) {
  const rows = STYLE_WORDS.filter(([k]) => g.style.home[k] || g.style.away[k]).map(([k, label, words]) => {
    const cell = (x?: [number, number]) => (x ? e(words[x[1]]) : `<span class="muted">–</span>`);
    return `<tr><th scope="row">${e(label)}</th><td>${cell(g.style.home[k])}</td><td>${cell(g.style.away[k])}</td></tr>`;
  }).join("");
  return rows ? `<div class="scroll"><table class="an-style"><thead><tr><th></th><th>${e(g.home)}</th><th>${e(g.away)}</th></tr></thead><tbody>${rows}</tbody></table></div>` : "";
}

/** The badge says which result and which way: "Analyst 52% on Barcelona win, bookmakers 41%". */
function disagreeBadge(g: AnalystGame) {
  const x = disagreement(g)!;
  const tip = `The Analyst gives ${x.result} ${pct(x.analyst)}; the bookmakers, with their margin taken out, ${pct(x.market)}. Shown when the two differ by ${Math.round(DISAGREE * 100)} points or more on home, draw or away. It ${x.analyst > x.market ? "rates it higher" : "rates it lower"} than the market; the market is usually the better-informed side.`;
  return `<span class="badge warning" tabindex="0" data-tip="${e(tip)}">Analyst ${pct(x.analyst)} on ${e(x.result)}, bookmakers ${pct(x.market)}</span>`;
}

function gameCard(g: AnalystGame, hist?: { h2h?: Meeting[]; sim?: Similar }) {
  const f = g.confirmed ?? g.early;
  const d = gap(g);
  const moved = g.confirmed ? g.confirmed.p.map((x, i) => x - g.early.p[i]!) : null;
  const shift = moved && Math.max(...moved.map(Math.abs)) >= 0.02
    ? `<p class="small">Line-ups moved it: ${[[`${g.home} win`, moved[0]!], ["draw", moved[1]!], [`${g.away} win`, moved[2]!]].map(([k, x]) => `${k} ${(x as number) >= 0 ? "+" : ""}${Math.round((x as number) * 100)}`).join(", ")} points.</p>` : "";
  return `<details class="an-game" data-id="${e(g.id)}" data-league="${e(g.league)}" data-gap="${d ?? 0}" data-day="${e(g.kickoff.slice(0, 10))}"${kick(g.kickoff)}>
    <summary><span class="time">${at(g.kickoff)}</span><span class="an-teams"><b>${e(g.home)}</b> <span class="muted">v</span> <b>${e(g.away)}</b> <span class="muted small">${e(COMPETITIONS[g.league] ?? g.league)}</span>
      ${g.confirmed ? `<span class="badge good">Line-ups confirmed</span>` : ""}${d !== null && d >= DISAGREE ? disagreeBadge(g) : ""}${missingKeys(g) ? `<span class="badge critical out">${g.confirmed ? "Key player not starting" : "Key player out"}: ${missingKeys(g)}</span>` : ""}</span>
      <span class="an-pred">${threeWay(f.p, g.home, g.away)}<span class="muted small">Likeliest ${e(f.score)}</span></span></summary>
    <div class="an-body"><div class="an-hist">${historyText(hist, g.home, g.away)}</div>
      <div class="an-probs"><p class="small"><b>Analyst:</b> ${threeWay(f.p, g.home, g.away)}</p>
      ${g.market ? `<p class="small"><b>Bookmakers:</b> ${threeWay(g.market, g.home, g.away)}</p>` : `<p class="muted small">No bookmaker price on the board for this game.</p>`}</div>
      ${shift}
      <p class="small">Expected goals ${f.goals[0].toFixed(1)}–${f.goals[1].toFixed(1)} · over 2.5 goals ${chance(f.over25)} · both teams score ${chance(f.btts)} · likeliest score ${e(f.score)} (${pct(f.score_p)})</p>
      <div class="an-xis">${eleven(g.xi.home, g.home)}${eleven(g.xi.away, g.away)}</div>
      <h4>How they play</h4>${styleTable(g)}
    </div></details>`;
}

function recordCard(a: Analyst) {
  const t = a.tested;
  const r = a.record;
  const best = t?.confirmed ?? t?.lineup;
  const tested = best && t?.bookmakers ? `<p class="small">Tested on ${e(best.games.toLocaleString("en-US"))} past games, each predicted only from earlier ones: with confirmed line-ups the Analyst picked the result ${pct(best.hit_rate)} of the time (log loss ${best.log_loss.toFixed(4)}), the bookmakers' closing prices ${pct(t.bookmakers.hit_rate)} (${t.bookmakers.log_loss.toFixed(4)}). Lower log loss is better: the bookmakers are still ahead, and adding the Analyst to their price did not improve it, so treat it as a second opinion, not a tip.</p>` : "";
  const live = r.head_to_head?.games
    ? `<p class="small">Since forecasts began, on ${e(r.head_to_head.games)} played games: Analyst ${r.head_to_head.analyst.toFixed(4)}, bookmakers ${r.head_to_head.bookmakers.toFixed(4)} (log loss, lower is better)${r.analyst ? `; it picked the result in ${pct(r.analyst.hit_rate)} of ${e(r.analyst.games)} games` : ""}.</p>`
    : `<p class="muted small">Its live record starts as these games are played.</p>`;
  return `<div class="card"><h3>Is it beating the bookmakers?</h3>${tested}${live}</div>`;
}

/** `history`: each game's last meetings and records against similar sides by game id, from the weekly board (research/matchup.py). */
export function renderAnalyst(a: Analyst | null, history: Record<string, { h2h?: Meeting[]; sim?: Similar }> = {}) {
  if (!a || !Object.keys(a.games).length) return `<p class="empty">No Analyst forecasts yet. research/analyst/predict.py writes them on the daily run.</p>`;
  const games = Object.values(a.games).sort((x, y) => x.kickoff.localeCompare(y.kickoff));
  const leagues = [...new Set(games.map((g) => g.league))].sort((x, y) => (COMPETITIONS[x] ?? x).localeCompare(COMPETITIONS[y] ?? y));
  const days = [...new Set(games.map((g) => g.kickoff.slice(0, 10)))];
  const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return `<p class="intro"><span>The Analyst forecasts every football game from the game itself: results, chances created and allowed, how each side plays (pressing, possession, directness, crossing, tempo), its formation, and its expected eleven, with players sent off left out and each player's attacking threat counted. It never sees a price. When line-ups are confirmed, about an hour before kickoff, the forecast is redone with the real elevens. Built ${e(a.built.replace("T", " "))} UTC.</span></p>
    ${recordCard(a)}
    <div class="bs-filters"><label class="bs-field"><span>Competition</span><select id="an-league"><option value="">All</option>${leagues.map((l) => `<option value="${e(l)}">${e(COMPETITIONS[l] ?? l)}</option>`).join("")}</select></label>
      <label class="toggle"><input type="checkbox" id="an-disagree"> Only where it disagrees with the bookmakers <span class="muted small">(by ${Math.round(DISAGREE * 100)}+ points on home, draw or away)</span></label><span class="muted small" id="an-shown" role="status"></span></div>
    <div id="an-list">${days.map((d) => `<div class="day" data-day="${e(d)}"><h3>${e(dayName(d))}</h3>${games.filter((g) => g.kickoff.startsWith(d)).map((g) => gameCard(g, history[g.id])).join("")}</div>`).join("")}</div>`;
}

export const ANALYST_SCRIPT = `
(() => {
  const league = document.getElementById("an-league"); const disagree = document.getElementById("an-disagree");
  if (!league || !disagree) return;
  const draw = () => {
    let n = 0;
    for (const g of document.querySelectorAll(".an-game")) {
      const show = (!league.value || g.dataset.league === league.value) && (!disagree.checked || Number(g.dataset.gap) >= ${DISAGREE});
      g.hidden = !show; if (show) n += 1;
    }
    for (const d of document.querySelectorAll("#an-list .day")) d.hidden = !d.querySelector(".an-game:not([hidden])");
    document.getElementById("an-shown").textContent = n + " game" + (n === 1 ? "" : "s");
  };
  league.addEventListener("change", draw); disagree.addEventListener("change", draw); draw();
})();
`;

export const ANALYST_STYLE = `
.an-game{border:1px solid var(--line);border-radius:12px;margin:8px 0;padding:0 12px;background:var(--surface,transparent)}
.an-game>summary{width:auto;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;padding:10px 0;cursor:pointer;list-style:none}
.an-game>summary::-webkit-details-marker{display:none}
.an-game .time{font-variant-numeric:tabular-nums;color:var(--text2);min-width:42px}
.an-teams{flex:1 1 260px;min-width:0;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.an-game .badge{white-space:normal;max-width:100%;overflow-wrap:anywhere}.an-game>summary>*{min-width:0}
.an-pred{display:flex;flex-direction:column;align-items:flex-end;gap:2px}
.badge.out{white-space:normal;flex-wrap:wrap}.badge .who{background:var(--surface);color:var(--text);border-radius:999px;padding:0 7px;font-weight:700}
.an-3{display:inline-flex;gap:12px;flex-wrap:wrap}.an-sure{color:var(--good);font-weight:700}
.an-body{padding:4px 0 12px;border-top:1px solid var(--line)}
.an-xis{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin:10px 0}
.an-xi h4{margin:0 0 6px;font-size:14px}.an-xi ol{margin:0;padding-left:20px;font-size:13px;line-height:1.5}
.an-xi .pos{display:inline-block;min-width:44px;color:var(--text2);font-size:12px}
.an-style{font-size:13px;width:100%}.an-style th[scope=row]{font-weight:500;color:var(--text2);width:30%}
@media (max-width:600px){.an-pred{align-items:flex-start;width:100%}}
`;
