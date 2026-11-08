import { BETS_FOR_TWO_PERCENT } from "../paper/report.js";
import { LIMITS } from "../reports/budget.js";
import { MONTHLY_CREDIT_CEILING } from "../sources/odds/theoddsapi.js";
import { MIN_SAMPLE } from "../forward/report.js";
import type { Dashboard, Run } from "./data.js";

const NAMES: Record<string, string> = { market: "Market", lightgbm: "LightGBM", elo: "Elo", dixon_coles: "Dixon-Coles" };
const SCHEDULED_SLOT = { hour: 5, minute: 17 };

export const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
const e = escapeHtml;
const pct = (value: number, digits = 1) => `${(value * 100).toFixed(digits)}%`;
const money = (value: number) => `${value < 0 ? "-" : ""}$${Math.abs(value).toFixed(2)}`;
const utc = (value: Date | string) => `${new Date(value).toISOString().slice(0, 16).replace("T", " ")}`;
const mb = (bytes: number) => (bytes / 1_048_576).toFixed(bytes < 10_485_760 ? 2 : 0);

type Tone = "good" | "warning" | "critical" | "neutral";
const ICONS: Record<Tone, string> = { good: "✓", warning: "!", critical: "✕", neutral: "•" };
const badge = (tone: Tone, label: string) => `<span class="badge ${tone}"><span aria-hidden="true">${ICONS[tone]}</span> ${e(label)}</span>`;

function tile(label: string, value: string, note: string, tone: Tone = "neutral") {
  return `<div class="tile"><div class="label">${e(label)}</div><div class="value">${badge(tone, value)}</div><div class="note">${note}</div></div>`;
}

const empty = (message: string) => `<p class="empty">${e(message)}</p>`;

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

function statusTiles(data: Dashboard) {
  const { runs, ledger, paper, bets, forecasts, forward } = data;
  const scheduled = runs?.find((run) => run.event === "schedule");
  const paused = paper.pause?.status === "paused";
  const settledBets = bets.filter((bet) => bet.profit !== null).length;
  return `<section class="tiles" aria-label="Current state">
    ${tile("Latest scheduled run", !runs ? "Unknown" : scheduled ? (scheduled.status === "completed" ? scheduled.conclusion : scheduled.status) : "None yet", runs ? (scheduled ? `Started ${e(utc(scheduled.startedAt))} UTC. ${e(lateness(scheduled) ?? "")}` : "GitHub has not fired the schedule.") : "The gh command is unavailable.", !runs ? "warning" : scheduled ? runTone(scheduled) : "warning")}
    ${tile("Sealed records", ledger.verified ? "Verified" : "CHANGED", ledger.verified ? `${ledger.forecasts} forecasts, ${ledger.bets} bets and ${ledger.oddsRows.toLocaleString("en-US")} odds rows match the baseline.` : e(ledger.message), ledger.verified ? "good" : "critical")}
    ${tile("New paper bets", paused ? "Paused" : "NOT PAUSED", paused && paper.pause ? `Since ${e(utc(paper.pause.recorded_at))} UTC.` : "The study should be paused.", paused ? "good" : "critical")}
    ${tile("Settled", `${settledBets} of ${bets.length} bets`, `${forecasts.settled} of ${forward.totals?.fixtures ?? 0} matches scored against the market.`)}
  </section>`;
}

function runsTable(runs: Dashboard["runs"]) {
  if (!runs) return empty("The gh command is unavailable, so run history cannot be shown.");
  if (runs.length === 0) return empty("No runs yet.");
  return `<div class="scroll"><table><thead><tr><th>Actual start (UTC)</th><th>Trigger</th><th>Result</th><th class="n">Minutes</th><th>Timing</th><th>Commit</th></tr></thead><tbody>
    ${runs.map((run) => `<tr><td class="nowrap"><a href="${e(run.url)}">${e(utc(run.startedAt))}</a></td><td>${e(run.event === "schedule" ? "Scheduled" : "Manual")}</td><td>${badge(runTone(run), run.status === "completed" ? run.conclusion : run.status)}</td>
      <td class="n">${((new Date(run.updatedAt).getTime() - new Date(run.startedAt).getTime()) / 60_000).toFixed(1)}</td><td class="nowrap">${e(lateness(run) ?? "")}</td><td><code>${e(run.headSha.slice(0, 7))}</code></td></tr>`).join("")}
  </tbody></table></div>`;
}

