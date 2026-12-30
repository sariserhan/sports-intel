import { LEAGUES } from "../../contract/sports-data/v1/catalog.js";
import { v4For, v4Summary, type V4Data } from "./v4.js";
import { Markup, sportMarkup, sportTag } from "./sport-names.js";
import { existsSync, readFileSync } from "node:fs";

import type { Board } from "./builder.js";
import { at, kick } from "./localtime.js";

/**
 * The weekly picks built by research/weekly.py: every priced market of the week's games across
 * football and the American sports, with two slips per sport and two across all of them. This
 * file only reads and draws what the Python builder wrote; nothing here changes a chance.
 */
export const WEEKLY_PATH = "research/out/weekly.json";

export type WeeklyLeg = {
  id: string; sport: string; competition: string; kickoff: string; home: string; away: string;
  market: "winner" | "double_chance" | "handicap" | "total"; side: string; line: number | null; pick: string;
  price: number; priced_chance: number; chance: number; held_because: string[]; market_usable: boolean; market_note: string | null;
  why?: string[];
  opening?: { chance: number; day: string };
  /** On the surest winners only: the game's last meetings and records against sides like the opponent, as on a row. */
  h2h?: Meeting[]; sim?: Similar;
  /** On the surest winners only: how this league's 70%+ favourites did against their price (research/reliability.py). */
  league?: { n: number; priced: number; won: number; verdict: string };
};
/** research/matchup.py Strength.similar: a side's record at this venue since 2019 against sides whose share of the points then was near the opponent's share now. */
export type SimilarRecord = { w: number; d: number; l: number; n: number; share: number };
export type Similar = { home?: SimilarRecord; away?: SimilarRecord };
/** One past meeting (research/matchup.py): date, 1 if this game's home side hosted, home side's score, away side's score, the stadium when known. */
export type Meeting = [string, number, number, number, string?];
export type WeeklySlip = {
  legs: number; combined_price: number; chance_all_win: number; expected_return: number;
  by_competition: Record<string, number>; by_market: Record<string, number>; picks: WeeklyLeg[];
};
export type WeeklyRow = {
  id: string; sport: string; competition: string; kind?: string; kickoff: string; home: string; away: string;
  form?: { home: string | null; away: string | null } | null; key_out?: { home: string[]; away: string[] } | null;
  can_go_to_extra_time?: boolean | null; legs: WeeklyLeg[];
  /** The two teams' last meetings, newest first, at most four. */
  h2h?: Meeting[]; sim?: Similar;
};
type Recommendations = { eligible_games?: number; slips: WeeklySlips; sure?: WeeklySure };
export type WeeklyTab = {
  eligible_games?: number; daily?: Recommendations;
  title: string; games: number; unpriced: number; candidates: number;
  /**
   * research/slip.py: the best single, double and treble by expected return, offered only at
   * min_return or more; by_size keeps every size's best, offered or not (on pages built before
   * 6 Dec 2026, the 10x slip's chance per size). ten and long are the 10x option.
   */
  slips: WeeklySlips; rows: WeeklyRow[];
  /** research/slip.py sure: the week's likeliest winners, one a game, and slips of the surest few. */
  sure?: WeeklySure;
};
export type WeeklySure = { min_chance: number; legs: WeeklyLeg[]; slips: Record<string, WeeklySlip>; left_out?: string[] };
/** What research/reliability.py found about the history lines and the leagues. */
export type Tested = { built: string; meetings: number; similar: number; flagged: string[]; leagues_less: string[]; leagues_more: string[] };
export type WeeklySlips = {
  millionaire?: Record<string, WeeklySlip>;
  combined?: WeeklySlip | null;
  targets?: Partial<Record<"1.5" | "2" | "3", WeeklySlip | null>>;
  best?: WeeklySlip[]; by_size: Record<string, number | { chance: number; expected_return: number }>; min_return?: number;
  /** The 10x option, kept beside the recommendation, and the chance of the best 10x slip per size. */
  ten?: WeeklySlip | null; long?: WeeklySlip | null; ten_sizes?: Record<string, number>;
};
export type MarketVerdict = { name: string; usable: boolean; n: number; priced?: number; won?: number; gap?: number; why?: string | null };
export type Weekly = {
  built: string; window: [string, string]; target?: number;
  rules: { min_leg: number; min_target_chance?: number; sure_min?: number; long_min?: number; min_price?: number; cap_mix: number; cap_sport: number; max_legs: number; long_share?: number; best_legs?: number; min_return?: number };
  markets: Record<string, MarketVerdict>; tabs: Record<string, WeeklyTab>;
  /** Every priced game with every leg, for the Build a slip tab (builder.ts). */
  board?: Board;
  tested?: Tested | null;
};

/** The saved weekly picks, or null when the builder has not run or wrote something unreadable. */
export function loadWeekly(path = WEEKLY_PATH): Weekly | null {
  if (!existsSync(path)) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as Weekly;
    return data && typeof data === "object" && data.tabs ? data : null;
  } catch {
    return null;
  }
}

