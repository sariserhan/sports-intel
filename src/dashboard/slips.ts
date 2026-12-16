import { blockers, type Check } from "./check.js";
import type { Dashboard } from "./data.js";
import { SQUAD_VALUES_FLOOR, squadValue } from "./squad-values.js";
import { ordinal } from "./standings.js";

export const SIDES = ["home", "draw", "away"] as const;

export type Match = Dashboard["predictions"][number];
export type SlipPick = (typeof SIDES)[number] | "over" | "home-draw" | "draw-away" | "home-away";
export type Leg = { match: Match; side: SlipPick; model: number; market: number | null };
export type Slip = { title: string; risk: "low" | "medium" | "high"; rule: string; legs: Leg[] };

export const PICKS: Record<SlipPick, string> = { home: "Home win", draw: "Draw", away: "Away win", over: "Over 2.5 goals", "home-draw": "Home or draw", "draw-away": "Away or draw", "home-away": "No draw" };
const DOUBLES = [["home-draw", "home", "draw"], ["draw-away", "draw", "away"], ["home-away", "home", "away"]] as const;

const favouriteOf = (chances: Readonly<Record<string, number>>) => SIDES.reduce((best, side) => (chances[side]! > chances[best]! ? side : best));

/**
 * The model and the bookmakers name the same favourite, or there is no price to disagree
 * with. The market knows line-ups and injuries the model cannot see, so a match where they
 * disagree is left off every slip rather than bet against the better-informed side.
 */
export const agreesWithMarket = (match: Match) => !match.market || !match.lightgbm || favouriteOf(match.lightgbm) === favouriteOf(match.market.probabilities);