const SIDES = ["home", "draw", "away"] as const;
const OUTCOMES: Record<string, string> = { home: "Home win", draw: "Draw", away: "Away win" };

/** Home, draw and away as whole percentages, with the likeliest in bold. */
export function triple(chances: Record<(typeof SIDES)[number], number> | null, who: string) {
  if (!chances) return `<span class="few">none</span>`;
  const top = SIDES.reduce((best, side) => (chances[side] > chances[best] ? side : best));
  const text = SIDES.map((side) => (side === top ? `<b>${Math.round(chances[side] * 100)}</b>` : `${Math.round(chances[side] * 100)}`)).join(" · ");
  return `<span class="triple" tabindex="0" data-tip="${e(`${who}: home ${pct(chances.home)}, draw ${pct(chances.draw)}, away ${pct(chances.away)}`)}">${text}</span>`;
}

type Match = Dashboard["predictions"][number];
type SlipPick = (typeof SIDES)[number] | "over" | "home-draw" | "draw-away" | "home-away";
type Leg = { match: Match; side: SlipPick; model: number; market: number | null };
type Slip = { title: string; rule: string; legs: Leg[] };
const PICKS: Record<SlipPick, string> = { home: "Home win", draw: "Draw", away: "Away win", over: "Over 2.5 goals", "home-draw": "Home win or draw", "draw-away": "Away win or draw", "home-away": "Either team wins" };
const DOUBLES = [["home-draw", "home", "draw"], ["draw-away", "draw", "away"], ["home-away", "home", "away"]] as const;

/** Every outcome LightGBM priced for a match that has not kicked off, beside the market's chance. */
function outcomes(matches: readonly Match[], now: Date) {
  return matches.filter((match) => match.kickoff && match.kickoff > now && match.lightgbm).flatMap((match) =>
    SIDES.map((side): Leg => ({ match, side, model: match.lightgbm![side]!, market: match.market?.probabilities[side] ?? null })));
}

/** Two outcomes of one match together, as bookmakers' double chance. */
function doubles(legs: readonly Leg[]) {
  return [...Map.groupBy(legs, (leg) => leg.match.key).values()].flatMap((group) => DOUBLES.map(([side, a, b]): Leg => {
    const [first, second] = [group.find((leg) => leg.side === a)!, group.find((leg) => leg.side === b)!];
    return { match: first.match, side, model: first.model + second.model, market: first.market === null ? null : first.market + second.market! };
  }));
}

const likeliest = (legs: readonly Leg[]) => [...Map.groupBy(legs, (leg) => leg.match.key).values()].map((group) => group.reduce((best, leg) => (leg.model > best.model ? leg : best)));
const take = (legs: Leg[], count: number) => legs.slice(0, count);

/** Fixed rules over the frozen forecasts. Nothing here is stored, and none of it is tested. */
export function bettingSlips(matches: readonly Match[], now: Date): Slip[] {
  const all = outcomes(matches, now);
  const top = likeliest(all);
  const edge = (leg: Leg) => leg.model - (leg.market ?? Infinity);
  const priced = all.filter((leg) => leg.market !== null);
  // One leg per match, keeping the first, which the caller has sorted best first.
  const unique = (legs: Leg[]) => legs.filter((leg, index) => legs.findIndex((other) => other.match.key === leg.match.key) === index);
  const goals = matches.filter((match) => match.kickoff && match.kickoff > now && match.over25 !== null)
    .map((match): Leg => ({ match, side: "over", model: match.over25!, market: null })).sort((a, b) => b.model - a.model);
  return [
    { title: "1. Safest", rule: "The three double chances LightGBM is surest of: one team wins or it is a draw.", legs: take(likeliest(doubles(all)).sort((a, b) => b.model - a.model), 3) },
    { title: "2. A bit risky", rule: "The three straight results LightGBM is surest of.", legs: take(top.sort((a, b) => b.model - a.model), 3) },
    { title: "3. Ambitious", rule: "Three outcomes the market gives under 40% where LightGBM is most above the market.", legs: take(unique(priced.filter((leg) => leg.market! < 0.4 && edge(leg) > 0).sort((a, b) => edge(b) - edge(a))), 3) },
    { title: "4. Model against market", rule: "Three outcomes where LightGBM is furthest above the market, at any price.", legs: take(unique(priced.filter((leg) => edge(leg) > 0).sort((a, b) => edge(b) - edge(a))), 3) },
    { title: "5. Goals", rule: "Three matches LightGBM most expects to have over 2.5 goals. No market price is held for this.", legs: take(goals, 3) },
  ];
}