const e = (value: unknown) => (value instanceof Markup ? value.html : String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`));
/** A sport's name, marked for the US reader's usage (sport-names.ts). */
const sportName = (key: string) => sportMarkup(key, SPORT_NAMES[key] ?? key);
const whole = (value: number) => `${Math.round(value * 100)}%`;
const exact = (value: number) => value > 0 && value < 0.01 ? `${Number((value * 100).toPrecision(3))}%` : `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`;
const times = (value: number) => `${Number.isInteger(value) || value >= 100 ? value.toFixed(0) : value.toFixed(value >= 10 ? 1 : 2)}×`;
const clock = (value: string) => new Date(value).toISOString().slice(11, 16);
const day = (value: string) => new Date(value).toISOString().slice(0, 10);
const dayName = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const shortDate = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const info = (tip: string) => `<span class="info" tabindex="0" role="note" aria-label="${e(tip)}" data-tip="${e(tip)}">?</span>`;

/** "1 in 11": how often a slip with this chance comes in, the easiest way to read a small chance. */
export const oneIn = (chance: number) => (chance <= 0 ? "never" : chance >= 0.5 ? `${whole(chance)} of weeks` : `1 week in ${Math.round(1 / chance)}`);

export const SPORT_NAMES: Record<string, string> = { soccer: "Football", basketball: "Basketball", hockey: "Hockey", football: "American football", baseball: "Baseball" };
const MARKET_NAMES: Record<WeeklyLeg["market"], string> = { winner: "Winner", double_chance: "Double chance", handicap: "Handicap", total: "Total" };
export const COMPETITIONS: Record<string, string> = {
  ...Object.fromEntries(LEAGUES.map(({ l, n }) => [l, n])),
  "eng.1": "Premier League", "eng.2": "Championship", "eng.3": "League One", "eng.4": "League Two", "eng.5": "National League",
  "esp.1": "LaLiga", "esp.2": "LaLiga 2", "ita.1": "Serie A", "ita.2": "Serie B", "ger.1": "Bundesliga", "ger.2": "2. Bundesliga",
  "fra.1": "Ligue 1", "ned.1": "Eredivisie", "por.1": "Primeira Liga", "tur.1": "Süper Lig", "sco.1": "Scottish Premiership",
  "bel.1": "Belgian Pro League", "aut.1": "Austrian Bundesliga", "den.1": "Danish Superliga", "gre.1": "Greek Super League",
  "ksa.1": "Saudi Pro League", "bra.1": "Brasileirão", "usa.1": "MLS",
  "jpn.1": "J1 League", "rsa.1": "South African Premiership", "aus.1": "A-League", "nor.1": "Eliteserien", "swe.1": "Allsvenskan",
  "chi.1": "Chilean Primera", "arg.1": "Argentine Primera", "fra.2": "Ligue 2", "ned.2": "Eerste Divisie", "sco.2": "Scottish Championship",
  "uefa.champions": "Champions League", "uefa.europa": "Europa League", "uefa.europa.conf": "Conference League", "uefa.nations": "Nations League",
  "eng.fa": "FA Cup", "eng.league_cup": "League Cup", "esp.copa_del_rey": "Copa del Rey", "ita.coppa_italia": "Coppa Italia",
  "ger.dfb_pokal": "DFB-Pokal", "fra.coupe_de_france": "Coupe de France", "ned.cup": "KNVB Cup", "por.taca.portugal": "Taça de Portugal",
  "sco.tennents": "Scottish Cup", "sco.cis": "Scottish League Cup", "ksa.kings.cup": "King's Cup",
  nba: "NBA", wnba: "WNBA", "mens-college-basketball": "College basketball", "womens-college-basketball": "Women's college basketball",
  nhl: "NHL", nfl: "NFL", "college-football": "College football", cfl: "CFL", ufl: "UFL", mlb: "MLB",
};
export const competition = (code: string) => COMPETITIONS[code] ?? code;

/** Low, medium or high by the slip's chance, in the dashboard's existing risk colours. */
const risk = (chance: number): readonly [string, string] => (chance >= 0.25 ? ["low", "Lower risk"] : chance >= 0.08 ? ["medium", "Medium risk"] : ["high", "High risk"]);

function movement(leg: WeeklyLeg) {
  if (!leg.opening) return "";
  const delta = Math.round((leg.chance - leg.opening.chance) * 10000) / 100;
  const text = `${shortDate(leg.opening.day)}: ${(leg.opening.chance * 100).toFixed(1)}% → ${(leg.chance * 100).toFixed(1)}% at refresh (${delta > 0 ? "+" : ""}${delta} pts)`;
  return Math.abs(delta) >= 5 ? `<strong class="small">Model shift · ${e(text)}</strong>` : `<div class="muted small">${e(text)}</div>`;
}

function whatIf(slip: WeeklySlip) {
  if (slip.picks.length < 2) return "";
  const rows = slip.picks.map((leg, index) => {
    const rest = slip.picks.filter((_, i) => i !== index);
    const probability = rest.reduce((a, l) => a * l.chance, 1);
    const price = rest.reduce((a, l) => a * l.price, 1);
    return `<tr><td>${e(leg.pick)}<br><small>${e(leg.home)} v ${e(leg.away)}</small></td><td class="n">${probability < .01 ? exact(probability) : (100 * probability).toFixed(1) + "%"}</td><td class="n">${price.toFixed(2)}×</td></tr>`;
  });
  return `<details class="pick-detail"><summary>What if I remove a leg?</summary>
    <p class="muted small">One removal at a time, using the published prices. Your slip stays unchanged.</p>
    <div class="scroll"><table><thead><tr><th>Without</th><th>Chance</th><th>Payout</th></tr></thead><tbody>
    <tr><td>Original slip</td><td class="n">${slip.chance_all_win < .01 ? exact(slip.chance_all_win) : (100 * slip.chance_all_win).toFixed(1) + "%"}</td><td class="n">${slip.combined_price.toFixed(2)}×</td></tr>${rows.join("")}</tbody></table></div></details>`;
}

function modelShifts(tab: WeeklyTab) {
  const shifts = tab.rows.flatMap(row => row.legs).filter(l => l.opening && Math.round(Math.abs(l.chance-l.opening.chance)*10000) >= 500);
  if (!shifts.length) return "";
  return `<details class="card pick-detail"><summary>Confidence changes · ${shifts.length} moved by 5+ points</summary>
    <p>First archived estimate in this fixture window versus the latest pregame refresh. These are not new recommendations.</p>
    ${shifts.map(l => `<p>${e(l.home)} v ${e(l.away)} · ${e(l.pick)}<br>${movement(l)}</p>`).join("")}</details>`;
}

function choices(group: Recommendations, target: number) {
  const s = group.slips;
  const picks = new Map<string,WeeklySlip>();
  if (s.combined) picks.set("Combined",s.combined);
  for (const [n,pick] of Object.entries(group.sure?.slips ?? {})) picks.set("Surest " + n,pick);
  for (const pick of s.best ?? []) picks.set("Best " + pick.legs + "-leg",pick);
  for (const [n,pick] of Object.entries(s.targets ?? {})) if (pick) picks.set(n + "×",pick);
  if (s.ten) picks.set(times(target),s.ten);
  if (s.long) picks.set("Long",s.long);
  for (const [stake,pick] of Object.entries(s.millionaire ?? {})) picks.set("Millionaire Picks " + usd(Number(stake)),pick);
  return picks;
}

function compareWindows(tab: WeeklyTab, target: number) {
  if (!tab.daily) return "";
  const daily = choices(tab.daily,target), weekly = choices(tab,target);
  const cell = (s?: WeeklySlip) => s ? `${exact(s.chance_all_win)} · ${times(s.combined_price)} · ${s.legs}` : "—";
  const names = [...new Set([...daily.keys(), ...weekly.keys()])];
  if (!names.length) return "";
  return `<details class="card pick-detail"><summary>Compare Daily and Weekly</summary>
    <p>Model chance · payout at publication · legs. A dash means no published slip.</p>
    <div class="scroll"><table><thead><tr><th>Slip</th><th>Daily</th><th>Weekly</th></tr></thead><tbody>
    ${names.map(name => `<tr><td>${e(name)}</td><td>${cell(daily.get(name))}</td><td>${cell(weekly.get(name))}</td></tr>`).join("")}</tbody></table></div></details>`;
}

function concentration(s: WeeklySlip) {
  if (s.legs < 2) return "";
  const teams = new Map<string, string>();
  const repeats = new Set<string>();
  for (const leg of s.picks) for (const team of [leg.home,leg.away]) {
    const key = leg.sport + ":" + team.trim().toLowerCase();
    if (teams.has(key) && teams.get(key) !== leg.id) repeats.add(team);
    teams.set(key,leg.id);
  }
  const flags = [...repeats].map(t => t + " plays more than once");
  for (const [groups, label] of [[s.by_competition,competition],[s.by_market,(k: string) => MARKET_NAMES[k as WeeklyLeg["market"]] ?? k]] as const) {
    for (const [k,n] of Object.entries(groups)) if (n > s.legs / 2) flags.push(`${n}/${s.legs} in ${label(k)}`);
  }
  return flags.length ? `<p class="small"><b>Shared exposure:</b> ${e(flags.join(" · "))}. The estimate assumes independent outcomes; shared factors may affect multiple legs.</p>` : "";
}

function overlap(tab: WeeklyTab, target: number) {
  const games = new Map<string, { match: string; titles: Set<string> }>();
  function add(title: string, slip?: WeeklySlip | null) {
    for (const leg of slip?.picks ?? []) {
      const game = games.get(leg.id) ?? { match: `${leg.home} v ${leg.away} · ${shortDate(day(leg.kickoff))}`, titles: new Set<string>() };
      game.titles.add(title);
      games.set(leg.id, game);
    }
  }
  for (const [period, group] of [["Daily", tab.daily], ["Weekly", tab]] as const) {
    if (!group) continue;
    for (const [name,pick] of choices(group,target)) add(period + " " + name,pick);
  }
  const shared = [...games.values()].filter(g => g.titles.size > 1).sort((a,b) => b.titles.size - a.titles.size);
  if (!shared.length) return "";
  return `<details class="card pick-detail"><summary>Slip overlap · ${shared.length} shared ${shared.length === 1 ? "game" : "games"}</summary>
    <p>One result can affect several slips, even when they use different markets.</p>
    ${shared.map(g => `<p><b>${e(g.match)}</b><br><span class="muted small">${e([...g.titles].join(" · "))}</span></p>`).join("")}</details>`;
}

function skipped(tab: Recommendations, minimum: number) {
  if (tab.eligible_games === undefined) return "";
  const reasons: string[] = [];
  const n = tab.sure?.legs.length ?? 0;
  const missing = [3,5,8].filter(size => size > n);
  if (missing.length) reasons.push(`Surest ${missing.join(", ")}: ${n} eligible winners after league checks and competition limits.`);
  if (!tab.slips.combined) reasons.push("Combined: no two different games reached 70% together under the limits.");
  const targets = Object.entries(tab.slips.targets ?? {}).filter(([,s]) => !s).map(([t]) => t + "×");
  if (targets.length) reasons.push(`${targets.join(", ")}: no qualifying combination found in these payout ranges at the required confidence.`);
  const offered = new Set(tab.slips.best?.map(s => s.legs));
  const absent = ["single","double","treble"].filter((_,i) => !offered.has(i+1));
  if (absent.length) reasons.push(`Best ${absent.join(", ")}: not enough distinct eligible games within the limits or the estimated return fell below ${(tab.slips.min_return ?? 1).toFixed(2)} per unit.`);
  if (!tab.slips.ten) reasons.push("10× and Long: no eligible combination reached the target.");
  else if (!tab.slips.long) reasons.push("Long: no longer combination retained enough of the 10× slip’s chance.");
  if (!reasons.length) return "";
  return `<details class="pick-detail"><summary>Why were slips skipped?</summary>
    <p>${tab.eligible_games} games passed the ${whole(minimum)} per-leg checks.</p>${reasons.map(r => `<p>${e(r)}</p>`).join("")}</details>`;
}

function legLine(leg: WeeklyLeg) {
  return `<div class="leg-row"><div><span class="pick">${e(leg.pick)}</span> <span class="mkt">${e(MARKET_NAMES[leg.market])}</span>
      <div class="leg-match">${e(leg.home)} v ${e(leg.away)}</div>
      <span data-slip-score="${e([leg.sport, leg.competition, leg.kickoff, legKey(leg)].join("|"))}"></span>
      <div class="muted small">${at(leg.kickoff, "dayclock")} · ${e(competition(leg.competition))}</div>${movement(leg)}<div class="small" data-pick-alert="${e(leg.id)}"></div></div>
    <div class="leg-chance"><span tabindex="0" data-tip="${e(`Bookmakers' chance without their margin ${exact(leg.priced_chance)}, moved to ${exact(leg.chance)} by how often legs like this won before`)}">${whole(leg.chance)}</span><span class="muted small px" data-k="${e(legKey(leg))}" data-pre="@ ">@ ${leg.price.toFixed(2)}</span></div></div>`;
}

/** The engine's reasons as paragraphs, or nothing when the builder wrote none. */
const whyText = (leg: WeeklyLeg) => (leg.why?.length ? leg.why.map((paragraph) => `<p>${e(paragraph)}</p>`).join("") : "");

/** A leg's key in Build a slip's board (builder.client.js E.key), so a slip here can be loaded into the slip panel. */
/** Follow a slip: the Following tab then tracks it until every leg settles (builder.client.js follow). */
export const followButton = (source: "picks" | "model", title: string, keys: string[]) =>
  `<button type="button" class="slip-follow" data-source="${source}" data-title="${e(title)}" data-keys="${e(JSON.stringify(keys))}">Follow this slip</button>`;
const legKey = (leg: WeeklyLeg) => `${leg.id}|${leg.market}|${leg.side}|${leg.line}`;
/** A slip leg that opens to the engine's reasons and closes again on a second click. */
const slipLeg = (leg: WeeklyLeg) => (leg.why?.length
  ? `<li><details class="why-leg"><summary>${legLine(leg)}<span class="why-hint" aria-hidden="true">Why</span></summary><div class="why-text">${whyText(leg)}</div></details></li>`
  : `<li>${legLine(leg)}</li>`);

type HistoryFor = (kind:string)=>string;

function historyFor(review: Review|null, key:string, label:string): HistoryFor {
  return kind=>{
    const record = review?.recommendation_history?.[key]?.[label+" "+kind];
    if (!record) return "";
    const lines = [7,30,90].map(n=>{
      const r=record[n];
      if(!r) return "";
      return `<p><b>${n} days</b> · ${r.won} wins in ${r.settled} fully settled slips · ${r.expected} expected wins · longest losing streak: ${r.longest}<br>${r.qualified} qualifying days · ${r.skipped} recorded skips</p>`;
    });
    return `<details class="pick-detail"><summary>Track record · 7 / 30 / 90 days</summary>${lines.join("")}<p class="muted small">By publication date. Only explicit skips count. Unfinished and void legs excluded from results.</p></details>`;
  };
}

function slipCard(title: string, rule: string, slip: WeeklySlip | null, emptyText: string, target?: number, history = "") {
  if (!slip) return `<article class="slip"><div class="slip-head"><h3>${e(title)}</h3>${info(rule)}</div><p class="muted">${e(emptyText)}</p></article>`;
  const [level, label] = risk(slip.chance_all_win);
  const sports = [...new Set(slip.picks.map((leg) => leg.sport))];
  return `<article class="slip"><div class="slip-head"><h3>${e(title)}</h3>${info(rule)}<span class="risk ${level}" tabindex="0" data-tip="By the chance that every leg wins: lower at 25% or more, medium at 8-25%, high under 8%.">${e(label)}</span></div>
    <div class="hero"><span class="hero-value">${exact(slip.chance_all_win)}</span><span class="hero-label">chance all ${slip.legs} win · ${target && target >= 100 ? `about 1 in ${Math.round(1 / slip.chance_all_win).toLocaleString("en-US")}` : e(oneIn(slip.chance_all_win))}</span></div>
    <div class="hero-sub"><span class="px-slip"${target ? ` data-target="${target}"` : ""} data-ks="${e(JSON.stringify(slip.picks.map(legKey)))}" data-cs="${e(JSON.stringify(slip.picks.map((leg) => leg.chance)))}">Pays <b>${times(slip.combined_price)}</b> · returns ${slip.expected_return.toFixed(2)} per 1 staked on average</span> ${info("Each leg's chance times its price, multiplied over the slip. Below 1 means that over many weeks a slip like this loses money: the bookmakers' margin is paid on every leg.")}</div>
    ${sports.length > 1 ? `<div class="chips">${sports.map((sport) => `<span class="chip">${e(sportName(sport))} ${slip.picks.filter((leg) => leg.sport === sport).length}</span>`).join("")}</div>` : ""}
    ${concentration(slip)}
    <div class="small" data-pick-deadline="${Math.min(...slip.picks.map(l => Date.parse(l.kickoff)))}">At publication</div>
    ${target && target >= 100 ? `<p class="small">Estimated chance of losing: <b>${((1-slip.chance_all_win)*100).toFixed(4)}%</b>. <span data-book-check>Single-book coverage unknown.</span></p>` : ""}
    <details class="pick-detail"><summary>Why this slip?</summary><p>${e(rule)}</p>
      ${slip.picks.some(l => l.why?.length) ? "<p>Open each leg below for its pricing evidence and available team checks.</p>" : ""}</details>
    <ul class="legs">${slip.picks.map(slipLeg).join("")}</ul>
    ${history}
    ${whatIf(slip)}
    <div class="slip-actions"><button type="button" class="slip-load" data-keys="${e(JSON.stringify(slip.picks.map(legKey)))}" disabled>Add to slip</button>${followButton("picks", title, slip.picks.map(legKey))}</div></article>`;
}

/** How the 10x slip's chance falls as legs are added: the reason the long slip stops where it does. */
function sizeStrip(bySize: Record<string, number>) {
  const sizes = Object.entries(bySize).map(([n, chance]) => [Number(n), chance] as const).sort((a, b) => a[0] - b[0]);
  if (sizes.length < 2) return "";
  const top = Math.max(...sizes.map(([, chance]) => chance));
  return `<div class="sizes" role="img" aria-label="Chance of a 10× slip by number of legs">${sizes.map(([n, chance]) =>
    `<span class="size" tabindex="0" data-tip="${e(`${n} legs: ${exact(chance)} that all win`)}"><span class="size-bar" style="height:${Math.max((chance / top) * 100, 3).toFixed(0)}%"></span><span class="size-n">${n}</span></span>`).join("")}</div>
    <div class="muted small">Chance every leg wins, by number of legs. Each leg pays the bookmakers' margin, so past a point more legs only lower the chance.</div>`;
}