/** Every outcome LightGBM priced for a match that has not kicked off, beside the market's chance. */
function outcomes(matches: readonly Match[], now: Date) {
  return matches.filter((match) => match.kickoff && match.kickoff > now && match.lightgbm && agreesWithMarket(match)).flatMap((match) =>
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

/** A double chance is only offered when it contains the result LightGBM expects. */
const backsFavourite = (leg: Leg, favourite: Leg) => leg.side === favourite.side || leg.side.split("-").includes(favourite.side);

/** A pick the pre-match check passes: nothing known holds it back. */
const passes = (leg: Leg) => blockers(leg).length === 0;

/**
 * Fixed rules over the frozen forecasts. Nothing here is stored, and none of it is tested.
 * Every leg is the result LightGBM expects, or a double chance containing it: a slip never
 * backs an outcome the model itself thinks less likely, however long its price. And every
 * leg has passed the pre-match check (check.ts); what fails it is listed by `heldBack`.
 */
export function bettingSlips(matches: readonly Match[], now: Date): Slip[] {
  const all = outcomes(matches, now);
  const favourites = likeliest(all);
  const favouriteLeg = new Map(favourites.map((leg) => [leg.match.key, leg]));
  const safe = likeliest(doubles(all).filter((leg) => backsFavourite(leg, favouriteLeg.get(leg.match.key)!))).filter(passes).sort((a, b) => b.model - a.model);
  const surest = favourites.filter(passes).sort((a, b) => b.model - a.model);
  const edge = (leg: Leg) => leg.model - (leg.market ?? Infinity);
  // The safest one or two per league, so the slip spans the week's whole programme.
  const mix = [...Map.groupBy(safe, (leg) => leg.match.code).values()].flatMap((group) => group.filter((leg, index) => index === 0 || (index === 1 && leg.model >= 0.8)));
  const goals = matches.filter((match) => match.kickoff && match.kickoff > now && match.over25 !== null && agreesWithMarket(match))
    .map((match): Leg => ({ match, side: "over", model: match.over25!, market: null })).sort((a, b) => b.model - a.model);
  return [
    { title: "Safest", risk: "low", rule: "The three double chances the Model is surest of, each containing the result it expects.", legs: take(safe, 3) },
    { title: "Every league", risk: "low", rule: "The safest double chance in each league this week, and a second where it is at least 80%.", legs: mix.sort((a, b) => a.match.code.localeCompare(b.match.code) || b.model - a.model) },
    { title: "A bit risky", risk: "medium", rule: "The three straight results the Model is surest of.", legs: take(surest, 3) },
    { title: "Ambitious", risk: "high", rule: "Five straight results, each the one the Model expects at 45% or more. Ambitious for its length, not its long shots.", legs: take(surest.filter((leg) => leg.model >= 0.45), 5) },
    { title: "Model v market", risk: "medium", rule: "Results the Model expects where it is furthest above the market.", legs: take(surest.filter((leg) => leg.market !== null && edge(leg) > 0).sort((a, b) => edge(b) - edge(a)), 3) },
    { title: "Goals", risk: "medium", rule: "Matches the Model most expects to have over 2.5 goals. No market price is held for this.", legs: take(goals, 3) },
  ];
}

/** The pick each upcoming match would have offered, where the pre-match check held it back. */
export function heldBack(matches: readonly Match[], now: Date): Array<{ leg: Leg; because: Check[] }> {
  return likeliest(outcomes(matches, now)).flatMap((leg) => {
    const because = blockers(leg);
    return because.length ? [{ leg, because }] : [];
  }).sort((a, b) => b.leg.model - a.leg.model);
}

export const product = (values: readonly number[]) => values.reduce((total, value) => total * value, 1);

/** Club names without the legal suffixes that make every row wrap. */
export const club = (name: string) => name.replace(/(\s+(FC|AFC|CF|BC|OSC|AC|SC|Calcio|\d{4}))+$/, "").replace(/^(FC|AFC|AC|AJ|SC|CA|RB|VfB|SV|TSG|US)\s+(?=\S{4,})/, "");

const share = (value: number) => `${Math.round(value * 100)}%`;

/** €1.09B, €603M, or below the hundredth squad when it is not in the list. */
export const euros = (millions: number | null) => (millions === null ? `under €${Math.round(SQUAD_VALUES_FLOOR)}M` : millions >= 1000 ? `€${(millions / 1000).toFixed(2)}B` : `€${Math.round(millions)}M`);

/** The backed side's squad value beside its opponent's, flagged when it is much the smaller. */
function squadReason(team: string, other: string) {
  const [mine, theirs] = [squadValue(team), squadValue(other)];
  if (mine === null && theirs === null) return null;
  const text = `Squad value: ${club(team)} ${euros(mine)}, ${club(other)} ${euros(theirs)} (Transfermarkt, 8 Nov, entered by hand)`;
  const smaller = (mine ?? SQUAD_VALUES_FLOOR) < 0.6 * (theirs ?? SQUAD_VALUES_FLOOR) && theirs !== null;
  return smaller ? `Against it: ${text}` : text;
}
const one = (value: number) => value.toFixed(1);

/** Plain reasons from the frozen inputs. They show what the model saw, not how LightGBM weighed it. */
export function isOutsider(leg: Leg) {
  const chances = leg.match.lightgbm;
  if (!chances || !SIDES.some((side) => side === leg.side)) return false;
  return SIDES.some((side) => side !== leg.side && chances[side]! > chances[leg.side]!);
}

export function reasons(leg: Leg): string[] {
  const { match } = leg;
  const facts = match.facts;
  const [home, away] = [club(match.home), club(match.away)];
  const out: string[] = [];
  if (leg.side === "over") {
    if (facts?.goalsHome != null && facts.goalsAway != null) out.push(`Goals model expects ${one(facts.goalsHome + facts.goalsAway)} goals (${home} ${one(facts.goalsHome)}, ${away} ${one(facts.goalsAway)})`);
    if (facts?.form) out.push(`Last 5: ${home} score ${one(facts.form.scored[0])} and concede ${one(facts.form.conceded[0])} a game; ${away} ${one(facts.form.scored[1])} and ${one(facts.form.conceded[1])}`);
    if (facts?.overChance != null) out.push(`The goals model gives over 2.5 ${share(facts.overChance)}`);
    return out;
  }
  const single = SIDES.find((side) => side === leg.side);
  const favourite = match.lightgbm ? SIDES.reduce((best, side) => (match.lightgbm![side]! > match.lightgbm![best]! ? side : best)) : null;
  if (single && favourite && favourite !== single && leg.market !== null) {
    out.push(`Outsider, not the likely result: the Model gives it ${share(leg.model)} and expects ${favourite === "draw" ? "a draw" : favourite === "home" ? home : away} (${share(match.lightgbm![favourite]!)}). It is here only because the market gives it ${share(leg.market)}`);
  }
  const backs = leg.side === "home" || leg.side === "home-draw" ? "home" : leg.side === "away" || leg.side === "draw-away" ? "away" : null;
  if (backs) {
    const [team, other] = backs === "home" ? [home, away] : [away, home];
    const [at, them] = backs === "home" ? ([0, 1] as const) : ([1, 0] as const);
    if (facts?.ratingGap != null) {
      const gap = backs === "home" ? facts.ratingGap : -facts.ratingGap;
      out.push(gap >= 25 ? `The team rating puts ${team} ${Math.round(gap)} points above ${other}` : gap <= -25 ? `Against it: the team rating puts ${team} ${Math.round(-gap)} points below ${other}` : `The team rating sees the two sides as nearly even`);
    }
    if (facts?.goalsHome != null && facts.goalsAway != null) {
      const [mine, theirs] = backs === "home" ? [facts.goalsHome, facts.goalsAway] : [facts.goalsAway, facts.goalsHome];
      out.push(`Goals model expects ${team} ${one(mine)} goals, ${other} ${one(theirs)}`);
    }
    const [mine, theirs] = backs === "home" ? [match.table?.home, match.table?.away] : [match.table?.away, match.table?.home];
    if (mine && theirs) {
      const text = `League position: ${team} ${ordinal(mine.rank)} on ${mine.points} points, ${other} ${ordinal(theirs.rank)} on ${theirs.points}`;
      out.push(mine.rank - theirs.rank >= 8 ? `Against it: ${text}` : text);
    }
    const squad = backs === "home" ? squadReason(match.home, match.away) : squadReason(match.away, match.home);
    if (squad) out.push(squad);
    if (facts?.form) out.push(`Last 5: ${team} ${one(facts.form.points[at])} points a game, ${other} ${one(facts.form.points[them])}`);
    if (facts?.rest) {
      const extra = facts.rest[at] - facts.rest[them];
      if (extra >= 3) out.push(`${team} has had ${extra} more days' rest`);
    }
  } else {
    const draw = match.lightgbm?.draw;
    if (leg.side === "home-away" && draw != null) out.push(`The Model gives the draw only ${share(draw)}`);
    if (leg.side === "draw" && facts?.ratingGap != null) out.push(`The team rating gap is ${Math.round(Math.abs(facts.ratingGap))} points`);
    if (facts?.goalsHome != null && facts.goalsAway != null) out.push(`Goals model expects ${home} ${one(facts.goalsHome)}, ${away} ${one(facts.goalsAway)}`);
  }
  if (single) {
    const others = [match.elo?.[single] != null ? `Team rating ${share(match.elo[single]!)}` : null, match.dixonColes ? `Goals model ${share(match.dixonColes[single])}` : null].filter(Boolean);
    if (others.length) out.push(`Other models: ${others.join(", ")}`);
  }
  if (leg.market !== null) {
    const gap = Math.round((leg.model - leg.market) * 100);
    out.push(gap >= 3 ? `The Model is ${gap} points above the market's ${share(leg.market)}` : gap <= -3 ? `The market is surer, at ${share(leg.market)}` : `In line with the market's ${share(leg.market)}`);
  }
  return out;
}