const product = (values: readonly number[]) => values.reduce((total, value) => total * value, 1);

function slipCard(slip: Slip) {
  if (slip.legs.length < 2) return `<div class="slip"><h3>${e(slip.title)}</h3><p class="note">${e(slip.rule)}</p>${empty("Not enough upcoming matches fit this rule.")}</div>`;
  const chance = product(slip.legs.map((leg) => leg.model));
  const priced = slip.legs.every((leg) => leg.market !== null);
  const market = priced ? product(slip.legs.map((leg) => leg.market!)) : null;
  return `<div class="slip"><h3>${e(slip.title)}</h3><p class="note">${e(slip.rule)}</p><ol>
    ${slip.legs.map((leg) => `<li><span class="leg">${e(PICKS[leg.side])}</span> <span class="few">${e(utc(leg.match.kickoff!).slice(5))}</span><br>${e(leg.match.home)} v ${e(leg.match.away)}<br><span class="few">LightGBM ${pct(leg.model, 0)}${leg.market === null ? "" : `, market ${pct(leg.market, 0)}`}</span></li>`).join("")}
  </ol><p class="odds">All ${slip.legs.length} win: <b>${pct(chance, chance < 0.1 ? 1 : 0)}</b> by LightGBM${market === null ? "" : `, ${pct(market, market < 0.1 ? 1 : 0)} by the market`}.</p>
  ${market === null ? "" : `<p class="note">A fair price would pay about ${(1 / market).toFixed(1)}× the stake. Bookmakers pay less, since they keep a margin.</p>`}</div>`;
}

function slips({ predictions: matches, loadedAt }: Dashboard) {
  const built = bettingSlips(matches, new Date(loadedAt));
  const body = built.every((slip) => slip.legs.length < 2) ? empty("No forecast match is still to be played. New fixtures should arrive around 13 November.") : `<div class="slips">${built.map(slipCard).join("")}</div>`;
  return `<section><h2>Betting slips</h2>
    <p class="lead">Picked by fixed rules from LightGBM's frozen forecasts, for matches not yet started when the page loaded. Untested: no forecast has settled, so nothing shows the model beats the market.</p>
    <p class="note">Private to this page. Not stored, not part of any study, and not a paper bet. Chances multiply because the matches are separate, so a slip is always less likely than any one leg.</p>
    ${body}</section>`;
}