/** The best expected return at each size: why there is no 10× slip any more. */
function returnStrip(bySize: WeeklySlips["by_size"], minReturn: number) {
  const sizes = Object.entries(bySize).flatMap(([n, v]) => (typeof v === "object" ? [[Number(n), v] as const] : [])).sort((a, b) => a[0] - b[0]);
  if (!sizes.length) return "";
  return `<div class="muted small">Best return per 1 staked this week: ${sizes.map(([n, v]) => `${n === 1 ? "a single" : n === 2 ? "a double" : n === 3 ? "a treble" : `${n} legs`} <b>${v.expected_return.toFixed(3)}</b> (${exact(v.chance)} to win)`).join(" · ")}. Under ${minReturn.toFixed(2)} loses money over time by ScoreVane's own chances, because every leg pays the margin; each leg added makes it worse.</div>`;
}

/** The form letters: the home side's oldest to latest, the away side's latest to oldest, so both latest games sit by the "v"; the latest is underlined (see .wl in the style). */
export const FORM_TIP = "Last five league games this season, oldest first: the underlined letter on the right is the latest.";
export const AWAY_FORM_TIP = "Last five league games this season, newest first: the underlined letter on the left is the latest.";
function formText(form?: string | null, away = false) {
  if (!form) return `<span class="muted">–</span>`;
  const shown = away ? [...form].reverse() : [...form];
  const now = away ? 0 : shown.length - 1;
  return `<span class="wl f5" title="${e(away ? AWAY_FORM_TIP : FORM_TIP)}">${shown.map((r, i) => `<i class="r${r}${i === now ? " now" : ""}">${e(r)}</i>`).join("")}</span>`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/**
 * The last meetings, at most four, as small score boards: the side that hosted on the left,
 * the score between, the month and the stadium under it. The winner is green, the loser red.
 */
export function meetingsText(h2h: Meeting[] | undefined, home: string, away: string) {
  if (!h2h?.length) return "";
  const one = ([date, hosted, h, a, venue]: Meeting) => {
    const [first, f, second, g] = hosted ? [home, h, away, a] : [away, a, home, h];
    const mark = (x: number, y: number) => (x > y ? "won" : x < y ? "lost" : "");
    const box = (x: number, y: number) => (x > y ? "win" : x < y ? "lose" : "");
    return `<li><span class="h ${mark(f, g)}">${e(first)}</span><span class="board"><span class="${box(f, g)}">${e(f)}</span><span class="${box(g, f)}">${e(g)}</span></span><span class="w ${mark(g, f)}">${e(second)}</span><span class="when">${e(MONTHS[Number(date.slice(5, 7)) - 1] ?? "")} ${e(date.slice(0, 4))}${venue ? ` · ${e(venue)}` : ""}</span></li>`;
  };
  return `<div class="mt"><div class="mt-head">Last meetings</div><ul>${h2h.slice(0, 4).map(one).join("")}</ul></div>`;
}
/**
 * Each side's record since 2019, home or away as in this game, against sides about as strong as
 * today's opponent: "Galatasaray at home since 2019, against sides as strong as Rizespor: won 41, drew 4, lost 2".
 */
export function similarText(sim: Similar | undefined, home: string, away: string) {
  const one = (r: SimilarRecord | undefined, who: string, where: string, them: string) => r
    ? `<div class="met" title="${e(`Sides taking ${Math.round(Math.max(0, r.share - 0.1) * 100)}-${Math.round(Math.min(1, r.share + 0.1) * 100)}% of the points, as ${them} does now`)}">${e(who)} ${where} since 2019, against sides as strong as ${e(them)}: <b>won ${e(r.w)}</b>${r.d ? `, drew ${e(r.d)}` : ""}, lost ${e(r.l)}</div>` : "";
  const parts = [one(sim?.home, home, "at home", away), one(sim?.away, away, "away", home)].filter(Boolean);
  return parts.length ? `<div class="muted small meetings">${parts.join("")}</div>` : "";
}
/** The meetings and the records against similar sides, as shown under a game on every tab. */
export function historyText(x: { h2h?: Meeting[]; sim?: Similar } | undefined, home: string, away: string) {
  return meetingsText(x?.h2h, home, away) + similarText(x?.sim, home, away);
}
function quality(row: WeeklyRow, leg: WeeklyLeg, weekly: Weekly) {
  const history = weekly.markets[leg.sport + "/" + leg.market];
  const n = history?.n ?? 0;
  const form = !!(row.form?.home && row.form?.away);
  const injuries = Array.isArray(row.key_out?.home) && Array.isArray(row.key_out?.away);
  const checks = [
    [leg.price > 1, "Published odds"],
    [!!history?.usable && n >= 100, "Market history (" + n + " observations)"],
    [form, "Recent form for both teams"],
    [injuries, "Key absence data"],
  ] as const;
  return `<details class="pick-detail"><summary>Build coverage ${checks.filter(([ok]) => ok).length}/${checks.length}</summary>
    ${checks.map(([ok,text]) => `<div>${e(text)}: ${ok ? "available" : "missing or limited"}</div>`).join("")}
    <div>Starting lineups: unconfirmed at build</div>
    <div data-quote-built="${e(weekly.built)}">Quote age unknown · snapshot ${e(weekly.built)}</div>
    <div class="small" data-pick-alert="${e(row.id)}"></div></details>`;
}

function rowHtml(row: WeeklyRow, weekly: Weekly, minLeg: number, minPrice = 0, tab = "", v4: V4Data | null = null) {
  const [best, ...rest] = row.legs;
  if (!best) return "";
  const usable = (leg: WeeklyLeg) => leg.market_usable && leg.held_because.length === 0 && leg.chance >= minLeg && leg.price >= minPrice;
  const status = best.held_because.length ? `<span class="badge warning" tabindex="0" data-tip="${e(best.held_because.join("; "))}">! Held back</span>`
    : !best.market_usable ? `<span class="badge neutral" tabindex="0" data-tip="${e(best.market_note ?? "Not tested")}">• Untested market</span>`
    : best.chance < minLeg ? `<span class="badge neutral" tabindex="0" data-tip="Too unlikely for a slip: ScoreVane only uses legs at ${whole(minLeg)} or more">• Chance under ${whole(minLeg)}</span>`
    : best.price < minPrice ? `<span class="badge neutral" tabindex="0" data-tip="Pays too little to be worth a place on a slip">• Price under ${minPrice.toFixed(2)}</span>`
    : `<div class="pick-ready"><span class="badge good" tabindex="0" data-tip="Passed every check, so ScoreVane can put it on a slip">✓ Can go on a slip</span>
        <button type="button" class="fav-add" data-key="${e(legKey(best))}" aria-pressed="false" disabled>+ Add to slip</button></div>`;
  const keyOut = ([[row.home, row.key_out?.home], [row.away, row.key_out?.away]] as Array<[string, string[] | undefined]>).filter(([, n]) => n?.length).map(([t, n]) => `<b class="who">${e(t)}</b>: ${e(n!.join(", "))}`);
  const whyId = `why-${tab}-${row.id}`.replace(/[^\w-]/g, "");
  const pickCell = best.why?.length
    ? `<button type="button" class="why-btn pick" aria-expanded="false" aria-controls="${e(whyId)}">${e(best.pick)} <span class="why-arrow" aria-hidden="true">▾</span></button>`
    : `<span class="pick">${e(best.pick)}</span>`;
  // HTML: the team names stand out from their players.
  const notes = [keyOut.length ? `Out: ${keyOut.join(" · ")}` : "", row.can_go_to_extra_time ? "Can go to extra time; winner settles on 90 minutes" : ""].filter(Boolean);
  return `<tr${kick(row.kickoff)}><td class="time">${at(row.kickoff)}</td>
    <td class="match"><div class="team">${e(row.home)} <span class="muted">v</span> ${e(row.away)}</div><div class="muted small">${e(competition(row.competition))}${row.form ? ` · ${formText(row.form.home)} v ${formText(row.form.away, true)}` : ""}</div>${notes.length ? `<div class="muted small">${notes.join(" · ")}</div>` : ""}${historyText(row, row.home, row.away)}${quality(row,best,weekly)}</td>
    <td>${pickCell}${movement(best)}<div class="muted small">${e(MARKET_NAMES[best.market])}</div></td>
    <td>${status}${row.sport === "soccer" ? v4Summary(v4For(v4, row.id, row.kickoff)) : ""}${best.held_because.length ? `<div class="muted small">${e(best.held_because.join("; "))}</div>` : ""}</td>
    <td class="n"><b>${whole(best.chance)}</b></td><td class="n"><span class="px" data-k="${e(legKey(best))}">${best.price.toFixed(2)}</span></td>
    <td class="others">${rest.slice(0, 3).map((leg) => `<span class="chip${usable(leg) ? "" : " dim"}" tabindex="0" data-tip="${e(`${MARKET_NAMES[leg.market]}: ${leg.pick} at ${leg.price.toFixed(2)}${leg.held_because.length ? `. Held: ${leg.held_because.join("; ")}` : ""}${leg.market_usable ? "" : `. ${leg.market_note ?? "Untested market"}`}`)}">${e(leg.pick)} ${whole(leg.chance)}</span>`).join("")}</td></tr>${best.why?.length ? `<tr class="why-row" id="${e(whyId)}" hidden><td colspan="7"><div class="why-text">${whyText(best)}</div></td></tr>` : ""}`;
}

function marketsCard(weekly: Weekly, sports: string[] | null) {
  const rows = Object.entries(weekly.markets).filter(([key]) => !sports || sports.includes(key.split("/")[0]!));
  if (!rows.length) return "";
  return `<details class="card markets"><summary>Which markets may go on a slip, and why ${info("Every settled leg at 50% or more from both collected seasons, by sport and market. A market may go on a slip only with enough settled legs and no sign that its legs won less often than priced.")}</summary>
    <div class="scroll"><table><thead><tr><th>Sport</th><th>Market</th><th class="n">Settled legs</th><th class="n">Priced</th><th class="n">Won</th><th>Verdict</th></tr></thead><tbody>
    ${rows.map(([key, v]) => `<tr><td>${SPORT_NAMES[key.split("/")[0]!] ? e(sportName(key.split("/")[0]!)) : e(key)}</td><td>${e(v.name)}</td><td class="n">${e(v.n)}</td><td class="n">${v.priced === undefined ? "–" : exact(v.priced)}</td><td class="n">${v.won === undefined ? "–" : exact(v.won)}</td>
      <td>${v.usable ? `<span class="badge good">✓ Usable</span>` : `<span class="badge neutral" tabindex="0" data-tip="${e(v.why ?? "")}">• Not used</span>`}</td></tr>`).join("")}
    </tbody></table></div></details>`;
}

const SPORTS_OF: Record<string, string[] | null> = { mix: null, soccer: ["soccer"], basketball: ["basketball"], hockey: ["hockey"], football: ["football"], baseball: ["baseball"] };

/**
 * The surest winners of the week across every league: the owner's slip of near-certain favourites,
 * built in the morning as soon as prices exist. Their chances multiply, so the card says what the
 * slip's chance is at each size, and the record (research/review.py) scores them as "surest n".
 */
/** One line on what the history lines are worth, from research/reliability.py. */
export function testedNote(t: Tested | null | undefined) {
  if (!t) return "";
  return `<p class="muted small">The last meetings and the records against similar sides were tested on ${e(t.meetings.toLocaleString("en-US"))} past games with prices (${e(t.built)}): favourites won about as often as their price said whatever those lines showed${t.flagged.length ? `, but for one group that looks like luck (${e(t.flagged.join("; "))})` : ""}. Read them as background, not as a reason to pick.</p>`;
}
function sureCard(sure: WeeklySure | undefined, rule: string, label: string, stats: HistoryFor, tested?: Tested | null) {
  if (!sure) return "";
  const sizes = Object.entries(sure.slips).sort((a, b) => Number(a[0]) - Number(b[0]));
  const head = `<h2 class="games-head">Surest winners ${info(`Every winner (never the draw) ScoreVane gives ${whole(sure.min_chance)} or more in this window, the likelier side of each game, surest first. ${rule} Each one still loses sometimes: a 85% pick loses about 1 time in 7, and a slip needs every leg to win.`)}</h2>`;
  if (!sure.legs.length) return `${head}<p class="empty">No winner at ${whole(sure.min_chance)} or more has a price yet. No slip was built.</p>`;
  const list = `<div class="scroll"><table class="matches"><thead><tr><th>Day</th><th>Pick</th><th>Match</th><th class="n">Chance</th><th class="n">Price</th></tr></thead><tbody>
    ${sure.legs.map((leg) => `<tr><td class="nowrap">${e(shortDate(day(leg.kickoff)))} ${e(clock(leg.kickoff))}</td><td><span class="pick">${e(leg.pick)}</span></td>
      <td><span class="muted small">${e(leg.home)} v ${e(leg.away)} · ${e(competition(leg.competition))}</span>${historyText(leg, leg.home, leg.away)}${leg.league ? `<div class="muted small">${e(competition(leg.competition))}'s 70%+ favourites: won ${whole(leg.league.won)} of ${e(leg.league.n)}, priced ${whole(leg.league.priced)}</div>` : ""}</td><td class="n"><b>${whole(leg.chance)}</b></td><td class="n"><span class="px" data-k="${e(legKey(leg))}">${leg.price.toFixed(2)}</span></td></tr>`).join("")}</tbody></table></div>`;
  const cards = sizes.map(([n, slip]) => slipCard(`${label} Surest ${n}`, `The ${n} likeliest winners in this window, from different games. ${rule}`, slip, "", undefined, stats("surest "+n))).join("");
  const out = sure.left_out?.length ? `<p class="muted small">Left out: ${e(sure.left_out.map(competition).join(", "))}, whose 70%+ favourites won significantly less often than priced in the last two seasons.</p>` : "";
  return `${head}${out}${cards ? `<div class="slips">${cards}</div>` : ""}${testedNote(tested)}<details class="card"><summary><b>All ${sure.legs.length} surest winners</b></summary>${list}</details>`;
}

/**
 * The 10x and long slips, kept as an option beside the recommendation. They are shown with what they
 * return per 1 staked, which is under 1: a long shot that pays the margin on every leg.
 */
function tenOption(tab: Recommendations, weekly: Weekly, rule: string, label: string, stats: HistoryFor) {
  const { rules } = weekly;
  const target = weekly.target ?? 10;
  const { ten = null, long = null } = tab.slips;
  if (!ten) return "";
  const sizes = tab.slips.ten_sizes ?? Object.fromEntries(Object.entries(tab.slips.by_size).filter(([, v]) => typeof v === "number")) as Record<string, number>;
  const longShare = rules.long_share ?? 0.8;
  const tenCard = slipCard(`${label} ${times(target)} slip`, `The slip of up to ${rules.max_legs} legs that pays at least ${times(target)} with the highest chance that every leg wins. ${rule}`, ten,
    `No set of legs that passed every check pays ${times(target)} yet. More games get prices closer to kickoff.`, undefined, stats("ten"));
  const longCard = slipCard(`${label} Long slip`, `As many legs as possible, up to ${rules.max_legs}, still paying at least ${times(target)} and keeping at least ${whole(longShare)} of the ${times(target)} slip's chance. ${rule}`, long,
    ten ? `Adding legs to the ${times(target)} slip would cost more than ${whole(1 - longShare)} of its chance, so there is no longer slip worth having.` : "Needs a 10× slip first.", undefined, stats("long"));
  const ret = ten ? ` Returns ${ten.expected_return.toFixed(2)} per 1 staked.` : "";
  return `<details class="card ten-option"${tab.slips.best ? "" : " open"}><summary><b>${times(target)} slips: the long shot</b> <span class="muted small">An option, not ScoreVane's advice.${e(ret)}</span></summary>
    <p class="muted small">${rules.long_min ? `Minimum model confidence per leg: ${whole(rules.long_min)}. ` : ""}Every leg must win. The quoted payout is not the expected return.</p>
    <div class="slips">${tenCard}${long ? longCard : ""}</div>${ten ? sizeStrip(sizes) : ""}</details>`;
}

const usd = (amount: number) => "$" + Math.floor(amount).toLocaleString("en-US");

function millionaireCards(slips: WeeklySlips, rule: string, stats: HistoryFor) {
  const cards = Object.entries(slips.millionaire ?? {}).map(([amount, pick]) => {
    const stake = Number(amount);
    const target = 1_000_000 / stake;
    const title = `Millionaire Picks · ${usd(stake)} → $1,000,000 target`;
    return `<div class="millionaire"><p><b>${usd(stake * pick.combined_price)}</b> hypothetical gross payout at publication, including the stake.</p>
      ${slipCard(title, `At least ${times(target)}. Each leg had positive estimated value at publication. No team repeats. ${rule}`, pick, "", target, stats("Millionaire Picks "+usd(stake)))}</div>`;
  });
  if (!cards.length) return "";
  return `<details class="card pick-detail"><summary>Millionaire Picks · ${cards.length} hypothetical ${cards.length === 1 ? "scenario" : "scenarios"}</summary>
    <p>Very unlikely outcomes, not suggested stakes. Estimates assume independent games and can be wrong. The full stake can be lost. Prices change; stake limits, maximum payouts and acceptance are not verified.</p>
    <div class="slips">${cards.join("")}</div></details>`;
}

function recommendations(tab: Recommendations, weekly: Weekly, ruleFor: (minimum: number) => string, label: "Daily" | "Weekly", key: string, review: Review | null) {
  const minimum = weekly.rules.sure_min ?? weekly.rules.min_leg;
  const rule = ruleFor(minimum);
  const stats = historyFor(review,key,label);
  const daily = label === "Daily";
  const dates = shortDate(weekly.window[0]) + (daily ? " ET" : " to " + shortDate(weekly.window[1]));
  const targets = tab.slips.targets;
  const payouts = ([1.5, 2, 3] as const).map(n => {
    const pick = targets?.[n];
    return pick ? slipCard(`${label} ${n}× payout`, `Prioritizes the highest estimated chance of winning among combinations found at ${n}×${n === 3 ? " or more" : n === 2 ? " to under 3×" : " to under 2×"} at publication. ${rule}`, pick, "", n, stats(n+"× target")) : "";
  }).join("");
  const minReturn = tab.slips.min_return ?? weekly.rules.min_return ?? 1;
  const offered = tab.slips.best ?? [];
  const sizeName = (n: number) => (n === 1 ? "Best single" : n === 2 ? "Best double" : n === 3 ? "Best treble" : `Best ${n}-leg slip`);
  const cards = offered.length
    ? offered.map((slip) => slipCard(label + " " + sizeName(slip.legs), `The ${slip.legs === 1 ? "leg" : `${slip.legs} legs, from different games,`} with the highest chance × price, and it returns at least ${minReturn.toFixed(2)} per 1 staked. ${rule}`, slip, "", undefined, stats(["","single","double","treble"][slip.legs] ?? slip.legs+" legs"))).join("")
    : "";
  const heading = `<h2 class="games-head">${label} · ${e(dates)}</h2>`;
  const combined = tab.slips.combined;
  const title = label + " 70%+ Combined Confidence";
  const record = review?.slips.find(s => s.tab === key && s.kind === title);
  const history = record?.settled
    ? `Track record: ${record.won} of ${record.settled} won (${whole(record.won / record.settled)}).`
    : "No settled slips yet.";
  const specials = daily ? "" : millionaireCards(tab.slips, ruleFor(weekly.rules.long_min ?? minimum), stats);
  if (!specials && !combined && !cards && !payouts && !tab.slips.ten && !tab.sure?.legs.length && targets) {
    return heading + skipped(tab, minimum) + `<p class="muted">No qualifying slips for this ${daily ? "day" : "week"}. No picks were added to fill the gaps.</p>`;
  }
  return `${heading}
    ${combined ? `<div class="slips">${slipCard(title, "Highest payout at publication with at least a 70% estimated chance of all legs winning. " + rule, combined, "", undefined, stats("70%+ Combined Confidence"))}</div>
      <p class="muted small">The model multiplies the chances of two or more different games, assuming independent results. ${history}</p>` : ""}
    ${sureCard(tab.sure, rule, label, stats, daily ? null : weekly.tested)}
    ${cards ? `<h3>Best expected returns</h3><div class="slips">${cards}</div>` : `<p class="muted small">No slip worth placing at these prices under the ${minReturn.toFixed(2)} expected-return rule. Compare individual prices on the Value tab.</p>`}
    ${returnStrip(tab.slips.by_size, minReturn)}
    ${payouts ? `<h3>Payout targets</h3><p class="muted small">${weekly.rules.min_target_chance ? `Each leg needs at least ${whole(weekly.rules.sure_min ?? 0.7)} model confidence and the full slip at least ${whole(weekly.rules.min_target_chance)}. ` : ""}Total payout includes your stake if every pick wins. Targets use the original prices; check the current payout below.</p><div class="slips">${payouts}</div>` : ""}
    ${tenOption(tab, weekly, ruleFor(weekly.rules.long_min ?? minimum), label, stats)}
    ${specials}
    ${skipped(tab, minimum)}`;
}

function tabBody(key: string, tab: WeeklyTab, weekly: Weekly, v4: V4Data | null, review: Review | null) {
  const { rules } = weekly;
  const cap = key === "mix" ? rules.cap_mix : rules.cap_sport;
  const rule = (minimum: number) => `Every leg: its market passed the history test, it passed the side's checks, and its chance is at least ${whole(minimum)}${rules.min_price ? ` and it pays at least ${rules.min_price.toFixed(2)}` : ""}. One leg per game, at most ${cap} per competition.`;
  const days = new Map<string, WeeklyRow[]>();
  const minPrice = rules.min_price ?? 0;
  const onList = (leg: WeeklyLeg) => leg.market_usable && leg.held_because.length === 0 && leg.chance >= rules.min_leg && leg.price >= minPrice;
  // All sports lists only games with a leg on the list; each sport's own tab lists every game.
  const rows = key === "mix" ? tab.rows.filter((row) => row.legs.some(onList)) : tab.rows;
  for (const row of rows) days.set(day(row.kickoff), [...(days.get(day(row.kickoff)) ?? []), row]);
  const table = days.size === 0 ? `<p class="empty">No priced game with a leg at 55% or more in this window.</p>` : [...days].map(([date, rows]) => `<div class="day" data-day="${e(date)}"><h3>${e(dayName(date))}</h3><div class="scroll"><table class="matches weekly"><thead><tr><th data-time>UTC</th><th>Match</th><th>Best pick</th><th>Status</th><th class="n">Chance</th><th class="n">Price</th><th>Other markets</th></tr></thead><tbody>
    ${rows.map((row) => rowHtml(row, weekly, rules.min_leg, minPrice, key, v4)).join("")}</tbody></table></div></div>`).join("");
  return `<p class="intro">${e(shortDate(weekly.window[0]))} to ${e(shortDate(weekly.window[1]))} · ${e(tab.games)} games priced${tab.unpriced ? `, ${e(tab.unpriced)} not yet` : ""} · ${e(tab.candidates)} legs passed the initial checks ${info("Chances start from the bookmakers' prices without their margin, then move toward how often legs of that sport, market and size won in the last two seasons. Picks are held back when the side they back is cold, on a losing run, meets a side on a winning run, or misses a key player. Nothing here is a promise or advice.")}</p>
    <p class="muted small" data-quote-built="${e(weekly.built)}">Snapshot ${e(weekly.built)} · individual quote age unknown.</p>
    <p class="muted small">Check my slip refreshes status and available absences. Starter changes compare complete lineups across checks on this page, not automatic alerts.</p>
    ${compareWindows(tab, weekly.target ?? 10)}
    ${overlap(tab, weekly.target ?? 10)}
    ${modelShifts(tab)}
    ${tab.daily ? recommendations(tab.daily, weekly, rule, "Daily", key, review) : ""}
    ${recommendations(tab, weekly, rule, "Weekly", key, review)}
    <h2 class="games-head">${key === "mix" ? "Games with a leg on the list" : "Games"}</h2>${table}${marketsCard(weekly, SPORTS_OF[key] ?? null)}`;
}

/** The Picks tab: one button per sport that has games this week, All sports first. */
export function renderWeekly(weekly: Weekly | null, review: Review | null = null, v4: V4Data | null = null) {
  if (!weekly) return `<p class="empty">No weekly picks yet. research/weekly.py writes them; the daily run builds them before saving this page.</p>`;
  const keys = ["mix", "soccer", "basketball", "hockey", "football", "baseball"].filter((key) => weekly.tabs[key]);
  const buttons = [...keys.map((key) => [key, weekly.tabs[key]!.title] as const), ["record", "Track record"] as const];
  return `<div class="sport-tabs" role="group" aria-label="Sport">${buttons.map(([key, title], index) => `<button type="button" class="sport-tab${key === "record" ? " record" : ""}" data-sport="${key}" aria-pressed="${index === 0}">${sportTag(key, title)}</button>`).join("")}</div>
    <div class="muted small built">Built ${at(weekly.built, "full")}</div>
    ${keys.map((key, index) => `<section class="sport-panel" data-sport="${key}"${index === 0 ? "" : " hidden"}>${tabBody(key, weekly.tabs[key]!, weekly, v4, review)}</section>`).join("")}
    <section class="sport-panel" data-sport="record" hidden>${renderReview(review)}</section>`;
}

/** What research/review.py wrote: archived picks settled against results. */
export const REVIEW_PATH = "research/out/review.json";
type Tally = { below_forecast?: boolean; settled: number; won: number; expected: number; profit: number };
type ReviewLeg = { pick: string; sport: string; kickoff: string; price: number; chance: number; result: "won" | "lost" | "void" | "pending"; day?: string; home?: string; away?: string; market?: string };
export type Review = {
  forecast_scores?: { n: number; model: number; market: number } | null;
  performance?: Record<string, PerformanceWindow>;
  recommendation_history?: Record<string, Record<string, Record<string, Tally & {longest:number; qualified:number; skipped:number}>>>;
  built: string; days: string[];
  legs: { all: Tally; by_sport: Record<string, Tally>; by_market: Record<string, Tally>; by_band: Record<string, Tally>; pending: number };
  slips: Array<Tally & { tab: string; kind: string }>;
  /** Each distinct slip once: the same legs on two pages (a mix of one sport) are one slip. Older reviews lack it. */
  distinct_slips?: Tally;
  recent_slips: Array<{ day: string; tab: string; tabs?: string[]; kind: string; legs: number; price: number; chance: number; result: string; picks: ReviewLeg[] }>;
  recent_legs: ReviewLeg[];
  /** Do the picks win more often than their price says (research/review.py _against)? Older reviews lack it. */
  against?: { all: Against; by_sport: Record<string, Against>; by_market: Record<string, Against>; by_band: Record<string, Against>; enough: number };
  /** research/losses.py beside it: why each pick lost, and the rules it proposes. */
  losses?: Losses | null;
};
type Against = { settled: number; won?: number; engine?: number; price?: number; luck?: number; gap?: number; profit?: number; market?: number | null; verdict?: "too early" | "beating the price" | "behind the price" | "level with the price" };
type LossVerdict = "market knew more" | "close call" | "beaten clearly";
type LossGroup = { settled: number; lost?: number; expected?: number; luck?: number; over?: number; verdict?: string };
export type Losses = {
  closing?: { matched: number; finished: number; moved: number; better: number; mean: number | null;
    recent: Array<{ pick: string; home: string; away: string; kickoff: string; published: number; closing: number; clv: number }> };
  built: string; enough: number; all: LossGroup; verdicts: Partial<Record<LossVerdict, number>>;
  lost: Array<{ pick: string; home: string; away: string; sport: string; competition: string; kickoff: string; market: string; price: number; chance: number; verdict: LossVerdict; why: string }>;
  proposals: Array<{ id: string; kind: string; value: string; state: string; evidence: string; on: string | null }>;
};

export function loadReview(path = REVIEW_PATH): Review | null {
  if (!existsSync(path)) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as Review;
    if (!data || typeof data !== "object" || !data.legs) return null;
    const losses = path.replace(/review\.json$/, "losses.json");
    if (losses !== path && existsSync(losses)) {
      try { data.losses = JSON.parse(readFileSync(losses, "utf8")) as Losses; } catch { data.losses = null; }
    }
    return data;
  } catch {
    return null;
  }
}

