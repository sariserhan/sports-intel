import type { V5Data } from "./v5.js";
import { panelsV5, privateBuilder } from "./v5-panels.js";
import { renderPerformance, v4Details, v4Summary, type V4Data } from "./v4.js";
import { MY_BETS_STYLE, renderMyBets, type MyBets } from "./mybets.js";
import { LIMITS } from "../reports/budget.js";
import { MONTHLY_CREDIT_CEILING } from "../sources/odds/theoddsapi.js";
import { MIN_SAMPLE } from "../forward/report.js";
import { preMatchCheck, type Check } from "./check.js";
import type { Dashboard, Run } from "./data.js";
import { PICKS, SIDES, bettingSlips, club, euros, heldBack, isOutsider, product, reasons, type Leg, type Match, type Slip } from "./slips.js";
import { squadValue } from "./squad-values.js";
import type { Books } from "./books.js";
import type { Broadcasters } from "./broadcasters.js";
import type { Coaches } from "./coaches.js";
import type { Exchanges } from "./exchanges.js";
import { FOLLOW_STYLE, renderFollowing } from "./follow.js";
import { SCORES_SCRIPT, SCORES_STYLE, renderScores } from "./scores.js";
import { SPORT_NAMES_SCRIPT } from "./sport-names.js";
import { CLUBS_SCRIPT, CLUBS_STYLE, renderLeagues, renderTeams, renderTop } from "./clubs.js";
import { ODDS_COMPARE_SCRIPT, ODDS_COMPARE_STYLE, renderOddsCompare } from "./odds-compare.js";
import { FLAG_STYLE, flagCrest, flagOf } from "./flags.js";
import { restingLine, type Resting } from "./resting.js";
import { BUILDER_SCRIPT, BUILDER_STYLE, PUBLIC_PLACE_BOOKS, renderBuilder, type BoardGame, renderFavourites, renderValue, type ValueRecord } from "./builder.js";
import { COMPETITIONS, followButton, renderWeekly, WEEKLY_SCRIPT, WEEKLY_STYLE, type Meeting, type Review, type Similar, type Weekly } from "./weekly.js";
import { ordinal, type Standing } from "./standings.js";
import { renderUsPredictions, US_PREDICTIONS_SCRIPT, US_PREDICTIONS_STYLE, type UsPredictions } from "./us-predictions.js";
import { renderFootballRecord, type FootballPredictions, type FootballRow } from "./football-predictions.js";
import type { Press } from "./press.js";
import { BETTORS_SCRIPT, BETTORS_STYLE, renderBettors } from "./bettors-page.js";
import { ESPN_CODE, LIVE_SCORES_SCRIPT, LIVE_SCORES_STYLE, liveAttrs } from "./live-scores.js";
import type { Ledger } from "./bettors.js";
import { at, kick, LOCAL_SCRIPT } from "./localtime.js";
import { ANALYST_SCRIPT, ANALYST_STYLE, renderAnalyst, type Analyst, type UsAnalyst } from "./analyst.js";

export { bettingSlips } from "./slips.js";

const NAMES: Record<string, string> = { market: "Market", lightgbm: "Model", elo: "Team rating", dixon_coles: "Goals model" };
const LEAGUES: Record<string, string> = { "en.1": "Premier League", "es.1": "LaLiga", "de.1": "Bundesliga", "it.1": "Serie A", "fr.1": "Ligue 1", "tr.1": "Süper Lig", "nl.1": "Eredivisie", "pt.1": "Primeira Liga", "gr.1": "Super League Greece", "sco.1": "Scottish Premiership" };
const SCHEDULED_SLOT = { hour: 5, minute: 17 };

export const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
const e = escapeHtml;
const pct = (value: number, digits = 1) => `${(value * 100).toFixed(digits)}%`;
const whole = (value: number) => `${Math.round(value * 100)}%`;
const money = (value: number) => `${value < 0 ? "-" : ""}$${Math.abs(value).toFixed(2)}`;
const utc = (value: Date | string) => `${new Date(value).toISOString().slice(0, 16).replace("T", " ")}`;
const clock = (value: Date | string) => new Date(value).toISOString().slice(11, 16);
const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const mb = (bytes: number) => (bytes / 1_048_576).toFixed(bytes < 10_485_760 ? 2 : 0);
const league = (code: string) => LEAGUES[code] ?? code;

type Tone = "good" | "warning" | "critical" | "neutral";
const ICONS: Record<Tone, string> = { good: "✓", warning: "!", critical: "✕", neutral: "•" };
const badge = (tone: Tone, label: string, tip?: string) => `<span class="badge ${tone}"${tip ? ` tabindex="0" data-tip="${e(tip)}"` : ""}><span aria-hidden="true">${ICONS[tone]}</span> ${e(label)}</span>`;
const empty = (message: string) => `<p class="empty">${e(message)}</p>`;
const info = (tip: string) => `<span class="info" tabindex="0" role="note" aria-label="${e(tip)}" data-tip="${e(tip)}">?</span>`;

/** The planned slot is only ever shown beside the time GitHub recorded, never in place of it. */
export function lateness(run: Pick<Run, "event" | "startedAt">) {
  if (run.event !== "schedule") return null;
  const started = new Date(run.startedAt);
  const slot = Date.UTC(started.getUTCFullYear(), started.getUTCMonth(), started.getUTCDate(), SCHEDULED_SLOT.hour, SCHEDULED_SLOT.minute);
  const minutes = Math.round((started.getTime() - slot) / 60_000);
  return minutes < 0 ? null : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m after the 05:17 slot`;
}

function runTone(run: Run): Tone {
  if (run.status !== "completed") return "neutral";
  return run.conclusion === "success" ? "good" : "critical";
}

function health(data: Dashboard) {
  const { runs, ledger, paper } = data;
  const scheduled = runs?.find((run) => run.event === "schedule");
  const paused = paper.pause?.status === "paused";
  const run = !runs ? badge("warning", "Run history unknown", "The gh command is unavailable.")
    : !scheduled ? badge("warning", "No scheduled run yet", "GitHub has not fired the schedule.")
    : (() => {
      // Manual runs do not count as the schedule working, but a later success is worth saying.
      const recovered = runs.find((run) => run.startedAt > scheduled.startedAt && run.conclusion === "success");
      const day = new Date(scheduled.startedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
      const state = scheduled.status === "completed" ? scheduled.conclusion : scheduled.status;
      const tip = `Last scheduled run started ${utc(scheduled.startedAt)} UTC. ${lateness(scheduled) ?? ""}${recovered ? ` A ${recovered.event === "schedule" ? "scheduled" : "manual"} run at ${utc(recovered.startedAt)} UTC succeeded.` : ""} The schedule is due daily at 05:17 UTC.`;
      return badge(state === "failure" && recovered ? "warning" : runTone(scheduled), `Scheduled run ${day}: ${state}${state === "failure" && recovered ? ", later run fine" : ""}`, tip);
    })();
  const records = ledger.verified ? badge("good", "Records sealed", `${ledger.forecasts} forecasts, ${ledger.bets} bets and ${ledger.oddsRows.toLocaleString("en-US")} odds rows match the baseline.`) : badge("critical", "Records CHANGED", ledger.message);
  const pause = paused && paper.pause ? badge("good", "Old study paused", `The first paper study (16 bets in November, no longer shown) has placed nothing since ${utc(paper.pause.recorded_at)} UTC. The Simulation tab's bettors are separate.`) : badge("critical", "Old study NOT PAUSED", "The first paper study should be paused.");
  return `<div class="health" aria-label="Current state">${run}${records}${pause}</div>`;
}

/** Home, draw and away as whole percentages, with the likeliest in bold. */
export function triple(chances: Record<(typeof SIDES)[number], number> | null, who: string) {
  if (!chances) return `<span class="muted">none</span>`;
  const top = SIDES.reduce((best, side) => (chances[side] > chances[best] ? side : best));
  const text = SIDES.map((side) => (side === top ? `<b>${Math.round(chances[side] * 100)}</b>` : `${Math.round(chances[side] * 100)}`)).join(" · ");
  return `<span class="triple" tabindex="0" data-tip="${e(`${who}: home ${pct(chances.home)}, draw ${pct(chances.draw)}, away ${pct(chances.away)}`)}">${text}</span>`;
}

/** One thin bar split home, draw and away, with the numbers beneath it. */
function split(chances: Record<(typeof SIDES)[number], number>, who: string) {
  return `<div class="split"><div class="split-bar" aria-hidden="true">${SIDES.map((side) => `<span class="${side}" style="flex:${chances[side].toFixed(4)}"></span>`).join("")}</div>${triple(chances, who)}</div>`;
}

const legend = `<div class="legend" aria-hidden="true"><span><i class="home"></i>Home</span><span><i class="draw"></i>Draw</span><span><i class="away"></i>Away</span></div>`;

/** What the pick means in words, naming the club rather than "home". */
function pickLabel(leg: Slip["legs"][number]) {
  const [home, away] = [club(leg.match.home), club(leg.match.away)];
  return ({ home: `${home} win`, away: `${away} win`, draw: "Draw", over: "Over 2.5 goals", "home-draw": `${home} or draw`, "draw-away": `${away} or draw`, "home-away": "No draw" } as Record<string, string>)[leg.side] ?? PICKS[leg.side];
}