function predictions({ predictions: matches }: Dashboard) {
  if (matches.length === 0) return `<section><h2>Predictions</h2>${empty("No forecast is recorded.")}</section>`;
  const decision = (match: (typeof matches)[number]) => !match.decision ? `<span class="few">no decision</span>` : match.decision.bet ? badge("neutral", `Bet ${match.decision.selection} @ ${match.decision.odds!.toFixed(2)}`) : `<span class="few">no edge</span>`;
  const result = (match: (typeof matches)[number]) => match.outcome ? `${e(OUTCOMES[match.outcome] ?? match.outcome)}${match.score ? ` ${e(match.score)}` : ""}` : `<span class="few">not settled</span>`;
  const days = Map.groupBy(matches, (match) => match.day);
  return `<section><h2>Predictions</h2>
    <p class="lead">All ${matches.length} matches forecast so far, frozen before kickoff and never changed. Each cell is home · draw · away in percent, with the likeliest in bold. Hover for exact figures.</p>
    <p class="note">Market is the bookmakers' average with their margin removed, from the latest price before kickoff. Over 2.5 and Both score are LightGBM's chance of "yes". Bet is what the paused study decided.</p>
    ${[...days].map(([day, group]) => `<h3>${e(day)}</h3><div class="scroll"><table class="predictions"><thead><tr><th>Kickoff (UTC)</th><th>League</th><th>Match</th><th>LightGBM</th><th>Elo</th><th>Dixon-Coles</th><th>Market</th><th class="n">Over 2.5</th><th class="n">Both score</th><th>Bet</th><th>Result</th></tr></thead><tbody>
      ${group.map((match) => `<tr><td class="nowrap">${match.kickoff ? e(utc(match.kickoff).slice(11)) : ""}</td><td>${e(match.code)}</td><td>${e(match.home)} v ${e(match.away)}</td>
        <td class="nowrap">${triple(match.lightgbm, "LightGBM")}</td><td class="nowrap">${triple(match.elo, "Elo")}</td><td class="nowrap">${triple(match.dixonColes, "Dixon-Coles")}</td>
        <td class="nowrap">${match.market ? triple(match.market.probabilities, `Market, ${match.market.books} books`) : `<span class="few">no price</span>`}</td>
        <td class="n">${match.over25 === null ? "" : pct(match.over25, 0)}</td><td class="n">${match.btts === null ? "" : pct(match.btts, 0)}</td><td class="nowrap">${decision(match)}</td><td class="nowrap">${result(match)}</td></tr>`).join("")}
    </tbody></table></div>`).join("")}
  </section>`;
}