const RESULT_MARK: Record<string, string> = { won: "✓", lost: "✕", void: "↺", pending: "•" };
const RESULT_TONE: Record<string, string> = { won: "good", lost: "critical", void: "neutral", pending: "neutral" };
const signedUnits = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)}`;

/** One table row: how many settled, how many won against how many the engine expected, and the profit at 1 per pick. */
function tallyRow(label: string | Markup, tally: Tally) {
  const rate = tally.settled ? tally.won / tally.settled : 0;
  const expected = tally.settled ? tally.expected / tally.settled : 0;
  const tone = !tally.settled ? "" : rate >= expected ? "good" : rate >= expected - 0.05 ? "" : "critical";
  return `<tr><td>${e(label)}</td><td class="n">${e(tally.settled)}</td><td class="n"><b>${e(tally.won)}</b> <span class="muted">(${tally.settled ? whole(rate) : "–"})</span></td>
    <td class="n">${tally.expected.toFixed(1)} <span class="muted">(${tally.settled ? whole(expected) : "–"})</span></td>
    <td class="n ${tone}-text">${tally.settled ? `${rate >= expected ? "+" : "−"}${Math.abs(Math.round((rate - expected) * 100))} pts` : "–"}</td><td class="n">${signedUnits(tally.profit)}</td></tr>`;
}

function tallyTable(title: string, rows: Array<[string | Markup, Tally]>, tip: string) {
  if (!rows.length) return "";
  return `<h3>${e(title)} ${info(tip)}</h3><div class="scroll"><table><thead><tr><th></th><th class="n">Settled</th><th class="n">Won</th><th class="n">Expected</th><th class="n">Against expected</th><th class="n">Profit at 1 each</th></tr></thead><tbody>
    ${rows.map(([label, tally]) => tallyRow(label, tally)).join("")}</tbody></table></div>`;
}

const VERDICT: Record<NonNullable<Against["verdict"]>, [string, string]> = {
  "too early": ["neutral", "Too early"], "beating the price": ["good", "✓ Beating the price"],
  "behind the price": ["critical", "✕ Behind the price"], "level with the price": ["neutral", "= Level with the price"],
};

/**
 * The edge check: picks won against the wins their prices needed to break even (1 / price each).
 * Ahead by more than luck explains is an edge over the bookmaker; level means the price was right.
 */
function againstPrice(a: NonNullable<Review["against"]>) {
  const row = (label: string | Markup, t: Against) => {
    if (!t.settled) return "";
    const [tone, text] = VERDICT[t.verdict ?? "too early"];
    const gap = t.gap ?? 0;
    return `<tr><td>${e(label)}</td><td class="n">${e(t.settled)}</td><td class="n"><b>${e(t.won)}</b></td><td class="n">${(t.price ?? 0).toFixed(1)}</td>
      <td class="n ${gap > 0 ? "good-text" : gap < 0 ? "warning-text" : ""}">${gap > 0 ? "+" : gap < 0 ? "−" : ""}${Math.abs(gap).toFixed(1)} <span class="muted small">± ${(t.luck ?? 0).toFixed(1)}</span></td>
      <td class="n">${signedUnits(t.profit ?? 0)}</td><td><span class="badge ${tone}">${e(text)}</span></td></tr>`;
  };
  const group = (title: string, entries: Array<[string | Markup, Against]>) => entries.some(([, t]) => t.settled) ? `<tr class="group"><th colspan="7">${e(title)}</th></tr>${entries.map(([k, t]) => row(k, t)).join("")}` : "";
  const all = a.all;
  const say = !all.settled ? "" : all.verdict === "too early"
    ? `${all.settled} picks have settled; about ${a.enough} are needed before a lead or lag on the price means anything, and a few hundred before trusting it.`
    : all.verdict === "beating the price" ? "The picks are winning more often than their prices said, by more than luck explains. That is the first sign of an edge; keep watching it hold."
    : all.verdict === "behind the price" ? "The picks are winning less often than their prices needed, by more than luck explains: on these prices, they lose money."
    : "The picks win about as often as their prices said: the bookmakers priced them right, so there is no edge here yet.";
  return `<h3>Against the price ${info("The real test of the analysis. Each pick's price says how often it must win to break even (1 ÷ price, which includes the bookmaker's margin). Ahead means the picks won more than that; ± is two standard errors, the range luck alone covers. A group is beating the price only when it is ahead by more than that.")}</h3>
    <p class="small">${e(say)}</p>
    <div class="scroll"><table class="against"><thead><tr><th></th><th class="n">Settled</th><th class="n">Won</th><th class="n">Price needed</th><th class="n">Ahead of the price</th><th class="n">Profit at 1 each</th><th>Verdict</th></tr></thead><tbody>
    ${row("All picks", all)}
    ${group("By sport", Object.entries(a.by_sport).map(([k, t]) => [sportName(k), t]))}
    ${group("By market", Object.entries(a.by_market).map(([k, t]) => [MARKET_NAMES[k as WeeklyLeg["market"]] ?? k, t]))}
    ${group("By ScoreVane's chance", Object.entries(a.by_band))}</tbody></table></div>`;
}

const LOSS_TONE: Record<LossVerdict, [string, string]> = { "close call": ["neutral", "Close call"], "beaten clearly": ["warning", "Beaten clearly"], "market knew more": ["critical", "Market knew more"] };

/** A rule's words from its id and kind, with competition codes as names. */
function ruleWords(p: Losses["proposals"][number]) {
  if (p.kind === "competition") return `Hold every pick in ${competition(p.value)}`;
  if (p.kind === "band") return `Hold picks ScoreVane gives ${p.value}`;
  if (p.kind === "sport") return new Markup(`Hold every ${e(sportName(p.value))} pick`);
  const [sport, market] = p.value.split(" ");
  return new Markup(`Hold ${e(sportName(sport!))} ${e((MARKET_NAMES[market as WeeklyLeg["market"]] ?? market ?? "").toLowerCase())} picks`);
}

/**
 * Why picks lost (research/losses.py): luck or the engine's mistake, overall and pick by pick, and
 * the rules it proposes. A rule acts only once the owner approves it; until then it is evidence.
 */
function lossReview(l: Losses) {
  const a = l.all;
  if (!a.settled) return "";
  const v = l.verdicts;
  const total = (v["close call"] ?? 0) + (v["beaten clearly"] ?? 0) + (v["market knew more"] ?? 0);
  const overall = a.verdict === "too early" ? `${a.lost} of ${a.settled} settled picks lost, where their chances said ${a.expected?.toFixed(1)}. That is within luck so far (±${a.luck?.toFixed(1)}); about ${l.enough} settled picks in a group are needed before a lag means a mistake.`
    : a.verdict === "losing more than its chances" ? `${a.lost} of ${a.settled} lost where ${a.expected?.toFixed(1)} were expected: more than luck explains (±${a.luck?.toFixed(1)}). ScoreVane's chances are too high somewhere; the rules below say where.`
    : `${a.lost} of ${a.settled} lost where ${a.expected?.toFixed(1)} were expected, within what luck covers (±${a.luck?.toFixed(1)}): the losses are the ones the chances allowed for, not ScoreVane's mistakes.`;
  const tiles = total ? `<div class="stats">
    <div class="stat"><div class="stat-value">${v["close call"] ?? 0}</div><div class="stat-label" tabindex="0" data-tip="Lost narrowly while the market still agreed with us at kickoff: the losses a chance allows for.">close calls (luck)</div></div>
    <div class="stat"><div class="stat-value">${v["beaten clearly"] ?? 0}</div><div class="stat-label" tabindex="0" data-tip="Lost by more, while the market agreed. One is noise; many in one sport, market or league is a pattern, which the rules below look for.">beaten clearly</div></div>
    <div class="stat"><div class="stat-value">${v["market knew more"] ?? 0}</div><div class="stat-label" tabindex="0" data-tip="The closing price fell at least 7 points below our chance before kickoff: news we did not have. These are ScoreVane's misses.">market knew more (our miss)</div></div></div>` : "";
  const rules = l.proposals.length ? `<ul class="rules">${l.proposals.map((p) => {
    const [tone, label] = p.state === "approved" ? ["good", `✓ Approved ${p.on ?? ""}`] : p.state === "rejected" ? ["neutral", `Rejected ${p.on ?? ""}`] : p.state === "awaiting your approval" ? ["warning", "! Awaiting your approval"] : ["neutral", "Watching"];
    return `<li><div><b>${e(ruleWords(p))}</b> <span class="badge ${tone}">${e(label.trim())}</span><div class="muted small">${e(p.evidence)}</div>${p.state === "awaiting your approval" ? `<div class="small">To apply it, tell Claude: <code>approve ${e(p.id)}</code> (or reject it).</div>` : ""}</div></li>`;
  }).join("")}</ul>` : `<p class="muted small">No sport, market, league or chance group is losing more than its chances say, so there is nothing to change yet.</p>`;
  const rows = l.lost.slice(0, 30).map((x) => {
    const [tone, label] = LOSS_TONE[x.verdict];
    return `<tr><td class="nowrap">${e(shortDate(x.kickoff.slice(0, 10)))}</td><td><span class="pick">${e(x.pick)}</span><div class="muted small">${e(x.home)} v ${e(x.away)} · ${e(competition(x.competition))}</div></td>
      <td class="n">${whole(x.chance)}</td><td><span class="badge ${tone}">${e(label)}</span><div class="muted small">${e(x.why)}</div></td></tr>`;
  }).join("");
  return `<h3>Why picks lost ${info("Each lost pick is checked against DraftKings' closing price and the score. Close call: the market agreed and it lost narrowly, which is luck. Beaten clearly: lost by more while the market agreed. Market knew more: the price moved against it before kickoff, news ScoreVane missed.")}</h3>
    <p class="small">${e(overall)}</p>${tiles}
    <h3>What ScoreVane is learning ${info("A sport, market, league or chance group that loses more often than its chances say, by more than luck covers over at least 100 settled picks, becomes a proposed rule. Nothing changes until you approve it; then the daily build holds the picks it covers. Every chance is also recalibrated monthly from all settled results.")}</h3>
    ${rules}
    ${rows ? `<details class="card"><summary><b>Every recent loss, with its reason</b></summary><div class="scroll"><table><thead><tr><th>Day</th><th>Pick</th><th class="n">Chance</th><th>Why it lost</th></tr></thead><tbody>${rows}</tbody></table></div></details>` : ""}`;
}