const MARK: Record<Check["tone"], string> = { for: "✓", against: "✕", info: "•", missing: "?" };
/** Links only to web pages: a headline's address comes from a third party. */
const webAddress = (url: string) => (/^https?:\/\//i.test(url) ? url : null);
const shortDay = (value: Date | string) => new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function checkList(lines: readonly Check[]) {
  return `<ul class="check">${lines.map((line) => {
    const href = line.link ? webAddress(line.link.url) : null;
    const source = line.link ? `${line.link.publisher ?? "source"}, ${shortDay(line.link.seenAt)}` : "";
    return `<li class="c-${line.tone}"><span class="mark" aria-hidden="true">${MARK[line.tone]}</span><span>${e(line.text)}${line.link ? ` <span class="muted">${href ? `<a href="${e(href)}" target="_blank" rel="noopener noreferrer">${e(source)}</a>` : e(source)}</span>` : ""}</span></li>`;
  }).join("")}</ul>`;
}

const legHead = (leg: Leg, chance: string) => `<div class="leg-row"><div><span class="pick">${e(pickLabel(leg))}</span>${isOutsider(leg) ? ` <span class="tag">outsider</span>` : ""}<div class="leg-match">${crest(leg.match.logos?.home, 16)}${e(club(leg.match.home))} v ${crest(leg.match.logos?.away, 16)}${e(club(leg.match.away))}</div>${forms(leg.match)}<div class="muted small">${leg.match.kickoff ? at(leg.match.kickoff, "dayclock") : e(dayName(leg.match.day).slice(0, 3))} · ${e(league(leg.match.code))}</div></div>
        <div class="leg-chance">${chance}</div></div>`;

/** Picks the model would have made that the pre-match check stopped, with the reason. */
function heldCard(held: ReturnType<typeof heldBack>) {
  if (held.length === 0) return "";
  return `<article class="slip held"><div class="slip-head"><h3>Held back</h3>${info("The model's likeliest result for these matches, kept off every slip by the pre-match check: the side it backs has a named or club-confirmed absence, is cold, has lost three in a row, or meets a hot opponent.")}<span class="risk high">Not offered</span></div>
    <ul class="legs">${held.map(({ leg, because }) => `<li>${legHead(leg, whole(leg.model))}${checkList(because)}
        <details><summary>Full check</summary>${checkList(preMatchCheck(leg))}</details></li>`).join("")}</ul>
  </article>`;
}

/** Words of a team's name for matching across sources, as the live scores do (live-scores.ts same). */
const SAME_WORD: Record<string, string> = { saint: "st", state: "st", internazionale: "inter", koln: "cologne", hamburger: "hamburg", rennais: "rennes" };
const DROP_WORD = new Set(["fc", "cf", "afc", "sc", "the", "of", "club", "de", "ac", "ssc", "as", "rc", "sv", "vfb", "vfl", "tsg", "fsv", "1"]);
const words = (name: string) => new Set(name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/)
  .filter(Boolean).map((w) => SAME_WORD[w] ?? w).filter((w) => !DROP_WORD.has(w)));
export const sameTeam = (a: string, b: string) => {
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n / Math.min(x.size, y.size);
};
/** A Model slips pick as the board's market and side; "No draw" has no board market. */
const BOARD_PICK: Record<string, { m: string; s: string; l?: number }> = {
  home: { m: "winner", s: "home" }, draw: { m: "winner", s: "draw" }, away: { m: "winner", s: "away" }, over: { m: "total", s: "over", l: 2.5 },
  "home-draw": { m: "double_chance", s: "home" }, "draw-away": { m: "double_chance", s: "away" },
};
/**
 * The board's key for a Model slips leg, so it can go into the slip or be followed: the board game in
 * the same competition within 3 hours of kickoff whose two teams match the forecast's, then its leg in
 * the same market. Null when the game or the market is not on the board.
 */
export function boardKey(leg: Leg, games: readonly BoardGame[]) {
  const pick = BOARD_PICK[leg.side];
  const kick = leg.match.kickoff ? new Date(leg.match.kickoff).getTime() : NaN;
  if (!pick || Number.isNaN(kick)) return null;
  const home = club(leg.match.home), away = club(leg.match.away);
  const hits = games.filter((g) => g.competition === ESPN_CODE[leg.match.code] && Math.abs(Date.parse(g.kickoff) - kick) <= 3 * 3600e3
    // Both teams alike, and more alike this way round than swapped (Manchester City v United).
    && Math.min(sameTeam(home, g.home), sameTeam(away, g.away)) >= 0.5
    && Math.min(sameTeam(home, g.home), sameTeam(away, g.away)) > Math.min(sameTeam(home, g.away), sameTeam(away, g.home)));
  if (hits.length !== 1) return null;
  const g = hits[0]!;
  const l = g.legs.find((x) => x.m === pick.m && x.s === pick.s && (pick.l === undefined || x.l === pick.l));
  return l ? `${g.id}|${l.m}|${l.s}|${l.l}` : null;
}

function slipCard(slip: Slip, games: readonly BoardGame[] = []) {
  const head = `<div class="slip-head"><h3>${e(slip.title)}</h3>${info(slip.rule)}<span class="risk ${slip.risk}" tabindex="0" data-tip="${e({ low: "Set by the kind of slip: double chances, each leg covering two of the three results.", medium: "Set by the kind of slip: straight results, each leg one of three.", high: "Set by the kind of slip: five straight results in a row." }[slip.risk])}">${e({ low: "Lower risk", medium: "Medium risk", high: "High risk" }[slip.risk])}</span></div>`;
  if (slip.legs.length < 2) return `<article class="slip">${head}<p class="muted">Not enough upcoming matches fit this rule.</p></article>`;
  const chance = product(slip.legs.map((leg) => leg.model));
  const market = slip.legs.every((leg) => leg.market !== null) ? product(slip.legs.map((leg) => leg.market!)) : null;
  const shown = (value: number) => pct(value, value < 0.1 ? 1 : 0);
  return `<article class="slip">${head}
    <div class="hero"><span class="hero-value">${shown(chance)}</span><span class="hero-label">chance all ${slip.legs.length} win</span></div>
    <div class="hero-sub">${market === null ? "No market price held" : `Market ${shown(market)} · fair payout ${(1 / market).toFixed(1)}×`}</div>
    <ul class="legs">${slip.legs.map((leg) => `<li>${legHead(leg, `${whole(leg.model)}${leg.market === null ? "" : `<span class="muted small">mkt ${whole(leg.market)}</span>`}`)}
        <details><summary>Why</summary><h4 class="why-head">Pre-match check</h4>${checkList(preMatchCheck(leg))}<h4 class="why-head">What the model saw</h4><ul class="why">${reasons(leg).map((reason) => `<li>${e(reason)}</li>`).join("")}</ul></details></li>`).join("")}</ul>
    ${slipButtons(slip, games)}
  </article>`;
}

/** Put the legs in the slip, or follow them; only legs on the board can go, and the button says how many. */
function slipButtons(slip: Slip, games: readonly BoardGame[]) {
  const keys = slip.legs.map((leg) => boardKey(leg, games)).filter((k): k is string => k !== null);
  if (!keys.length) return `<button type="button" class="slip-load" disabled>🔒 Add to slip</button><p class="muted small">Its games are not on the price board yet, so it cannot go into the slip.</p>`;
  const all = keys.length === slip.legs.length;
  return `<div class="slip-actions"><button type="button" class="slip-load" data-keys="${e(JSON.stringify(keys))}" data-total="${slip.legs.length}" disabled>Add to slip</button>${followButton("model", slip.title, keys)}</div>${all ? "" : `<p class="muted small">${slip.legs.length - keys.length} leg${slip.legs.length - keys.length === 1 ? " is" : "s are"} not on the price board (a game not priced yet, or "No draw", which the board does not offer).</p>`}`;
}

function slips({ predictions: matches, loadedAt }: Dashboard, games: readonly BoardGame[] = []) {
  const built = bettingSlips(matches, new Date(loadedAt));
  const held = heldBack(matches, new Date(loadedAt));
  const body = built.every((slip) => slip.legs.length < 2) && held.length === 0 ? empty("No forecast match is still to be played.") : `<div class="slips">${built.map((slip) => slipCard(slip, games)).join("")}${heldCard(held)}</div>`;
  return `<p class="intro">Fixed rules over the Model's forecasts (fixed before kickoff), for matches still to play, and only where the model and the bookmakers expect the same result. Every pick first passes a pre-match check of the table, home and away records, streaks and team news. Untested until results settle. ${info("Where model and bookmakers disagree the bookmakers usually know something the model cannot, so those matches are left out. The check holds a pick back when the side it backs has a named or club-confirmed absence, is cold, has lost three in a row, or meets a hot opponent. Team news is headlines from the past week, sorted by fixed rules: claims, not an official injury list. The model's own numbers still come from results only. Private to this page: never stored, not a paper bet, part of no study. A slip's chance is its legs multiplied. Bookmakers pay less than the fair payout.")}</p>${body}`;
}