/** Cumulative simulated profit, in the order the matches were played. */
export function profitChart(bets: Dashboard["bets"]) {
  const settled = bets.filter((bet) => bet.profit !== null);
  if (settled.length === 0) return empty("No bet has settled, so there is no profit line yet.");
  let total = 0;
  const points = settled.map((bet) => ({ bet, total: (total += bet.profit!) }));
  const values = [0, ...points.map((point) => point.total)];
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const span = high - low || 1;
  const [width, height, left, right, top, bottom] = [760, 240, 56, 76, 16, 28];
  const x = (index: number) => left + (points.length === 1 ? 0 : (index / (points.length - 1)) * (width - left - right));
  const y = (value: number) => top + ((high - value) / span) * (height - top - bottom);
  const last = points[points.length - 1]!;
  return `<figure><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Cumulative simulated profit after ${points.length} bets: ${e(money(last.total))}">
    <line class="grid strong" x1="${left}" x2="${width - right}" y1="${y(0)}" y2="${y(0)}"/>
    <text class="tick" x="${left - 8}" y="${y(0) + 4}" text-anchor="end">$0</text>
    ${high > 0 ? `<line class="grid" x1="${left}" x2="${width - right}" y1="${y(high)}" y2="${y(high)}"/><text class="tick" x="${left - 8}" y="${y(high) + 4}" text-anchor="end">${e(money(high))}</text>` : ""}
    ${low < 0 ? `<line class="grid" x1="${left}" x2="${width - right}" y1="${y(low)}" y2="${y(low)}"/><text class="tick" x="${left - 8}" y="${y(low) + 4}" text-anchor="end">${e(money(low))}</text>` : ""}
    <text class="tick" x="${left}" y="${height - 8}">Bet 1</text><text class="tick" x="${width - right}" y="${height - 8}" text-anchor="end">Bet ${points.length}</text>
    <path class="line" d="${points.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)} ${y(point.total).toFixed(1)}`).join(" ")}"/>
    ${points.map((point, index) => `<circle class="dot" cx="${x(index).toFixed(1)}" cy="${y(point.total).toFixed(1)}" r="4"/><circle class="hit" tabindex="0" cx="${x(index).toFixed(1)}" cy="${y(point.total).toFixed(1)}" r="14" data-tip="${e(`${point.bet.home} v ${point.bet.away}: ${point.bet.selection}, ${money(point.bet.profit!)}. Total ${money(point.total)}`)}"/>`).join("")}
    <text class="end" x="${x(points.length - 1) + 10}" y="${y(last.total) + 5}">${e(money(last.total))}</text>
  </svg></figure>`;
}

function betsTable(bets: Dashboard["bets"]) {
  if (bets.length === 0) return empty("No paper bets are recorded.");
  const states: Record<string, [Tone, string]> = {
    won: ["good", "Won"], lost: ["critical", "Lost"], waiting: ["neutral", "Waiting for a result"], unverified: ["warning", "Needs a second source"], disputed: ["critical", "Sources disagree"], result: ["neutral", "Ready to settle"],
  };
  return `<div class="scroll"><table><thead><tr><th>Kickoff (UTC)</th><th>League</th><th>Match</th><th>Pick</th><th class="n">Odds</th><th class="n">Model</th><th class="n">Market</th><th>State</th><th class="n">Score</th><th class="n">Profit</th></tr></thead><tbody>
    ${bets.map((bet) => {
      const [tone, label] = states[bet.state]!;
      return `<tr><td class="nowrap">${e(utc(bet.kickoff))}</td><td>${e(bet.code)}</td><td>${e(bet.home)} v ${e(bet.away)}</td><td>${e(bet.selection)}</td><td class="n">${bet.odds.toFixed(2)}</td><td class="n">${pct(bet.model)}</td><td class="n">${pct(bet.market)}</td><td class="nowrap">${badge(tone, label)}</td><td class="n">${e(bet.score ?? "")}</td><td class="n">${bet.profit === null ? "" : e(money(bet.profit))}</td></tr>`;
    }).join("")}
  </tbody></table></div>`;
}

function betting({ paper, bets }: Dashboard) {
  const result = paper.paper;
  const headline = result
    ? `<p class="lead">${result.bets} settled, ${e(money(result.profit))} on ${e(money(result.staked))} staked, ROI ${pct(result.roi)}${paper.roiInterval ? ` (95% interval ${pct(paper.roiInterval.low)} to ${pct(paper.roiInterval.high)})` : ""}. About ${BETS_FOR_TWO_PERCENT.toLocaleString("en-US")} bets are needed to separate a 2% edge from zero, so this does not show an edge.</p>`
    : `<p class="lead">No money is staked. These are the ${bets.length} bets the study recorded before it was paused, kept unchanged so they can settle.</p>`;
  return `<section><h2>Simulated betting</h2>${headline}${profitChart(bets)}${betsTable(bets)}</section>`;
}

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
  const few = (n: number) => (n < MIN_SAMPLE ? ` <span class="few">too few</span>` : "");
  const head = `<p class="lead">Probability quality only, with no bets. ${counts.usable} of ${counts.fixtures} forecast matches can be compared with the market, and ${forecasts.settled} have results. Lower log loss and Brier are better.</p>`;
  if (forecasts.settled === 0) return `<section><h2>Forecast quality</h2>${head}${empty(`No match is settled yet, so nothing is scored. ${forward.totals?.predictions ?? 0} forecasts are waiting.`)}</section>`;
  const interval = (entry: (typeof forecasts.scores)[number]["difference"]) => (!entry ? "" : entry.low === null ? `${entry.mean.toFixed(4)}, under 5 weeks` : `${entry.mean.toFixed(4)} (${entry.low.toFixed(4)} to ${entry.high!.toFixed(4)})`);
  return `<section><h2>Forecast quality</h2>${head}
    <div class="scroll"><table><thead><tr><th>Forecaster</th><th class="n">Matches</th><th class="n">Log loss</th><th class="n">Brier</th><th class="n">Log loss minus market</th></tr></thead><tbody>
      ${forecasts.scores.map((row) => `<tr><td>${e(NAMES[row.who])}</td><td class="n">${row.n}${few(row.n)}</td><td class="n">${row.logLoss.toFixed(4)}</td><td class="n">${row.brier.toFixed(4)}</td><td class="n">${row.difference ? e(interval(row.difference)) : "Baseline"}</td></tr>`).join("")}
    </tbody></table></div>
    <p class="note">Negative favours the forecaster. A claim needs the whole interval below zero, and the registered study has its own rules.</p>
    <h3>Calibration</h3><p class="note">Each dot is a group of forecasts. On the line, a stated chance came true that often. Horizontal is stated, vertical is observed.</p>
    <div class="panels">${forecasts.calibration.map((entry) => calibrationPanel(entry.who, entry.buckets)).join("")}</div>
    <h3>Underdogs</h3>
    ${forecasts.underdogs.length ? `<div class="scroll"><table><thead><tr><th>Market probability</th><th class="n">Matches</th><th class="n">Market</th><th class="n">LightGBM</th><th class="n">Elo</th><th class="n">Dixon-Coles</th><th class="n">Observed</th></tr></thead><tbody>
      ${forecasts.underdogs.map((row) => `<tr><td>${e(row.bucket)}</td><td class="n">${row.n}${few(row.n)}</td><td class="n">${pct(row.market)}</td><td class="n">${pct(row.lightgbm)}</td><td class="n">${pct(row.elo)}</td><td class="n">${pct(row.dixon_coles)}</td><td class="n">${pct(row.observed)}</td></tr>`).join("")}
    </tbody></table></div>` : empty("No underdog has settled.")}
  </section>`;
}

function meter(label: string, used: number, limit: number, stop: number | null, unit: string) {
  const share = Math.min(used / limit, 1);
  const stopped = stop !== null && used > stop;
  return `<div class="meter"><div class="meter-head"><span>${e(label)}</span><span>${e(`${used} of ${limit} ${unit}`)}${stopped ? ` ${badge("critical", "Over the stop")}` : ""}</span></div>
    <div class="track" role="img" aria-label="${e(`${label}: ${used} of ${limit} ${unit}`)}"><div class="fill" style="width:${(share * 100).toFixed(1)}%"></div>${stop === null ? "" : `<div class="stop" style="left:${((stop / limit) * 100).toFixed(1)}%" data-tip="${e(`Collection stops at ${stop} ${unit}`)}"></div>`}</div></div>`;
}

export function transferBars(rows: Dashboard["transfer"]) {
  const outbound = rows.filter((row) => !row.kind.startsWith("wire-in:") && row.kind !== "guard-test");
  if (outbound.length === 0) return empty("No transfer is logged this month.");
  const top = outbound[0]!.bytes || 1;
  return `<div class="bars">${outbound.slice(0, 12).map((row) => `<div class="bar" tabindex="0" data-tip="${e(`${row.kind}: ${mb(row.bytes)} MB over ${row.runs} times, ${mb(row.bytes / row.runs)} MB each`)}"><span class="bar-label">${e(row.kind.replace("wire-out:", ""))}</span><span class="bar-track"><span class="bar-fill" style="width:${Math.max((row.bytes / top) * 100, 0.5).toFixed(1)}%"></span></span><span class="bar-value">${e(mb(row.bytes))} MB</span></div>`).join("")}</div>`;
}

function budget({ paper, transfer }: Dashboard) {
  const { budget: used } = paper;
  return `<section><h2>Free-tier budget</h2>
    <div class="meters">
      ${meter("Neon transfer (logged)", used.transferMb, LIMITS.transferMb, LIMITS.stopTransferMb, "MB")}
      ${meter("Neon storage (database size)", used.storageMb, LIMITS.storageMb, LIMITS.stopStorageMb, "MB")}
      ${meter("Neon compute (estimate)", used.computeCuHours, LIMITS.computeCuHours, LIMITS.stopComputeCuHours, "CU-hours")}
      ${meter("Odds API credits", used.oddsCredits, 500, MONTHLY_CREDIT_CEILING, "credits")}
    </div>
    <p class="note">The mark on each bar is where collection stops. These are this project's own figures and run below Neon's: its console is the record. On 7 Nov 2026 it showed 1.2 GB of transfer and 0.38 CU-hours, against about 1.03 GB and 0.07 here.</p>
    <h3>Outbound transfer by operation, this month</h3>
    ${transferBars(transfer)}
    <p class="note">Rows named after a command are measured on the socket. Dumps and <code>forward-export</code> started as estimates. This page's own reads are not logged.</p>
  </section>`;
}

function sources({ forward, paper }: Dashboard) {
  const tone = (status: string): Tone => (status === "fresh" ? "good" : "warning");
  return `<section><h2>Sources</h2>
    <h3>Result freshness</h3>
    <div class="scroll"><table><thead><tr><th>League</th><th>Status</th><th>Newest result</th><th class="n">Due with a result</th></tr></thead><tbody>
      ${forward.freshness.map((row) => `<tr><td>${e(row.code)}</td><td>${badge(tone(row.status), row.status)}</td><td>${e(row.last_result ?? "None")}</td><td class="n">${row.have} of ${row.due}</td></tr>`).join("")}
    </tbody></table></div>
    <h3>Odds coverage</h3>
    <div class="scroll"><table><thead><tr><th>League</th><th class="n">Events</th><th class="n">Matched</th><th class="n">Unmatched</th><th class="n">Mean books</th><th>Newest price (UTC)</th></tr></thead><tbody>
      ${paper.coverage.map((row) => `<tr><td>${e(row.code)}</td><td class="n">${e(row.events)}</td><td class="n">${e(row.matched)}</td><td class="n">${e(row.unmatched)}</td><td class="n">${e(row.books ?? "")}</td><td class="nowrap">${row.latest ? e(utc(row.latest)) : "None"}</td></tr>`).join("")}
    </tbody></table></div>
  </section>`;
}

const STYLE = `
:root{color-scheme:light;--surface:#fcfcfb;--page:#f4f3f0;--text:#0b0b0b;--text2:#52514e;--line:#e2e1dc;--line2:#b9b7b0;--series:#2a78d6;--good:#006300;--warning:#7a5200;--critical:#b02a2a;--good-bg:#e5f3e5;--warning-bg:#fbf0d6;--critical-bg:#fae4e4;--neutral-bg:#ecebe7}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--surface:#1a1a19;--page:#111110;--text:#f0efec;--text2:#c3c2b7;--line:#30302e;--line2:#55544f;--series:#3987e5;--good:#7fd67f;--warning:#fab219;--critical:#f09a9a;--good-bg:#1c2f1c;--warning-bg:#33290f;--critical-bg:#3a1f1f;--neutral-bg:#2a2a28}}
*{box-sizing:border-box}body{margin:0;background:var(--page);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1080px;margin:0 auto;padding:24px 16px 56px}header{display:flex;flex-wrap:wrap;gap:12px;justify-content:space-between;align-items:flex-start;margin-bottom:20px}
h1{font-size:24px;margin:0;line-height:1.2}h2{font-size:18px;margin:0 0 8px}h3{font-size:15px;margin:22px 0 8px}.sub{color:var(--text2);margin:4px 0 0}
section{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:18px;margin-top:16px}.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;background:none;border:0;padding:0}
.tile{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:14px}.label{color:var(--text2);font-size:13px}.value{margin:6px 0;font-size:15px}.note{color:var(--text2);font-size:13px;margin:8px 0 0}.lead{margin:0 0 12px}
.badge{display:inline-flex;gap:5px;align-items:center;padding:1px 8px;border-radius:999px;font-size:13px;font-weight:600;white-space:nowrap}.good{color:var(--good);background:var(--good-bg)}.warning{color:var(--warning);background:var(--warning-bg)}.critical{color:var(--critical);background:var(--critical-bg)}.neutral{color:var(--text2);background:var(--neutral-bg)}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}th{text-align:left;color:var(--text2);font-weight:500;font-size:13px}th,td{padding:7px 10px 7px 0;border-bottom:1px solid var(--line);vertical-align:top}.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.nowrap{white-space:nowrap}
a{color:inherit}code{font-size:13px}.empty{color:var(--text2);background:var(--page);border-radius:8px;padding:14px;margin:8px 0}.few{color:var(--text2);font-size:12px}
button{font:inherit;padding:6px 12px;border-radius:8px;border:1px solid var(--line2);background:var(--surface);color:var(--text);cursor:pointer}form{margin:0 0 0 auto;text-align:right}
figure{margin:0 0 14px}svg{display:block;width:100%;height:auto}.grid{stroke:var(--line);stroke-width:1}.grid.strong{stroke:var(--line2)}.tick{fill:var(--text2);font-size:12px}.end{fill:var(--text);font-size:13px;font-weight:600}.line{fill:none;stroke:var(--series);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}.dot{fill:var(--series);stroke:var(--surface);stroke-width:2}.hit{fill:transparent;outline:none}.hit:hover,.hit:focus{fill:color-mix(in srgb,var(--series) 15%,transparent)}
.panels{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}.panels figure{margin:0}figcaption{font-size:13px;font-weight:600}
.meters{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px 24px}.meter-head{display:flex;justify-content:space-between;gap:8px;font-size:14px;margin-bottom:4px}.track{position:relative;height:8px;background:var(--neutral-bg);border-radius:4px}.fill{height:100%;background:var(--series);border-radius:4px}.stop{position:absolute;top:-3px;width:2px;height:14px;background:var(--text)}
.bars{display:grid;gap:6px}.bar{display:grid;grid-template-columns:minmax(120px,190px) 1fr 76px;gap:10px;align-items:center;font-size:13px}.bar-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bar-track{display:block}.bar-fill{display:block;height:10px;background:var(--series);border-radius:0 4px 4px 0}.bar-value{text-align:right;font-variant-numeric:tabular-nums}
.slips{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.slip{border:1px solid var(--line);border-radius:10px;padding:14px;background:var(--page)}.slip h3{margin:0 0 4px}.slip ol{margin:10px 0 0;padding-left:20px;font-size:14px}.slip li{margin-bottom:8px}.leg{font-weight:600}.odds{margin:10px 0 0;font-size:14px}
.triple{font-variant-numeric:tabular-nums;color:var(--text2)}.triple b{font-weight:700;color:var(--text)}
#tip{position:fixed;z-index:5;max-width:280px;padding:6px 9px;border-radius:6px;background:var(--text);color:var(--surface);font-size:13px;pointer-events:none;display:none}
`;

const SCRIPT = `
const tip=document.getElementById("tip");
const show=(target,x,y)=>{tip.textContent=target.dataset.tip;tip.style.display="block";tip.style.left=Math.max(8,Math.min(x+12,innerWidth-tip.offsetWidth-8))+"px";tip.style.top=Math.max(8,y-tip.offsetHeight-10)+"px"};
const hide=()=>{tip.style.display="none"};
document.addEventListener("mousemove",(event)=>{const target=event.target.closest?.("[data-tip]");target?show(target,event.clientX,event.clientY):hide()});
document.addEventListener("focusin",(event)=>{const target=event.target.closest?.("[data-tip]");if(target){const box=target.getBoundingClientRect();show(target,box.left,box.top)}});
document.addEventListener("focusout",hide);
`;

export function renderDashboard(data: Dashboard) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sports Intel</title><style>${STYLE}</style></head><body><main>
    <header><div><h1>Sports Intel</h1><p class="sub">Private research view on this machine. Simulated only, and not a recommendation.</p></div>
      <form method="post" action="/refresh"><button type="submit">Refresh</button><div class="note">Loaded ${e(utc(data.loadedAt))} UTC</div></form></header>
    ${slips(data)}
    ${statusTiles(data)}
    ${predictions(data)}
    <section><h2>Daily runs</h2>${runsTable(data.runs)}</section>
    ${forecasting(data)}
    ${betting(data)}
    ${budget(data)}
    ${sources(data)}
  </main><div id="tip" role="status"></div><script>${SCRIPT}</script></body></html>`;
}