/** A slip's kind in the record: the 10× and long slips before 6 Dec 2026, then by size. */
const KIND_NAMES: Record<string, string> = { ten: "10× slip", long: "long slip", single: "single", double: "double", treble: "treble" };
function kindName(kind: string): string {
  const prefix = kind.match(/^(Daily|Weekly) /)?.[0] ?? "";
  const name = kind.slice(prefix.length);
  return prefix + (KIND_NAMES[name] ?? (name.startsWith("surest ") ? name + " winners" : name));
}
const TAB_NAMES: Record<string, string> = { mix: "All sports", soccer: "Football", basketball: "Basketball", hockey: "Hockey", football: "American football", baseball: "Baseball" };
const tabName = (tab: string) => sportTag(tab, TAB_NAMES[tab] ?? tab);

/** Slips won against expected, each distinct slip once; an older review without the count adds up the pages. */
function slipStat(review: Review) {
  if (!review.slips.length) return "";
  const t = review.distinct_slips ?? review.slips.reduce((a, s) => ({ settled: a.settled + s.settled, won: a.won + s.won, expected: a.expected + s.expected, profit: a.profit + s.profit }), { settled: 0, won: 0, expected: 0, profit: 0 });
  const tip = `The 10× slips shown until 6 Dec 2026 were priced to win about 1 time in 12, so a run of losses was the normal result: with ${t.settled} settled, ${t.expected.toFixed(1)} wins were expected. Judge ScoreVane on its picks above, which settle far faster. The same slip shown on two pages counts once.`;
  return `<div class="stat"><div class="stat-value">${t.won} / ${t.settled}</div><div class="stat-label" tabindex="0" data-tip="${e(tip)}">slips won (expected ${t.expected.toFixed(1)})</div></div>`;
}