/** Each forecast league in one line: why it has predictions, or why not yet. */
function leagueStrip(data: Dashboard) {
  const { leagues, predictions: matches, forward, loadedAt } = data;
  const fresh = new Map(forward.freshness.map((row) => [row.code, row]));
  const today = new Date(loadedAt).toISOString().slice(0, 10);
  const cards = leagues.map((entry) => {
    const forecast = matches.filter((match) => match.code === entry.code);
    const upcoming = forecast.filter((match) => match.kickoff && new Date(match.kickoff) > new Date(loadedAt)).length;
    const check = fresh.get(entry.code);
    const [tone, label, tip]: [Tone, string, string] =
      entry.scheduled === 0 ? ["warning", "Not collected yet", "The next daily run collects its schedule and results."]
      : !check ? ["neutral", "Collected, not checked yet", "The next daily run checks its results are current."]
      : check.status !== "fresh" ? ["warning", "Results behind", `${check.reason ?? "Results are not current"}. Forecasts wait until they are.`]
      : upcoming ? ["good", `${upcoming} to play`, "Forecast and waiting for kickoff."]
      : ["neutral", "Not forecast yet", "The Model forecasts each match 1 to 4 days before kickoff."];
    const next = entry.next ? (entry.next === today ? "today" : new Date(`${entry.next}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })) : "unknown";
    return `<div class="league"><div class="league-name">${crest(data.leagueLogos?.[entry.code], 20, entry.code)}${e(league(entry.code))}</div>${badge(tone, label, tip)}<div class="muted small">${forecast.length} forecast · next match ${e(next)}</div></div>`;
  });
  // Said in so many words: these ten are the Model's, not the only leagues forecast.
  return `<div class="leagues-head"><p class="leagues-title">The Model's ${leagues.length} leagues</p><p class="muted small">Every other league and cup below is forecast too, by the Analyst and the calibrated odds.</p></div><div class="leagues">${cards.join("")}</div>`;
}

/** A small crest, or an empty slot of the same size so names stay aligned. */
export const crest = (url: string | null | undefined, size = 18, code?: string) =>
  !url && code ? flagCrest(code) : url ? `<img class="crest"${code && flagOf(code) ? ` data-flag="${flagOf(code)}"` : ""} src="${e(url)}" alt="" width="${size}" height="${size}" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : `<span class="crest" aria-hidden="true"></span>`;

const FORM: Record<string, [string, string, string]> = { W: ["w", "✓", "won"], D: ["d", "–", "drew"], L: ["l", "✕", "lost"] };

/** Last five league results: green tick, grey dash, red cross. The home side's read oldest first,
 * the away side's newest first, so both sides' latest games sit next to the "v". */
export function formDots(team: string, form: readonly string[] | undefined, away = false) {
  if (!form?.length) return `<span class="muted small">no recent form</span>`;
  const shown = away ? [...form].reverse() : [...form];
  const order = away ? "newest first" : "oldest first";
  const now = away ? 0 : shown.length - 1;
  const words = shown.map((result) => FORM[result]![2]).join(", ");
  return `<span class="form" role="img" aria-label="${e(`${club(team)}, last ${form.length}, ${order}: ${words}`)}" tabindex="0" data-tip="${e(`${club(team)}, last ${form.length} league games, ${order}: ${words}. The ringed one on the ${away ? "left" : "right"} is the latest.`)}">${shown.map((result, i) => `<i class="${FORM[result]![0]}${i === now ? " now" : ""}" aria-hidden="true">${FORM[result]![1]}</i>`).join("")}</span>`;
}

/** Hot or cold beside the form, in words as well as colour. */
const heat = (team: string, standing: Standing | null | undefined) =>
  standing?.heat ? ` <span class="heat ${standing.heat}" tabindex="0" data-tip="${e(`${club(team)}: ${standing.heat === "hot" ? "11 or more" : "4 or fewer"} points from the last 5`)}">${standing.heat}</span>` : "";
const forms = (match: Match) => `<div class="forms">${formDots(match.home, match.table?.home?.form)}${heat(match.home, match.table?.home)}<span class="muted small">v</span>${formDots(match.away, match.table?.away?.form, true)}${heat(match.away, match.table?.away)}</div>`;

/** League position and squad value for both sides, as context: the model uses neither directly. */
function context(match: Match) {
  const table = match.table ?? { home: null, away: null };
  const side = (team: string, place: (typeof table)["home"]) => [place ? ordinal(place.rank) : null, squadValue(team) !== null ? euros(squadValue(team)) : null].filter(Boolean).join(", ") || "–";
  const tip = [table.home && table.away ? `Table: ${club(match.home)} ${ordinal(table.home.rank)} on ${table.home.points} points from ${table.home.played}, ${club(match.away)} ${ordinal(table.away.rank)} on ${table.away.points} from ${table.away.played}.` : "",
    "Squad values from Transfermarkt on 8 November, entered by hand. Context only."].filter(Boolean).join(" ");
  return `<span tabindex="0" data-tip="${e(tip)}">${e(side(match.home, table.home))} v ${e(side(match.away, table.away))}</span>`;
}

/**
 * Every football forecast, day by day: the frozen LightGBM model's for its ten leagues (crested,
 * with the study's bet and the extra models) and the Analyst's for every other competition, UEFA's
 * cups among them (football-predictions.ts). One "Model" column shows whichever forecast the game
 * has, named under it; the LightGBM record and the study read only their own rows.
 */
function predictions(data: Dashboard, football: FootballPredictions | null = null, resting: Resting | undefined = undefined, leagues: string | null = null, v4: V4Data | null = null, now: Date = data.loadedAt ?? new Date()) {
  const { predictions: matches } = data;
  const others = football?.games ?? [];
  if (matches.length === 0 && others.length === 0) return `${leagueStrip(data)}${empty("No forecast is recorded.")}`;
  // "home", "draw" and "away" as the teams they stand for.
  const side = (match: Match, x: string | null | undefined) => (x === "home" ? club(match.home) : x === "away" ? club(match.away) : x === "draw" ? "Draw" : x ?? "");
  const bet = (match: Match) => !match.decision ? `<span class="muted">–</span>` : match.decision.bet ? `<span class="chip" tabindex="0" data-tip="The paused study's simulated bet">${e(side(match, match.decision.selection))} @ ${match.decision.odds!.toFixed(2)}</span>` : `<span class="muted">no edge</span>`;
  const result = (match: Match) => match.outcome ? `<b>${e(match.score ?? "")}</b> <span class="muted small">${e(match.outcome === "draw" ? "draw" : `${side(match, match.outcome)} won`)}</span>` : `<span class="muted">–</span>`;
  const who = (text: string, tip: string) => `<div class="muted small model-who" tabindex="0" data-tip="${e(tip)}">${text}</div>`;
  const LGBM_TIP = "LightGBM, for its ten leagues: trained once and left unchanged, so its record is a fair test.";
  const ANALYST_TIP = "The Analyst: the forecast made without the odds, from results, chances, style and expected line-ups, with the confirmed line-ups when they were out before kickoff.";
  const asSides = (p: [number, number, number]) => ({ home: p[0], draw: p[1], away: p[2] });
  const peers = (g: V4Data["payload"]["games"][number]) =>
    `<details><summary>Compare models</summary>${(["V3.1","V3","Bayesian","CatBoost","V4-LightGBM"] as const).map(name =>
      `<div>${triple(asSides(g.probabilities[name]),name)}${who(name, "Home · draw · away")}</div>`).join("")}</details>`;
  const versionRows = (key: string) => {
    const g = v4?.byKey.get(key);
    if(g?.probabilities.V6 && g.probabilities.V5) return `<div data-version-id="${e(g.id)}">${split(asSides(g.probabilities.V6),"V6")}${who("V6 · Main","ScoreVane soccer forecast")}${triple(asSides(g.probabilities.V5),"V5")}${who("V5 core","Price-free V5 forecast")}${triple(asSides(g.probabilities.V4),"V4")}${who("V4","Earlier ensemble")}${peers(g)}${v4Details(g)}</div>`;
    return g ? `${v4Summary(g)}${triple(asSides(g.probabilities.V4), "V4")}${peers(g)}${v4Details(g)}` : "";
  };
  const otherName = (code: string) => COMPETITIONS[code] ?? code;
  const UNTESTED_TIP = "Same model and frozen settings as the ten leagues, not tested in this league before. Its record is below the table.";
  const CUP_TIP = "League games only: a cup tie sets clubs from different leagues against each other, which this model has not compared.";
  const untested = (p: [number, number, number] | null | undefined, name: string, cup: boolean) =>
    p ? `${triple(asSides(p), name)}${who("untested here", UNTESTED_TIP)}` : `<span class="muted" tabindex="0" data-tip="${e(cup ? CUP_TIP : "Too few results in this league to fit it.")}">–</span>`;
  const isLeague = (code: string) => /^[a-z]{3}\.\d$/.test(code);
  const otherResult = (r: FootballRow) => r.won === undefined ? `<span class="muted">–</span>` : `<b>${r.hs}-${r.as_}</b> <span class="muted small">${e(r.won === 1 ? "draw" : `${r.won === 0 ? r.home : r.away} won`)}</span>`;
  type Row = { day: string; at: number; html: string };
  const rows: Row[] = [
    ...matches.map((match) => ({ day: match.day, at: match.kickoff?.getTime() ?? 0, html: `<tr data-league="${e(match.code)}"${kick(match.kickoff)}><td class="time">${at(match.kickoff)}</td><td class="match"><span class="team">${crest(match.logos?.home)}${e(club(match.home))}</span> <span class="muted">v</span> <span class="team">${crest(match.logos?.away)}${e(club(match.away))}</span><div class="muted small">${e(league(match.code))} · ${context(match)}</div>${forms(match)}</td>
        <td>${versionRows(match.key)}${match.lightgbm ? split(match.lightgbm as Record<(typeof SIDES)[number], number>, "Model") : `<span class="muted">none</span>`}${who("LightGBM", LGBM_TIP)}</td>
        <td>${match.market ? triple(match.market.probabilities, `Market, ${match.market.books} books`) : `<span class="muted">no price</span>`}</td>
        <td class="extra">${triple(match.elo as Record<(typeof SIDES)[number], number> | null, "Team rating")}</td><td class="extra">${triple(match.dixonColes, "Goals model")}</td>
        <td class="extra n">${match.over25 === null ? "" : whole(match.over25)}</td><td class="extra n">${match.btts === null ? "" : whole(match.btts)}</td>
        <td>${bet(match)}</td><td class="nowrap" data-kind="result"${match.outcome ? "" : liveAttrs("soccer", ESPN_CODE[match.code] ?? "", null, match.kickoff, [match.home, match.away])}>${result(match)}</td></tr>` })),
    ...others.map((r) => ({ day: r.kickoff.slice(0, 10), at: Date.parse(r.kickoff), html: `<tr data-league="${e(r.league)}"${kick(r.kickoff)}><td class="time">${at(r.kickoff)}</td><td class="match"><span class="team">${e(r.home)}</span> <span class="muted">v</span> <span class="team">${e(r.away)}</span><div class="muted small">${flagOf(r.league) ? `${flagOf(r.league)} ` : ""}${e(otherName(r.league))}</div></td>
        <td>${r.analyst ? split(asSides(r.analyst), "Analyst") : `<span class="muted">none</span>`}${who("Analyst", ANALYST_TIP)}</td>
        <td>${r.market ? triple(asSides(r.market), "Market, DraftKings without its margin") : `<span class="muted">no price</span>`}</td>
        <td class="extra">${untested(r.rating, "Team rating", !isLeague(r.league))}</td><td class="extra">${untested(r.goals, "Goals model", !isLeague(r.league))}</td><td class="extra n"></td><td class="extra n"></td>
        <td><span class="muted" tabindex="0" data-tip="Not in the study: it covers the frozen model's ten leagues only">–</span></td><td class="nowrap" data-kind="result"${r.won === undefined ? liveAttrs("soccer", r.league, r.id, r.kickoff) : ""}>${otherResult(r)}</td></tr>` })),
  ];
  // Competitions with a game in the next week first, the frozen model's leagues (crested) before the
  // rest by name; then, greyed, those with results only, so a winter break does not lead the row.
  const week = now.getTime() + 7 * 86400e3;
  // A game with only a date (no kickoff time yet) counts by its day.
  const today = now.toISOString().slice(0, 10), lastDay = new Date(week).toISOString().slice(0, 10);
  const comingUp = (m: Match) => m.kickoff ? m.kickoff.getTime() >= now.getTime() - 3 * 3600e3 && m.kickoff.getTime() <= week : !m.outcome && m.day >= today && m.day <= lastDay;
  const soon = new Set([...matches.filter(comingUp).map((m) => m.code),
    ...others.filter((r) => { const t = Date.parse(r.kickoff); return t >= now.getTime() - 3 * 3600e3 && t <= week; }).map((r) => r.league)]);
  const byActive = (codes: string[]) => [...codes.filter((c) => soon.has(c)), ...codes.filter((c) => !soon.has(c))];
  const ours = byActive([...new Set(matches.map((match) => match.code))].sort());
  const theirs = byActive([...new Set(others.map((r) => r.league))].sort((a, b) => otherName(a).localeCompare(otherName(b))));
  const IDLE_TIP = "No game in the next 7 days: earlier results only.";
  const filterButton = (code: string, mark: string, name: string) => soon.has(code)
    ? `<button type="button" class="filter" data-league="${e(code)}" aria-pressed="false">${mark}${e(name)}</button>`
    : `<button type="button" class="filter idle" data-league="${e(code)}" aria-pressed="false" data-tip="${e(IDLE_TIP)}">${mark}${e(name)}<span class="vh">, no game in the next 7 days</span></button>`;
  const buttons = [...ours.filter((c) => soon.has(c)).map((c) => filterButton(c, crest(data.leagueLogos?.[c], 16, c), league(c))),
    ...theirs.filter((c) => soon.has(c)).map((c) => filterButton(c, flagCrest(c), otherName(c))),
    ...ours.filter((c) => !soon.has(c)).map((c) => filterButton(c, crest(data.leagueLogos?.[c], 16, c), league(c))),
    ...theirs.filter((c) => !soon.has(c)).map((c) => filterButton(c, flagCrest(c), otherName(c)))];
  const days = [...Map.groupBy(rows, (row) => row.day)].sort((a, b) => a[0].localeCompare(b[0]));
  const shown = new Set([...matches.map((m) => ESPN_CODE[m.code] ?? m.code), ...others.map((r) => r.league)]);
  return `${leagueStrip(data)}<div class="toolbar">
      <div class="filters" role="group" aria-label="Leagues, choose any" data-pick="predictions" data-target="predictions"><button type="button" class="filter" data-league="all" aria-pressed="true">All</button>${buttons.join("")}</div>
      <label class="toggle"><input type="checkbox" id="more"> More models</label>
    </div>
    ${restingLine(resting, shown, leagues)}
    ${legend}
    <h2 class="vh">Games by day</h2>
    <div id="predictions">
    ${days.map(([day, group]) => `<div class="day" data-day="${e(day)}"><h3>${e(dayName(day))}</h3><div class="scroll"><table class="matches"><thead><tr><th data-time>UTC</th><th>Match</th><th>Model</th><th>Market</th><th class="extra">Team rating</th><th class="extra">Goals model</th><th class="extra n">Over 2.5</th><th class="extra n">Both score</th><th>Study bet</th><th>Result</th></tr></thead><tbody>
      ${group.sort((a, b) => a.at - b.at).map((row) => row.html).join("")}
    </tbody></table></div></div>`).join("")}
    </div>
    <p class="foot">Home · draw · away in percent, likeliest in bold. Frozen before kickoff and never changed. V6 leads where available. V5 core excludes market prices. V4 and LightGBM provide earlier comparisons. Uncovered fixtures use LightGBM or the Analyst; outside the ten leagues, More models adds the team rating and goals model on league games, untested there until their record below builds up. Market is the bookmakers' average with their margin removed (DraftKings' alone outside the ten leagues).</p>
    ${renderFootballRecord(football)}`;
}

const stat = (value: string, label: string, tip?: string) => `<div class="stat"${tip ? ` tabindex="0" data-tip="${e(tip)}"` : ""}><div class="stat-value">${e(value)}</div><div class="stat-label">${e(label)}</div></div>`;

/** Stated probability against how often it happened, one panel per forecaster. */
export function calibrationPanel(who: string, buckets: Dashboard["forecasts"]["calibration"][number]["buckets"]) {
  const size = 200;
  const pad = 28;
  const place = (value: number) => pad + value * (size - 2 * pad);
  const flip = (value: number) => size - place(value);
  const name = NAMES[who] ?? who;
  return `<figure class="panel"><figcaption>${e(name)}</figcaption><svg viewBox="0 0 ${size} ${size}" role="img" aria-label="${e(name)} calibration">
    <line class="grid strong" x1="${place(0)}" y1="${flip(0)}" x2="${place(1)}" y2="${flip(1)}"/>
    <text class="tick" x="${place(0)}" y="${size - 8}">0%</text><text class="tick" x="${place(1)}" y="${size - 8}" text-anchor="end">100%</text>
    ${buckets.map((bucket) => `<circle class="dot" cx="${place(bucket.predicted).toFixed(1)}" cy="${flip(bucket.observed).toFixed(1)}" r="4"/><circle class="hit" tabindex="0" cx="${place(bucket.predicted).toFixed(1)}" cy="${flip(bucket.observed).toFixed(1)}" r="12" data-tip="${e(`${name}, ${bucket.bucket}: said ${pct(bucket.predicted)}, happened ${pct(bucket.observed)}, ${bucket.n} outcomes`)}"/>`).join("")}
  </svg></figure>`;
}

function forecasting({ forecasts, counts, forward }: Dashboard) {
  const few = (n: number) => (n < MIN_SAMPLE ? ` <span class="few" tabindex="0" data-tip="Fewer than ${MIN_SAMPLE} matches: too few to read">too few</span>` : "");
  const title = `<h2>Forecast quality ${info("Probability quality only, with no betting. Lower error scores are better. A model only beats the market if the whole interval of its difference is below zero.")}</h2>`;
  if (forecasts.settled === 0) return `${title}<div class="stats">${stat(`${forward.totals?.predictions ?? 0}`, "forecasts waiting")}${stat(`${counts.usable}`, "comparable with market")}${stat("0", "settled")}</div>${empty("No match is settled yet, so nothing is scored.")}`;
  const interval = (entry: (typeof forecasts.scores)[number]["difference"]) => (!entry ? "" : entry.low === null ? `${entry.mean.toFixed(4)}, under 5 weeks` : `${entry.mean.toFixed(4)} (${entry.low.toFixed(4)} to ${entry.high!.toFixed(4)})`);
  return `${title}
    <div class="scroll"><table><thead><tr><th>Forecaster</th><th class="n">Matches</th><th class="n">Error score</th><th class="n">Squared error</th><th class="n">Error score minus market</th></tr></thead><tbody>
      ${forecasts.scores.map((row) => `<tr><td>${e(NAMES[row.who])}</td><td class="n">${row.n}${few(row.n)}</td><td class="n">${row.logLoss.toFixed(4)}</td><td class="n">${row.brier.toFixed(4)}</td><td class="n">${row.difference ? e(interval(row.difference)) : "Baseline"}</td></tr>`).join("")}
    </tbody></table></div>
    <h3>Calibration ${info("Each dot is a group of forecasts. On the diagonal, a stated chance came true exactly that often.")}</h3>
    <div class="panels">${forecasts.calibration.map((entry) => calibrationPanel(entry.who, entry.buckets)).join("")}</div>
    <h3>Underdogs</h3>
    ${forecasts.underdogs.length ? `<div class="scroll"><table><thead><tr><th>Market probability</th><th class="n">Matches</th><th class="n">Market</th><th class="n">Model</th><th class="n">Team rating</th><th class="n">Dixon-Coles</th><th class="n">Observed</th></tr></thead><tbody>
      ${forecasts.underdogs.map((row) => `<tr><td>${e(row.bucket)}</td><td class="n">${row.n}${few(row.n)}</td><td class="n">${pct(row.market)}</td><td class="n">${pct(row.lightgbm)}</td><td class="n">${pct(row.elo)}</td><td class="n">${pct(row.dixon_coles)}</td><td class="n">${pct(row.observed)}</td></tr>`).join("")}
    </tbody></table></div>` : empty("No underdog has settled.")}`;
}

function runsTable(runs: Dashboard["runs"]) {
  if (!runs) return empty("The gh command is unavailable, so run history cannot be shown.");
  if (runs.length === 0) return empty("No runs yet.");
  return `<div class="scroll"><table><thead><tr><th>Started (UTC)</th><th>Trigger</th><th>Result</th><th class="n">Minutes</th><th>Timing</th></tr></thead><tbody>
    ${runs.map((run) => `<tr><td class="nowrap"><a href="${e(run.url)}">${e(utc(run.startedAt))}</a></td><td>${e(run.event === "schedule" ? "Scheduled" : "Manual")}</td><td>${badge(runTone(run), run.status === "completed" ? run.conclusion : run.status, `Commit ${run.headSha.slice(0, 7)}`)}</td>
      <td class="n">${((new Date(run.updatedAt).getTime() - new Date(run.startedAt).getTime()) / 60_000).toFixed(1)}</td><td class="nowrap muted">${e(lateness(run) ?? "")}</td></tr>`).join("")}
  </tbody></table></div>`;
}

function meter(label: string, used: number, limit: number, stop: number | null, unit: string) {
  const share = Math.min(used / limit, 1);
  const stopped = stop !== null && used > stop;
  return `<div class="meter"><div class="meter-head"><span>${e(label)}</span><span class="muted">${e(`${used} / ${limit} ${unit}`.trim())}${stopped ? ` ${badge("critical", "Over the stop")}` : ""}</span></div>
    <div class="track" role="img" aria-label="${e(`${label}: ${used} of ${limit} ${unit}`)}"><div class="fill" style="width:${(share * 100).toFixed(1)}%"></div>${stop === null ? "" : `<div class="stop" style="left:${((stop / limit) * 100).toFixed(1)}%" tabindex="0" data-tip="${e(`Collection stops at ${stop} ${unit}`)}"></div>`}</div></div>`;
}

export function transferBars(rows: Dashboard["transfer"]) {
  const outbound = rows.filter((row) => !row.kind.startsWith("wire-in:") && row.kind !== "guard-test");
  if (outbound.length === 0) return empty("No transfer is logged this month.");
  const top = outbound[0]!.bytes || 1;
  return `<div class="bars">${outbound.slice(0, 10).map((row) => `<div class="bar" tabindex="0" data-tip="${e(`${row.kind}: ${mb(row.bytes)} MB over ${row.runs} times, ${mb(row.bytes / row.runs)} MB each`)}"><span class="bar-label">${e(row.kind.replace("wire-out:", ""))}</span><span class="bar-track"><span class="bar-fill" style="width:${Math.max((row.bytes / top) * 100, 0.5).toFixed(1)}%"></span></span><span class="bar-value">${e(mb(row.bytes))} MB</span></div>`).join("")}</div>`;
}

function system({ runs, paper, transfer, forward, recovery }: Dashboard) {
  const { budget: used } = paper;
  const tone = (status: string): Tone => (status === "fresh" ? "good" : "warning");
  return `<div class="grid2">
    <div class="card"><h2>Daily runs</h2>${runsTable(runs)}</div>
    <div class="card"><h2>Free-tier budget ${info("Estimates from recorded operations and any available Neon project readings. External reads are missing without a project reading. The mark on each bar is where collection stops.")}</h2>
      <div class="meters">
        ${meter("Neon transfer", used.transferMb, LIMITS.transferMb, LIMITS.stopTransferMb, "MB")}
        ${meter("Neon storage", used.storageMb, LIMITS.storageMb, LIMITS.stopStorageMb, "MB")}
        ${meter("Neon compute", used.computeCuHours, LIMITS.computeCuHours, LIMITS.stopComputeCuHours, "CU-h")}
        ${meter("Odds API credits", used.oddsCredits, 500, MONTHLY_CREDIT_CEILING, "")}
      </div>
      ${recovery ? `<h3>Database recovery</h3>
        <p>Primary online · ${e(recovery.primary.stage)} · ~${Math.max(0,recovery.primary.capacity-recovery.primary.mib)} MiB free</p>
        <p>Standby · ${e(recovery.status)}${recovery.backup ? ` · ${recovery.backup.mib} MiB used · ~${Math.max(0,recovery.backup.capacity-recovery.backup.mib)} MiB free` : ""}</p>
        ${recovery.snapshot ? `<p>Snapshot ${e(recovery.snapshot)} · ${e(recovery.rows)} rows<br>Verified ${e(recovery.verified)}</p>` : ""}` : ""}
      <h3>Transfer by operation, this month ${info("Rows named after a command are measured on the socket. Unattributed usage estimates the gap between Neon and the recorded operations.")}</h3>
      ${transferBars(transfer)}</div>
    <div class="card"><h2>Results freshness</h2><div class="scroll"><table><thead><tr><th>League</th><th>Status</th><th>Newest</th><th class="n">Due</th></tr></thead><tbody>
      ${forward.freshness.map((row) => `<tr><td>${e(league(row.code))}</td><td>${badge(tone(row.status), row.status)}</td><td class="nowrap">${e(row.last_result ?? "None")}</td><td class="n">${row.have} / ${row.due}</td></tr>`).join("")}
    </tbody></table></div></div>
    <div class="card"><h2>Odds coverage</h2><div class="scroll"><table><thead><tr><th>League</th><th class="n">Matched</th><th class="n">Books</th><th>Newest (UTC)</th></tr></thead><tbody>
      ${paper.coverage.map((row) => `<tr><td>${e(league(row.code))}</td><td class="n" tabindex="0" data-tip="${e(`${row.matched} of ${row.events} events matched, ${row.unmatched} unmatched`)}">${e(row.matched)} / ${e(row.events)}</td><td class="n">${e(row.books ?? "")}</td><td class="nowrap">${row.latest ? e(utc(row.latest).slice(5)) : "None"}</td></tr>`).join("")}
    </tbody></table></div></div>
  </div>`;
}

export const STYLE = `
:root{color-scheme:light;--win:#1f8a3c;--loss:#c93c3c;--drawn:#8a8984;--page:#f4f3f0;--surface:#fcfcfb;--raised:#ffffff;--text:#0b0b0b;--text2:#52514e;--text3:#6f6e69;--line:#e6e5e0;--line2:#c9c7c0;--series:#2a78d6;--home:#2a78d6;--draw:#b9b7b0;--away:#eb6834;--accent:#1f66bd;--good:#006300;--warning:#7a5200;--critical:#b02a2a;--good-bg:#e5f3e5;--warning-bg:#fbf0d6;--critical-bg:#fae4e4;--neutral-bg:#ecebe7;--on-accent:#fff}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){color-scheme:dark;--win:#2a9a4a;--loss:#d04848;--drawn:#77766f;--page:#111110;--surface:#1a1a19;--raised:#222220;--text:#f0efec;--text2:#c3c2b7;--text3:#9a998f;--line:#2c2c2a;--line2:#4a4945;--series:#3987e5;--home:#3987e5;--draw:#6e6d68;--away:#d95926;--accent:#6aa6ee;--good:#7fd67f;--warning:#fab219;--critical:#f09a9a;--good-bg:#1c2f1c;--warning-bg:#33290f;--critical-bg:#3a1f1f;--neutral-bg:#2a2a28;--on-accent:#111110}}
:root[data-theme=dark]{color-scheme:dark;--win:#2a9a4a;--loss:#d04848;--drawn:#77766f;--page:#111110;--surface:#1a1a19;--raised:#222220;--text:#f0efec;--text2:#c3c2b7;--text3:#9a998f;--line:#2c2c2a;--line2:#4a4945;--series:#3987e5;--home:#3987e5;--draw:#6e6d68;--away:#d95926;--accent:#6aa6ee;--good:#7fd67f;--warning:#fab219;--critical:#f09a9a;--good-bg:#1c2f1c;--warning-bg:#33290f;--critical-bg:#3a1f1f;--neutral-bg:#2a2a28;--on-accent:#111110}
.theme{display:inline-flex;border:1px solid var(--line);border-radius:999px;overflow:hidden;background:var(--surface)}.theme button{background:none;border:0;padding:5px 11px;font:inherit;font-size:12.5px;font-weight:600;color:var(--text2);cursor:pointer}.theme button+button{border-left:1px solid var(--line)}.theme button[aria-pressed=true]{background:var(--accent);color:var(--on-accent)}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;background:var(--page);color:var(--text);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1520px;margin:0 auto;padding:20px 28px 64px}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}
h1{font-size:22px;margin:0;letter-spacing:-.01em}h2{font-size:17px;margin:0 0 12px;display:flex;align-items:center;gap:8px}h3{font-size:14px;margin:20px 0 8px;color:var(--text2);font-weight:600;display:flex;align-items:center;gap:8px}
.sub{color:var(--text3);font-size:13px}.refresh{display:flex;align-items:center;gap:10px;margin:0}.refresh .muted{font-size:13px}
button{font:inherit;cursor:pointer;color:var(--text)}.primary{padding:7px 14px;border-radius:8px;border:1px solid var(--line2);background:var(--raised)}.primary:hover{border-color:var(--text3)}
.actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.run{margin:0}.notice{margin:12px 0 0;padding:8px 12px;border-radius:8px;font-size:14px;font-weight:600}
.health{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 4px}
.badge{display:inline-flex;gap:5px;align-items:center;padding:3px 10px;border-radius:999px;font-size:13px;font-weight:600;white-space:nowrap}.good{color:var(--good);background:var(--good-bg)}.warning{color:var(--warning);background:var(--warning-bg)}.critical{color:var(--critical);background:var(--critical-bg)}.neutral{color:var(--text2);background:var(--neutral-bg)}
nav{display:flex;gap:4px;margin:18px 0 0;border-bottom:1px solid var(--line);overflow-x:auto;position:sticky;top:0;z-index:4;background:var(--page)}
.px-books{display:none;flex-wrap:wrap;align-items:center;gap:6px;margin:10px 0 0}main:has(#picks:not([hidden])) .px-books,main:has(#favs:not([hidden])) .px-books,main:has(#value:not([hidden])) .px-books,main:has(#build:not([hidden])) .px-books{display:flex}
.px-books .muted{margin-right:4px}.px-book{padding:4px 11px;border-radius:999px;border:1px solid var(--line2);background:var(--surface);font-size:13px;font-weight:600;color:var(--text2)}.px-book[aria-pressed=true]{background:var(--text);color:var(--surface);border-color:var(--text)}.px-sep{width:1px;height:18px;background:var(--line2);margin:0 2px}main:has(#value:not([hidden])) .px-books :is([data-eu],.px-sep){display:none}
nav button{background:none;border:0;border-bottom:2px solid transparent;padding:10px 14px;font-weight:600;color:var(--text2);white-space:nowrap}nav button[aria-selected=true]{color:var(--text);border-bottom-color:var(--accent)}.tab-grp{display:flex;gap:2px;flex:none;margin:0 6px;padding:0 4px;border-radius:10px 10px 0 0;background:color-mix(in srgb,var(--tg) 11%,transparent);box-shadow:inset 0 3px 0 color-mix(in srgb,var(--tg) 55%,transparent)}.tg-market{--tg:#1f8a3c}.tg-clubs{--tg:#2a78d6}.tg-picks{--tg:#8250df}.tg-slip{--tg:#d96b26}.tab-grp button[aria-selected=true]{border-bottom-color:var(--tg);color:var(--text)}.tab-grp button:hover{color:var(--text)}
.panel-body{padding-top:18px}
.intro{color:var(--text2);margin:0 0 14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.info{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:50%;border:1px solid var(--line2);color:var(--text3);font-size:11px;font-weight:700;cursor:help;flex:none}
.slips{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:14px;align-items:start}
.slip{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px}
.slip-head{display:flex;align-items:center;gap:8px}.slip-head h3{margin:0;font-size:16px;color:var(--text)}
.risk{margin-left:auto;font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;white-space:nowrap}.risk.low{color:var(--good);background:var(--good-bg)}.risk.medium{color:var(--warning);background:var(--warning-bg)}.risk.high{color:var(--critical);background:var(--critical-bg)}
.hero{display:flex;align-items:baseline;gap:8px;margin:14px 0 0}.hero-value{font-size:34px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums}.hero-label{color:var(--text2);font-size:13px}.hero-sub{color:var(--text3);font-size:13px;margin-bottom:10px}
.legs{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}.legs>li{padding:10px 0;border-bottom:1px solid var(--line)}.legs>li:last-child{border-bottom:0}
.leg-row{display:flex;justify-content:space-between;gap:10px}
.pick{font-size:13px;font-weight:700;color:var(--accent)}.leg-match{font-weight:600;margin:1px 0}
.why-head{margin:8px 0 2px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:var(--text3)}
.check{list-style:none;margin:6px 0 0;padding:0;font-size:13px;color:var(--text2)}.check li{display:flex;gap:6px;margin:3px 0;align-items:baseline}.check .mark{flex:none;width:14px;text-align:center;font-weight:700}
.check .c-against{color:var(--critical)}.check .c-for .mark{color:var(--good)}.check .c-missing .mark{color:var(--warning)}.check a{color:var(--accent)}
.heat{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;padding:1px 6px;border-radius:4px}.heat.hot{color:var(--critical);background:var(--critical-bg)}.heat.cold{color:var(--accent);background:var(--neutral-bg)}
.slip.held{border-style:dashed}
.tag{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:var(--warning);background:var(--warning-bg);padding:1px 6px;border-radius:4px}
.leg-chance{text-align:right;font-weight:700;font-size:17px;font-variant-numeric:tabular-nums;display:flex;flex-direction:column;align-items:flex-end}.leg-chance .small{font-weight:400;white-space:nowrap}
details{margin-top:6px}summary{cursor:pointer;font-size:13px;color:var(--text2);width:max-content;max-width:100%}summary:hover{color:var(--text)}
.why{margin:6px 0 0;padding-left:18px;font-size:13px;color:var(--text2)}.why li{margin:3px 0}
.muted{color:var(--text3)}.small{font-size:12px}.nowrap{white-space:nowrap}
.toolbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-bottom:10px}
.filters{display:flex;flex-wrap:wrap;gap:6px}@media (max-width:600px){[data-pick]{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;padding-bottom:4px;-webkit-overflow-scrolling:touch}[data-pick]::-webkit-scrollbar{display:none}[data-pick] .filter{flex:none;white-space:nowrap}}.filter{padding:5px 11px;border-radius:999px;border:1px solid var(--line2);background:var(--surface);font-size:13px}.filter[aria-pressed=true]{background:var(--text);color:var(--surface);border-color:var(--text)}.filter.idle:not([aria-pressed=true]){color:var(--text3);border-style:dashed}
.toggle{font-size:13px;color:var(--text2);display:flex;gap:6px;align-items:center}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;color:var(--text2);margin:4px 0 0}.legend>span{white-space:nowrap}.legend>.legend-note{white-space:normal;flex-basis:100%}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
i.home,.split-bar .home{background:var(--home)}i.draw,.split-bar .draw{background:var(--draw)}i.away,.split-bar .away{background:var(--away)}
.day h3{color:var(--text);font-size:15px;margin:22px 0 6px}
.day-toggle{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:8px;width:100%;padding:8px 0;border-bottom:1px solid var(--line)}.day-toggle:focus-visible{outline:2px solid var(--text2);outline-offset:2px;border-radius:4px}
.day-arrow{width:0;height:0;border-left:6px solid currentColor;border-top:5px solid transparent;border-bottom:5px solid transparent;transform:rotate(90deg);transition:transform .15s}.day.shut .day-arrow{transform:none}
.day-n{margin-left:auto;color:var(--text3);font-size:12px;font-weight:400}.day.shut>:not(h3){display:none}.day.shut h3{margin-bottom:0}
.day:not(.shut)>h3{position:sticky;top:var(--nav-h,44px);z-index:3;background:var(--page)}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}th{text-align:left;color:var(--text3);font-weight:500;font-size:12px;text-transform:uppercase;letter-spacing:.03em}th,td{padding:9px 12px 9px 0;border-bottom:1px solid var(--line);vertical-align:middle}tbody tr:last-child td{border-bottom:0}.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.matches .time{font-variant-numeric:tabular-nums;color:var(--text2);width:48px}.match{min-width:200px}.team{font-weight:600}
.extra{display:none}.wide .extra{display:table-cell}
.split{width:128px}.split-bar{display:flex;gap:2px;height:6px;margin-bottom:4px}.split-bar span{border-radius:2px;min-width:2px}
.leagues-head{margin-bottom:10px}.leagues-head p{margin:0}.leagues-title{font-weight:600}.leagues{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px;margin-bottom:18px}.league{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 12px;display:grid;gap:5px;justify-items:start}.league-name{font-weight:600;font-size:14px}.league{min-width:0}.league .badge{white-space:normal;max-width:100%;border-radius:10px}
.crest{display:inline-block;width:18px;height:18px;object-fit:contain;vertical-align:-4px;margin-right:6px;flex:none}.leg-match .crest{width:16px;height:16px;margin-right:4px;vertical-align:-3px}.filter .crest{width:16px;height:16px;margin-right:5px;vertical-align:-3px}.league-name{display:flex;align-items:center}.league-name .crest{width:20px;height:20px}
.forms{display:flex;align-items:center;gap:8px;margin-top:4px;flex-wrap:wrap}.form{display:inline-flex;gap:3px}.form i{width:16px;height:16px;border-radius:50%;display:inline-grid;place-items:center;font-size:10px;font-style:normal;font-weight:700;color:#fff;line-height:1}.form i.now{box-shadow:0 0 0 2px var(--surface),0 0 0 3.5px var(--text2)}.form .w{background:var(--win)}.form .l{background:var(--loss)}.form .d{background:var(--drawn)}
.triple{font-variant-numeric:tabular-nums;color:var(--text3);font-size:13px;white-space:nowrap}.triple b{color:var(--text);font-weight:700}
.chip{display:inline-block;font-size:12px;font-weight:600;padding:2px 8px;border-radius:6px;background:var(--neutral-bg);color:var(--text2);white-space:nowrap}
.foot{color:var(--text3);font-size:12px;margin:14px 0 0}
.empty{color:var(--text2);background:var(--surface);border:1px dashed var(--line2);border-radius:10px;padding:16px;margin:8px 0}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px;min-width:0}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,460px),1fr));gap:14px}
.stats{display:flex;flex-wrap:wrap;gap:12px;margin-bottom:14px}.stat{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 16px;min-width:130px}.stat-value{font-size:24px;font-weight:700;font-variant-numeric:tabular-nums}.stat-label{color:var(--text3);font-size:13px}
.results{display:grid;gap:28px}.results>div{min-width:0}.results figure{max-width:880px}.few{color:var(--text3);font-size:12px}
a{color:inherit}figure{margin:0 0 14px}svg{display:block;width:100%;height:auto}.grid{stroke:var(--line);stroke-width:1}.grid.strong{stroke:var(--line2)}.tick{fill:var(--text3);font-size:12px}.end{fill:var(--text);font-size:13px;font-weight:600}.line{fill:none;stroke:var(--series);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}.dot{fill:var(--series);stroke:var(--surface);stroke-width:2}.hit{fill:transparent;outline:none}.hit:hover,.hit:focus{fill:color-mix(in srgb,var(--series) 15%,transparent)}
.panels{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}.panels figure{margin:0}figcaption{font-size:13px;font-weight:600}
.meters{display:grid;gap:14px}.meter-head{display:flex;justify-content:space-between;gap:8px;font-size:14px;margin-bottom:5px}.track{position:relative;height:8px;background:var(--neutral-bg);border-radius:4px}.fill{height:100%;background:var(--series);border-radius:4px}.stop{position:absolute;top:-3px;width:2px;height:14px;background:var(--text)}
.bars{display:grid;gap:6px}.bar{display:grid;grid-template-columns:minmax(90px,160px) 1fr 70px;gap:10px;align-items:center;font-size:13px}.bar-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bar-track{display:block}.bar-fill{display:block;height:8px;background:var(--series);border-radius:0 4px 4px 0}.bar-value{text-align:right;font-variant-numeric:tabular-nums;color:var(--text2)}
[tabindex]:focus-visible,button:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;margin:0}
#tip{position:fixed;z-index:5;max-width:min(300px,calc(100vw - 16px));box-sizing:border-box;box-shadow:0 4px 14px rgb(0 0 0/.18);padding:7px 10px;border-radius:8px;background:var(--text);color:var(--surface);font-size:13px;line-height:1.4;pointer-events:none;display:none}
#tip::before{content:"";position:absolute;left:var(--ax,50%);width:10px;height:10px;margin-left:-5px;background:inherit;transform:rotate(45deg)}#tip.below::before{top:-5px}#tip.above::before{bottom:-5px}
.tip-on.info,.info:hover{border-color:var(--text);color:var(--text);background:var(--neutral-bg)}
@media (max-width:600px){.results figure{overflow-x:auto}.results figure svg{min-width:560px}main{padding:16px 16px 56px}.hero-value{font-size:30px}th,td{padding-right:10px}.split{width:104px}}
`;

/** Tooltips, the league filters and the day folds: everything the page script does that a tab needs on its own (the public site). */
export const COMMON_SCRIPT = `
const tip=document.getElementById("tip");
// The tip sits right under (or, without room, over) the thing it explains, its arrow pointing at it.
let tipOn=null;
const show=(target)=>{if(tipOn===target)return;tipOn?.classList.remove("tip-on");tipOn=target;target.classList.add("tip-on");tip.textContent=target.dataset.tip;tip.style.display="block";const box=target.getBoundingClientRect(),w=tip.offsetWidth,h=tip.offsetHeight,mid=box.left+box.width/2,left=Math.max(8,Math.min(mid-w/2,innerWidth-w-8)),below=box.bottom+h+12<=innerHeight||box.top-h-12<0;tip.className=below?"below":"above";tip.style.left=left+"px";tip.style.top=(below?box.bottom+10:box.top-h-10)+"px";tip.style.setProperty("--ax",Math.max(12,Math.min(mid-left,w-12))+"px")};
const hide=()=>{tipOn?.classList.remove("tip-on");tipOn=null;tip.style.display="none"};
document.addEventListener("mouseover",(event)=>{const target=event.target.closest?.("[data-tip]");target?show(target):hide()});
document.addEventListener("focusin",(event)=>{const target=event.target.closest?.("[data-tip]");if(target)show(target)});
document.addEventListener("focusout",hide);
addEventListener("scroll",hide,{passive:true});
// League chips ([data-pick]): All, or as many leagues as you like; each list's choice kept on this device.
// A change tells the page with an "si-pick" event carrying the chosen leagues (empty: all of them);
// a chip group with data-target hides that list's rows of the other leagues itself.
(()=>{
  const key=(g)=>"si-pick:"+g.dataset.pick;
  const chips=(g)=>[...g.querySelectorAll("[data-league]")].filter((b)=>b.dataset.league!=="all");
  const paint=(g,set)=>{let any=false;for(const b of chips(g)){const on=set.has(b.dataset.league);any||=on;b.setAttribute("aria-pressed",String(on))}const all=g.querySelector('[data-league="all"]');if(all)all.setAttribute("aria-pressed",String(!any))};
  const chosen=(g)=>new Set(chips(g).filter((b)=>b.getAttribute("aria-pressed")==="true").map((b)=>b.dataset.league));
  const rows=(id,set)=>{const box=document.getElementById(id);if(!box)return;box.querySelectorAll("tr[data-league]").forEach((row)=>{row.hidden=set.size>0&&!set.has(row.dataset.league)});box.querySelectorAll(".day").forEach((day)=>{day.hidden=!day.querySelector("tr[data-league]:not([hidden])")})};
  const tell=(g)=>{const set=chosen(g);if(g.dataset.target)rows(g.dataset.target,set);g.dispatchEvent(new CustomEvent("si-pick",{bubbles:true,detail:set}))};
  document.addEventListener("click",(event)=>{const b=event.target.closest?.("[data-pick] [data-league]");if(!b)return;const g=b.closest("[data-pick]");const set=chosen(g);
    if(b.dataset.league==="all")set.clear();else if(set.has(b.dataset.league))set.delete(b.dataset.league);else set.add(b.dataset.league);
    paint(g,set);try{localStorage.setItem(key(g),JSON.stringify([...set]))}catch{}tell(g)});
  const saved=(g)=>{try{return new Set(JSON.parse(localStorage.getItem(key(g)))||[])}catch{return new Set()}};
  window.SI_PICK={saved,paint};
  for(const g of document.querySelectorAll("[data-pick]"))if(chips(g).length){paint(g,saved(g));tell(g)}
})();
// Every list of games folds by date: the first day open, the rest shut, each choice kept on this device.
(()=>{
  const KEY="days-open";let saved={};try{saved=JSON.parse(localStorage.getItem(KEY))||{}}catch{}
  const save=()=>{const today=new Date().toISOString().slice(0,10);for(const k of Object.keys(saved))if(k.slice(-10)<today)delete saved[k];try{localStorage.setItem(KEY,JSON.stringify(saved))}catch{}};
  const where=(d)=>{const p=d.parentElement.closest("[id]");return (p?p.id:"")+"|"+(d.dataset.day||"")};
  const UNITS=[[".val-row","value bet"],[".fav-pick","pick"],["[data-kick]:not([hidden])","game"],[".bs-game","game"],["table.matches>tbody>tr:not([hidden])","game"]];
  const label=(d)=>{if(d.dataset.count){const n=+d.dataset.count,w=d.dataset.unit||"game";return n+" "+w+(n===1?"":"s")}for(const [sel,word] of UNITS){const n=d.querySelectorAll(sel).length;if(n)return n+" "+word+(n===1?"":"s")}return ""};
  const set=(d,open)=>{d.classList.toggle("shut",!open);const b=d.querySelector(":scope>h3>.day-toggle");if(b)b.setAttribute("aria-expanded",String(open))};
  const recount=()=>{for(const d of document.querySelectorAll(".day[data-fold]")){const n=d.querySelector(":scope>h3 .day-n");if(n&&n.textContent!==label(d))n.textContent=label(d)}};
  // Open by default: today, or the next day with games; on a list of past days only, the latest.
  const pick=(list)=>{const days=[...list.children].filter((x)=>x.classList.contains("day"));const today=new Date().toISOString().slice(0,10);
    return days.find((x)=>(x.dataset.day||"")>=today)||days[days.length-1]};
  const ready=()=>{for(const d of document.querySelectorAll(".day:not([data-fold])")){const h=d.querySelector(":scope>h3");if(!h)continue;d.dataset.fold="1";
    h.innerHTML='<button type="button" class="day-toggle" aria-expanded="true"><span class="day-arrow" aria-hidden="true"></span><span>'+h.innerHTML+'</span><span class="day-n"></span></button>';
    const k=where(d);set(d,k in saved?saved[k]:d===pick(d.parentElement))}recount()};
  // An open day's heading stays pinned under the tab bar while its games scroll by (CSS), so it can be shut from anywhere.
  const nav=document.querySelector("nav");const navH=()=>(nav?nav.getBoundingClientRect().height:0);
  const pin=()=>document.documentElement.style.setProperty("--nav-h",navH()+"px");pin();addEventListener("resize",pin);
  document.addEventListener("click",(ev)=>{const b=ev.target.closest&&ev.target.closest(".day-toggle");if(!b)return;const d=b.closest(".day");const open=d.classList.contains("shut");set(d,open);saved[where(d)]=open;save();
    // Shut from far down: bring its heading back under the tab bar instead of leaving the reader further down the page.
    if(!open){const top=d.getBoundingClientRect().top;if(top<navH())scrollBy(0,top-navH())}});
  document.addEventListener("change",()=>setTimeout(recount));document.addEventListener("click",()=>setTimeout(recount));
  ready();new MutationObserver(ready).observe(document.body,{childList:true,subtree:true});
})();
const more=document.getElementById("more");
if(more)more.addEventListener("change",()=>document.getElementById("predictions").classList.toggle("wide",more.checked));
`;

const SCRIPT = `
document.querySelectorAll("[data-confirm]").forEach((button)=>button.closest("form").addEventListener("submit",(event)=>{if(!confirm(button.dataset.confirm))event.preventDefault()}));
const notices={started:"Daily run started. It takes about 10 minutes; press Refresh afterwards.",busy:"A run is already going or queued, so none was started.","too-soon":"A run was started in the last 10 minutes, so none was started.",failed:"The run could not be started. The terminal or log has the reason.",unconfigured:"Running from here is not set up."};
const state=new URLSearchParams(location.search).get("run");
if(state&&notices[state]){const notice=document.getElementById("run-notice");notice.textContent=notices[state];notice.hidden=false;notice.className="notice "+(state==="started"?"good":"warning");history.replaceState(null,"",location.pathname)}
const remember=(id)=>{try{localStorage.setItem("tab",id)}catch{}};
const tabs=[...document.querySelectorAll("[role=tab][data-panel]")];
const open=(id)=>{tabs.forEach((tab)=>{const on=tab.dataset.panel===id;tab.setAttribute("aria-selected",on);document.getElementById(tab.dataset.panel).hidden=!on});remember(id)};
tabs.forEach((tab)=>tab.addEventListener("click",()=>open(tab.dataset.panel)));
// Always opens on Matchday, the first tab (the owner's choice, 14 Dec), not the tab used last.
open(tabs[0].dataset.panel);
${COMMON_SCRIPT}
`;

/** The saved theme, applied before the page draws so it never flashes the other one; Auto follows the device. */
const THEME_KEY = "sports-intel:theme";
const THEME_HEAD = `<script>try{const t=localStorage.getItem("${THEME_KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch{}</script>`;
const THEME_SWITCH = `<div class="theme" role="group" aria-label="Theme">${[["auto", "Auto", "Follow this device's setting"], ["light", "Light", ""], ["dark", "Dark", ""]].map(([k, t, tip]) => `<button type="button" data-theme-set="${k}"${tip ? ` title="${tip}"` : ""} aria-pressed="false">${t}</button>`).join("")}</div>
<script>(()=>{const root=document.documentElement;const mark=()=>{const now=root.dataset.theme||"auto";for(const b of document.querySelectorAll("[data-theme-set]"))b.setAttribute("aria-pressed",String(b.dataset.themeSet===now))};
document.addEventListener("click",(e)=>{const b=e.target.closest&&e.target.closest("[data-theme-set]");if(!b)return;const k=b.dataset.themeSet;if(k==="auto")delete root.dataset.theme;else root.dataset.theme=k;try{if(k==="auto")localStorage.removeItem("${THEME_KEY}");else localStorage.setItem("${THEME_KEY}",k)}catch{}mark()});mark()})();</script>`;
/** Tabs that belong together share a tinted block in the tab bar (the owner's grouping, 14 Dec). */
const TAB_GROUPS: Record<string, string> = { odds: "market", predictions: "market", performance: "market", value: "market", leagues: "clubs", teams: "clubs", top: "clubs", analyst: "picks", picks: "picks", favs: "picks", slips: "picks", build: "slip", mybets: "slip", follow: "slip" };
/** The tab bar: consecutive tabs of one group inside one block. */
function tabBar() {
  let html = "", open: string | null = null;
  for (const [id, label] of TABS) {
    const g = TAB_GROUPS[id] ?? null;
    if (g !== open) { if (open) html += "</span>"; if (g) html += `<span class="tab-grp tg-${g}" role="presentation">`; open = g; }
    html += `<button type="button" role="tab" data-panel="${id}" aria-controls="${id}">${label}</button>`;
  }
  return open ? `${html}</span>` : html;
}
const TABS = [["scores", "Matchday"], ["odds", "Odds"], ["predictions", "Predictions"], ["performance", "Model Performance"], ["value", "Value"], ["leagues", "Leagues"], ["teams", "Teams"], ["top", "Top 3"], ["analyst", "Analyst"], ["picks", "Picks"], ["favs", "Favourites"], ["slips", "Model slips"], ["build", "Build a slip"], ["mybets", "My Slips"], ["follow", "Following"], ["results", "Simulation"], ["system", "System"]] as const;

/** A snapshot is the page saved by the daily run for LeagueCred's admin page, which cannot refresh it. */
/**
 * runAction is where the Run now button posts: this machine's /run, or LeagueCred's own route
 * for the saved copy. The button asks first, because a run spends odds credits. liveAction is
 * where Build a slip's Check my slip button asks for the slip's games as they are now; LeagueCred's
 * route answers for the saved copy, and without one the tab uses the morning's numbers.
 */
/** Each board game's last meetings and records against similar sides by game id, for tabs drawn from other files (the Analyst). */
function meetingsById(weekly: Weekly | null): Record<string, { h2h?: Meeting[]; sim?: Similar }> {
  return Object.fromEntries((weekly?.board?.games ?? []).filter((g) => g.tech?.h2h?.length || g.tech?.sim).map((g) => [g.id, { h2h: g.tech!.h2h, sim: g.tech!.sim }]));
}
export function renderDashboard(data: Dashboard, { v5 = null as V5Data | null, v4 = null as V4Data | null, snapshot = false, runAction = "/run", liveAction = null as string | null, betAction = null as string | null, slipAction = null as string | null, followAction = null as string | null, weekly = null as Weekly | null, review = null as Review | null, myBets = null as MyBets | null, books = null as Books | null, exchanges = null as Exchanges | null, usPredictions = null as UsPredictions | null, footballPredictions = null as FootballPredictions | null, valueRecord = null as ValueRecord | null, press = null as Press | null, analyst = null as Analyst | null, bettors = null as Ledger | null, settingsAction = null as string | null, scoresAction = null as string | null, matchesAction = null as string | null, matchAction = null as string | null, newsAction = null as string | null, leaguesAction = null as string | null, teamAction = null as string | null, broadcasters = null as Broadcasters | null, coaches = null as Coaches | null, usAnalyst = null as UsAnalyst | null } = {}) {
  const panels: Record<(typeof TABS)[number][0], string> = {
    performance: renderPerformance(v4),
    picks: renderWeekly(weekly, review, v4),
    analyst: renderAnalyst(analyst, meetingsById(weekly), usAnalyst, weekly?.board?.games ?? [], weekly?.board?.resting, null, v4),
    favs: renderFavourites(weekly),
    value: renderValue(weekly, valueRecord, books),
    build: renderBuilder(weekly, review, liveAction, betAction, books, exchanges, slipAction, press, analyst, followAction, usAnalyst, null, null, null, v4),
    mybets: renderMyBets(myBets),
    slips: slips(data, weekly?.board?.games ?? []),
    follow: renderFollowing(),
    predictions: predictions(data, footballPredictions, weekly?.board?.resting, null, v4) + renderUsPredictions(usPredictions),
    results: `${renderBettors(bettors, settingsAction)}<div class="bt-forecast">${forecasting(data)}</div>`,
    system: system(data),
    scores: renderScores(!!(matchesAction && matchAction), broadcasters, coaches, v4),
    odds: renderOddsCompare(books, data.loadedAt),
    leagues: renderLeagues(leaguesAction),
    teams: renderTeams(teamAction, leaguesAction),
    top: renderTop(leaguesAction, teamAction),
  };
  let builderScript = BUILDER_SCRIPT;
  if (v5) {
    try {
      const additions = panelsV5(v5, v4);
      builderScript = privateBuilder(BUILDER_SCRIPT, v5);
      for (const id of Object.keys(panels) as Array<keyof typeof panels>) {
        if (additions[id]) panels[id] = additions[id] + panels[id];
      }
    } catch { console.warn("Skipped optional V5 panels."); }
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sports Intel</title>${THEME_HEAD}<style>${STYLE}${FLAG_STYLE}${WEEKLY_STYLE}${BUILDER_STYLE}${MY_BETS_STYLE}${US_PREDICTIONS_STYLE}${ANALYST_STYLE}${BETTORS_STYLE}${LIVE_SCORES_STYLE}${FOLLOW_STYLE}${SCORES_STYLE}${ODDS_COMPARE_STYLE}${CLUBS_STYLE}</style></head><body><main${scoresAction ? ` data-scores="${e(scoresAction)}"` : ""}${matchesAction && matchAction ? ` data-matches="${e(matchesAction)}" data-match="${e(matchAction)}"${newsAction ? ` data-news="${e(newsAction)}"` : ""}` : ""}>
    <header><div><h1>Sports Intel</h1><div class="sub">Private · simulated only · not a recommendation</div></div>
      <div class="actions">${THEME_SWITCH}<form class="run" method="post" action="${e(runAction)}"><button class="primary" type="submit" data-confirm="Start a daily collection run now? It spends about 10 of this month's odds credits and some database transfer. It does not replace the scheduled run.">Run now</button></form>
      ${snapshot ? `<div class="refresh"><span class="muted" tabindex="0" data-tip="Saved by the daily run. Slips use matches not yet started at this time.">Built ${at(data.loadedAt, "full")}</span> <span class="muted small" data-zone>Times in UTC</span></div>` : `<form class="refresh" method="post" action="/refresh"><span class="muted">Updated ${e(clock(data.loadedAt))} UTC</span><button class="primary" type="submit">Refresh</button></form>`}</div></header>
    <p id="run-notice" class="notice" hidden></p>
    ${health(data)}
    <nav role="tablist">${tabBar()}</nav>
    <div class="px-books" id="px-books" role="group" aria-label="Prices from"></div>
    ${TABS.map(([id]) => `<section class="panel-body" id="${id}" role="tabpanel">${panels[id]}</section>`).join("")}
  </main><div id="tip" role="status"></div><script>${SPORT_NAMES_SCRIPT}${LOCAL_SCRIPT}${SCRIPT}${WEEKLY_SCRIPT}${US_PREDICTIONS_SCRIPT}${ANALYST_SCRIPT}${BETTORS_SCRIPT}${LIVE_SCORES_SCRIPT}${ODDS_COMPARE_SCRIPT}</script><script>${builderScript}</script><script>${CLUBS_SCRIPT}</script><script>${SCORES_SCRIPT}</script></body></html>`;
}

/** The Picks tab alone, for a look before the database is reachable: research/weekly.py output only. */
export function renderPicksPage(weekly: Weekly | null, review: Review | null = null, liveAction: string | null = null, myBets: MyBets | null = null, books: Books | null = null, exchanges: Exchanges | null = null, press: Press | null = null, analyst: Analyst | null = null) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sports Intel picks</title>${THEME_HEAD}<style>${STYLE}${FLAG_STYLE}${WEEKLY_STYLE}${BUILDER_STYLE}${MY_BETS_STYLE}${ANALYST_STYLE}</style></head><body><main>
    <header><div><h1>Sports Intel</h1><div class="sub">Private · simulated only · not a recommendation</div></div><div class="actions">${THEME_SWITCH}</div></header>
    <nav role="tablist"><button type="button" role="tab" data-panel="analyst" aria-controls="analyst">Analyst</button><button type="button" role="tab" data-panel="picks" aria-controls="picks">Picks</button><button type="button" role="tab" data-panel="favs" aria-controls="favs">Favourites</button><button type="button" role="tab" data-panel="value" aria-controls="value">Value</button><button type="button" role="tab" data-panel="build" aria-controls="build">Build a slip</button><button type="button" role="tab" data-panel="mybets" aria-controls="mybets">My Slips</button></nav>
    <div class="px-books" id="px-books" role="group" aria-label="Prices from"></div>
    <section class="panel-body" id="picks" role="tabpanel">${renderWeekly(weekly, review)}</section>
    <section class="panel-body" id="analyst" role="tabpanel">${renderAnalyst(analyst, meetingsById(weekly))}</section>
    <section class="panel-body" id="favs" role="tabpanel">${renderFavourites(weekly)}</section>
    <section class="panel-body" id="value" role="tabpanel">${renderValue(weekly, null, books)}</section>
    <section class="panel-body" id="build" role="tabpanel">${renderBuilder(weekly, review, liveAction, null, books, exchanges, null, press, analyst)}</section>
    <section class="panel-body" id="mybets" role="tabpanel">${renderMyBets(myBets)}</section>
  </main><div id="tip" role="status"></div><script>${SPORT_NAMES_SCRIPT}${LOCAL_SCRIPT}${SCRIPT}${WEEKLY_SCRIPT}${ANALYST_SCRIPT}</script><script>${BUILDER_SCRIPT}</script></body></html>`;
}

/**
 * The research tabs as the public site (ScoreVane) shows them: one HTML part per tab, plus the shared
 * style and scripts, drawn from the same data and renderers as the private page. What differs:
 * - no crest or logo images (the site shows none), no exchange prices (their terms are not settled
 *   for public display), and no private parts (run controls, Simulation, System);
 * - the slip, placed bets and follows go to the site's own per-user routes (actions);
 * - the tabs that put legs on a slip need Build a slip's data and floating slip on their page, so
 *   the site sends that part with them (SITE_SLIP_TABS).
 */
export const SITE_TABS = ["predictions", "performance", "odds", "value", "picks", "analyst", "favs", "slips", "build", "mybets", "follow"] as const;
export type SiteTab = (typeof SITE_TABS)[number];
export const SITE_SLIP_TABS: readonly SiteTab[] = ["value", "picks", "analyst", "favs", "slips", "build"];
export type SiteActions = { live: string; bets: string; slip: string; follows: string; share?: string; leagues?: string };
export type SiteInput = {
  v5?: V5Data | null;
  v4?: V4Data | null;
  weekly: Weekly | null; review: Review | null; books: Books | null; usPredictions: UsPredictions | null; footballPredictions: FootballPredictions | null;
  valueRecord: ValueRecord | null; press: Press | null; analyst: Analyst | null; usAnalyst: UsAnalyst | null; myBets: MyBets | null; actions: SiteActions;
};
/** Every image tag goes: crests and logos are trademarks the public site does not show. */
export const withoutImages = (html: string) => html
  .replace(/<img class="crest" data-flag="([^"]+)"[^>]*>/g, '<span class="crest flag-crest" aria-hidden="true">$1</span>')
  .replace(/<img\b[^>]*>/gi, "");

export function renderSiteSections(data: Dashboard, input: SiteInput) {
  const { weekly, review, books, analyst, usAnalyst, press, actions, v4 = null } = input;
  const games = weekly?.board?.games ?? [];
  const tabs: Record<SiteTab, string> = {
    predictions: predictions(data, input.footballPredictions, weekly?.board?.resting, actions.leagues ?? null, v4) + renderUsPredictions(input.usPredictions),
    odds: renderOddsCompare(books, data.loadedAt),
    value: renderValue(weekly, input.valueRecord, books),
    performance: renderPerformance(v4),
    picks: renderWeekly(weekly, review, v4),
    analyst: renderAnalyst(analyst, meetingsById(weekly), usAnalyst, games, weekly?.board?.resting, actions.leagues ?? null, v4),
    favs: renderFavourites(weekly),
    slips: slips(data, games),
    build: renderBuilder(weekly, review, actions.live, actions.bets, books, null, actions.slip, press, analyst, actions.follows, usAnalyst, PUBLIC_PLACE_BOOKS, actions.share ?? null, actions.leagues ?? null, v4),
    mybets: renderMyBets(input.myBets),
    follow: renderFollowing(),
  };
  return {
    builtAt: data.loadedAt.toISOString(),
    tabs: Object.fromEntries(SITE_TABS.map((tab) => [tab, withoutImages(tabs[tab])])) as Record<SiteTab, string>,
    style: `${STYLE}${FLAG_STYLE}${WEEKLY_STYLE}${BUILDER_STYLE}${MY_BETS_STYLE}${US_PREDICTIONS_STYLE}${ANALYST_STYLE}${LIVE_SCORES_STYLE}${FOLLOW_STYLE}${ODDS_COMPARE_STYLE}`,
    // Two scripts, as on the private page: the builder declares names the others also use.
    scripts: [`${SPORT_NAMES_SCRIPT}${LOCAL_SCRIPT}${COMMON_SCRIPT}${WEEKLY_SCRIPT}${US_PREDICTIONS_SCRIPT}${ANALYST_SCRIPT}${LIVE_SCORES_SCRIPT}${ODDS_COMPARE_SCRIPT}`, BUILDER_SCRIPT],
  };
}