type PerformanceWindow = { all: Tally; by_size?: Record<string,Tally>; multi_losses?: number; one_miss?: number } & Record<"confidence" | "category" | "sport" | "competition", Record<string, Tally>>;

function evidencePanel(review: Review) {
  const scores = review.forecast_scores;
  const close = review.losses?.closing;
  if (!scores && !close) return "";
  return `<details class="card pick-detail"><summary>Model vs. market &amp; closing prices</summary>
    ${scores ? `<p>First predictions vs. margin-free market probabilities on the same ${scores.n} settled picks. Brier score (lower is better): model <b>${scores.model.toFixed(4)}</b> · market <b>${scores.market.toFixed(4)}</b>. ${scores.n < 100 ? "Small sample." : ""}</p>` : "<p>No matched forecasts yet.</p>"}
    ${close ? `<p>${close.matched} of ${close.finished} finished picks have matching closing prices. ${close.moved} changed lines and were excluded. ${close.mean == null ? "" : `The published price was higher on ${close.better} of ${close.matched}. Average closing value: ${(100 * close.mean).toFixed(2)}% (published price × margin-free closing probability − 1).`}</p>
      <p class="muted small">Closing quotes come from final game summaries, not a time-stamped last trade. Missing prices are not estimated.</p>
      ${close.recent.length ? `<div class="scroll"><table><thead><tr><th>Pick</th><th>Published</th><th>Close</th><th>Closing value</th></tr></thead><tbody>${close.recent.map(r => `<tr><td>${e(r.pick)}<br><small>${e(r.home)} v ${e(r.away)} · ${shortDate(day(r.kickoff))}</small></td><td>${r.published.toFixed(2)}</td><td>${r.closing.toFixed(2)}</td><td>${(100*r.clv).toFixed(1)}%</td></tr>`).join("")}</tbody></table></div>` : ""}` : "<p>Closing prices unavailable for this refresh.</p>"}
  </details>`;
}

function performancePanel(windows: Review["performance"]) {
  if (!windows) return "";
  const section = (title: string, groups: Record<string, Tally>, format: (name: string) => string | Markup = name => name) => {
    const rows = Object.entries(groups).map(([name,t]) => `<tr><td>${e(format(name))}${t.settled < 100 ? "<br><small>Small sample</small>" : t.below_forecast ? '<br><strong class="critical-text">Below forecast</strong>' : ""}</td><td>${t.settled}</td><td>${t.won}</td><td>${t.settled-t.won}</td><td>${whole(t.won/t.settled)}</td><td>${whole(t.expected/t.settled)}</td><td>${signedUnits(t.profit)}</td></tr>`);
    return rows.length ? `<h4>${title}</h4><div class="scroll"><table><thead><tr><th>Group</th><th>Settled</th><th>Won</th><th>Lost</th><th>Actual</th><th>Model</th><th>Net units</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>` : "";
  };
  return `<h2>Model performance</h2>
    <p class="muted small">By publication date. Actual is the win rate; model is the average predicted probability. Only fully settled slips without void legs. Identical slips count once per day, but appear in each applicable category. Mixed means more than one sport or competition. Fewer than 100 results is a small sample. Below forecast means at least 100 results and a shortfall of at least 5 percentage points in both chronological halves. This is a warning, not a significance test.</p>
    ${Object.entries(windows).map(([name,w]) => `<details class="card pick-detail"${name === "7 days" ? " open" : ""}><summary>${e(name)} · ${w.all.settled} settled · ${w.all.won} won · ${w.all.settled-w.all.won} lost</summary>
      ${w.all.settled ? `<p>Model expected ${w.all.expected.toFixed(1)} wins · ${signedUnits(w.all.profit)} units at 1 per slip</p>` : "<p>No fully settled slips yet.</p>"}
      ${section("Combined confidence vs. results",w.confidence)}
      ${w.multi_losses ? `<p>${w.one_miss} of ${w.multi_losses} losing multi-leg slips missed by exactly one leg.</p>` : ""}
      ${section("Performance by leg count",w.by_size ?? {},n => n + (n === "1" ? " leg" : " legs"))}
      ${section("Slip category",w.category,kindName)}
      ${section("Sport",w.sport,k => k === "Mixed" ? k : sportName(k))}
      ${section("Competition",w.competition,competition)}</details>`).join("")}`;
}

export function renderReview(review: Review | null) {
  if (!review || review.days.length === 0) return `<p class="empty">No picks archived yet. The daily picks run saves each morning's picks before kickoff and settles them once their games finish.</p>`;
  const all = review.legs.all;
  const intro = `<p class="intro">Picks archived on ${e(review.days.length)} day${review.days.length === 1 ? "" : "s"} since ${e(shortDate(review.days[0]!))}, each kept from the first day it was picked, at that day's price. ${e(review.legs.pending)} still to play. ${info("Every leg that passed every check is archived each morning before kickoff and never changed. A leg picked on several days counts once. Expected is the sum of ScoreVane's chances: if the chances are right, Won should land close to it. Profit is what 1 on each pick alone would have made at the archived price.")}</p>`;
  if (!all.settled) return `${intro}${performancePanel(review.performance)}<p class="empty">Nothing has finished yet. Results appear the morning after the games.</p>`;
  const stats = `<div class="stats">
    <div class="stat"><div class="stat-value">${e(all.won)} / ${e(all.settled)}</div><div class="stat-label">picks won (${whole(all.won / all.settled)})</div></div>
    <div class="stat"><div class="stat-value">${all.expected.toFixed(1)}</div><div class="stat-label">ScoreVane expected (${whole(all.expected / all.settled)})</div></div>
    <div class="stat"><div class="stat-value">${signedUnits(all.profit)}</div><div class="stat-label">profit at 1 per pick</div></div>
    ${slipStat(review)}</div>`;
  const slipRows = review.slips.map((s) => [new Markup(`${tabName(s.tab)}, ${e(kindName(s.kind))}`), s] as [Markup, Tally]);
  const recent = review.recent_slips.length ? `<h3>Recent slips</h3><ul class="legs record-slips">${[...review.recent_slips].reverse().map((s) => `<li><details class="why-leg"><summary><div class="leg-row"><div><span class="badge ${RESULT_TONE[s.result]}">${RESULT_MARK[s.result]} ${e(s.result === "won" ? "Won" : "Lost")}</span>
      <b>${(s.tabs ?? [s.tab]).map(tabName).join(" and ")}, ${e(kindName(s.kind))}</b>${(s.tabs?.length ?? 1) > 1 ? ` <span class="muted small">(the same slip on ${s.tabs!.length} pages, counted once)</span>` : ""}<div class="muted small">Picked ${e(shortDate(s.day))} · ${e(s.legs)} legs · ${exact(s.chance)} chance</div></div>
      <div class="leg-chance">${times(s.price)}</div></div><span class="why-hint" aria-hidden="true">Legs</span></summary>
      <ul class="check">${s.picks.map((leg) => `<li class="c-${leg.result === "won" ? "for" : leg.result === "lost" ? "against" : "info"}"><span class="mark" aria-hidden="true">${RESULT_MARK[leg.result]}</span><span>${e(leg.pick)} <span class="muted">${whole(leg.chance)} @ ${leg.price.toFixed(2)}</span></span></li>`).join("")}</ul></details></li>`).join("")}</ul>` : "";
  const legs = review.recent_legs.length ? `<h3>Picks settled in the last week</h3><div class="scroll"><table><thead><tr><th>Kickoff</th><th>Pick</th><th>Match</th><th class="n">Chance</th><th class="n">Price</th><th>Result</th></tr></thead><tbody>
    ${review.recent_legs.map((leg) => `<tr><td class="nowrap">${e(shortDate(leg.kickoff.slice(0, 10)))} ${e(clock(leg.kickoff))}</td><td><span class="pick">${e(leg.pick)}</span></td><td class="muted small">${e(leg.home ?? "")} v ${e(leg.away ?? "")}</td><td class="n">${whole(leg.chance)}</td><td class="n">${leg.price.toFixed(2)}</td>
      <td><span class="badge ${RESULT_TONE[leg.result]}">${RESULT_MARK[leg.result]} ${e(leg.result)}</span></td></tr>`).join("")}</tbody></table></div>` : "";
  return `${intro}${stats}
    ${evidencePanel(review)}
    ${performancePanel(review.performance)}
    ${review.against ? againstPrice(review.against) : ""}
    ${review.losses ? lossReview(review.losses) : ""}
    ${tallyTable("By sport", Object.entries(review.legs.by_sport).map(([k, t]) => [sportName(k), t]), "Every archived pick that passed every check, by sport.")}
    ${tallyTable("By market", Object.entries(review.legs.by_market).map(([k, t]) => [MARKET_NAMES[k as WeeklyLeg["market"]] ?? k, t]), "Winner, double chance, handicap and total.")}
    ${tallyTable("By chance", Object.entries(review.legs.by_band), "Picks grouped by the chance ScoreVane gave them. If the chances are right, each group wins about as often as its chance says.")}
    ${tallyTable("Slips", slipRows, "Each day's slips per page: the 10× and long slips until 6 Dec 2026, then the best single, double and treble that returned at least 1. A slip wins only if every leg wins; a void leg drops out at price 1.")}
    ${recent}${legs}`;
}

export const WEEKLY_STYLE = `
.millionaire{min-width:0}.millionaire .slip{box-sizing:border-box}.pick-detail{margin:10px 0;min-width:0;overflow-wrap:anywhere}.pick-detail summary{cursor:pointer;color:var(--accent);font-weight:600;font-size:14px;width:auto}.pick-detail p{font-size:13px;line-height:1.5}.pick-detail td:not(:first-child),.pick-detail th:not(:first-child){text-align:right;white-space:nowrap}.pick-detail td:first-child{white-space:normal}
@media (max-width:640px){table.weekly thead{display:none}table.weekly tr:not([hidden]){display:grid;grid-template-columns:44px minmax(0,1fr) auto auto;gap:4px 10px;padding:10px 0;border-bottom:1px solid var(--line)}table.weekly td{border:0;padding:0;width:auto;min-width:0}
table.weekly td.time{grid-column:1}table.weekly td.match{grid-column:2/5}table.weekly td:nth-child(3){grid-column:2}table.weekly td:nth-child(4){grid-column:2/5;grid-row:3}table.weekly td:nth-child(5){grid-column:3}table.weekly td:nth-child(6){grid-column:4}table.weekly td.others{grid-column:2/5}table.weekly tr.why-row td{grid-column:1/-1}}
.rules{list-style:none;margin:0 0 12px;padding:0;display:grid;gap:8px}.rules li{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:10px 12px}.rules .badge{margin-left:6px}
.against tr.group th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.03em;color:var(--text3);padding-top:14px}
.sport-panel .slips{grid-template-columns:repeat(auto-fit,minmax(320px,1fr))}
.sport-tabs{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px}.sport-tab{padding:6px 13px;border-radius:999px;border:1px solid var(--line2);background:var(--surface);font-size:14px;font-weight:600;color:var(--text2)}.sport-tab[aria-pressed=true]{background:var(--text);color:var(--surface);border-color:var(--text)}
.built{margin:0 0 14px}.games-head{margin-top:26px}
.pick-ready{display:flex;align-items:center;flex-wrap:wrap;gap:6px}.pick-ready button{min-width:96px}.pick-ready button:disabled{opacity:.5;cursor:not-allowed}
@media (min-width:641px){.pick-ready{flex-direction:column;align-items:flex-start}}
.mkt{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:var(--text3)}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}.chip{display:inline-block;font-size:12px;padding:2px 8px;border-radius:999px;background:var(--neutral-bg);color:var(--text2);margin:2px 4px 2px 0;white-space:nowrap}.chip.dim{opacity:.55}
.sizes{display:flex;align-items:flex-end;gap:3px;height:70px;margin:18px 0 4px;max-width:640px}.size{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;min-width:12px}.size-bar{display:block;width:100%;background:var(--series);border-radius:3px 3px 0 0}.size-n{font-size:10px;color:var(--text3);margin-top:2px}
.weekly td.others{max-width:280px}.wl i{font-style:normal;font-size:11px;font-weight:700;margin-right:1px}.wl .rW{color:var(--win)}.wl .rL{color:var(--loss)}.wl .rD,.wl .rT{color:var(--drawn)}b.who{color:var(--text);font-weight:700}.wl.f5 i.now{text-decoration:underline;text-underline-offset:2px;text-decoration-thickness:2px}
.card.markets{margin-top:22px}.card.markets summary{font-weight:600;display:flex;gap:8px;align-items:center;width:auto}
.empty{color:var(--text3)}
.why-leg{margin:0}.why-leg summary{list-style:none;display:block;width:auto;cursor:pointer;color:inherit;font-size:inherit;position:relative}.why-leg summary::-webkit-details-marker{display:none}
.why-leg summary .leg-row{padding-bottom:16px}.why-hint{position:absolute;right:0;bottom:0;font-size:12px;font-weight:600;color:var(--accent)}
.why-leg[open] .why-hint::after{content:" ▴"}.why-leg:not([open]) .why-hint::after{content:" ▾"}
.why-text{font-size:13px;line-height:1.55;color:var(--text2);background:var(--neutral-bg);border-radius:10px;padding:10px 12px;margin:6px 0 2px;max-width:860px}.why-text p{margin:0 0 8px}.why-text p:last-child{margin:0}
.meetings{margin-top:3px}.meetings .met{overflow-wrap:anywhere}.mt{margin:6px 0 2px;max-width:460px}.mt-head{font-size:13px;font-weight:600;color:var(--text2)}.mt ul{list-style:none;margin:2px 0 0;padding:0}.mt li{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:2px 10px;padding:5px 0;border-top:1px dashed var(--line);font-size:14px}.mt li:first-child{border-top:0}.mt .h{text-align:right;font-weight:600;color:var(--text)}.mt .w{font-weight:600;color:var(--text)}.mt .won{color:var(--good)}.mt .lost{color:var(--critical)}.mt .board{display:inline-flex;font-weight:800;font-size:15px;font-variant-numeric:tabular-nums;border:1px solid var(--line);border-radius:7px;overflow:hidden}.mt .board span{padding:1px 9px;background:var(--neutral-bg);color:var(--text)}.mt .board span+span{border-left:1px solid var(--line)}.mt .board .win{background:var(--good);color:var(--raised)}.mt .board .lose{background:var(--critical);color:var(--raised)}.mt .when{grid-column:1/-1;text-align:center;color:var(--text3);font-size:12.5px}
.why-btn{background:none;border:0;padding:0;text-align:left;cursor:pointer;font:inherit;font-size:13px;font-weight:700;color:var(--accent)}.why-btn:hover{text-decoration:underline}
.why-arrow{display:inline-block;transition:transform .15s}.why-btn[aria-expanded=true] .why-arrow{transform:rotate(180deg)}
.why-row td{padding-top:0}
.sport-tab.record{margin-left:auto}.good-text{color:var(--good)}.critical-text{color:var(--critical)}
.record-slips .badge{margin-right:6px}
`;

export const WEEKLY_SCRIPT = `
(() => {
  const dates = [...document.querySelectorAll("[data-pick-deadline]")];
  const quotes = [...document.querySelectorAll("[data-quote-built]")];
  if (!dates.length && !quotes.length) return;
  let timer;
  function refresh() {
    clearTimeout(timer);
    const now = Date.now();
    let next = Infinity;
    for (const label of dates) {
      if (!label.isConnected || label.dataset.invalid) continue;
      const start = Number(label.dataset.pickDeadline);
      const active = start > now;
      label.textContent = active ? "Upcoming at last refresh" : "First kickoff passed · totals reflect the original slip";
      if (active) next = Math.min(next,start);
    }
    for (const quote of quotes) {
      if (!quote.isConnected) continue;
      const built = Date.parse(quote.dataset.quoteBuilt);
      if (!Number.isFinite(built)) continue;
      const stale = built + 6*3600000;
      quote.textContent = (now >= stale ? "Older snapshot (6h+) · recheck prices · " : "Snapshot · ") + new Date(built).toLocaleString() + " · individual quote age unknown";
      if (now < stale) next = Math.min(next,stale);
    }
    if (Number.isFinite(next)) timer = setTimeout(refresh, Math.min(2147483647,next-now+50));
  }
  refresh();
  window.addEventListener("pageshow",refresh);
})();

const sportTabs=[...document.querySelectorAll(".sport-tab[data-sport]")];
const openSport=(id)=>{sportTabs.forEach((tab)=>tab.setAttribute("aria-pressed",tab.dataset.sport===id));document.querySelectorAll(".sport-panel").forEach((panel)=>{panel.hidden=panel.dataset.sport!==id});try{localStorage.setItem("sport",id)}catch{}};
sportTabs.forEach((tab)=>tab.addEventListener("click",()=>openSport(tab.dataset.sport)));
document.addEventListener("click",(event)=>{const button=event.target.closest?.(".why-btn");if(!button)return;const row=document.getElementById(button.getAttribute("aria-controls"));if(!row)return;const open=button.getAttribute("aria-expanded")!=="true";button.setAttribute("aria-expanded",open);row.hidden=!open});
try{const saved=localStorage.getItem("sport");if(saved&&sportTabs.some((tab)=>tab.dataset.sport===saved))openSport(saved)}catch{}
`;
