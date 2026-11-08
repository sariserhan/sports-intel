import type { Dashboard } from "./data.js";

export const SIDES = ["home", "draw", "away"] as const;

export type Match = Dashboard["predictions"][number];
export type SlipPick = (typeof SIDES)[number] | "over" | "home-draw" | "draw-away" | "home-away";
export type Leg = { match: Match; side: SlipPick; model: number; market: number | null };
export type Slip = { title: string; risk: "low" | "medium" | "high"; rule: string; legs: Leg[] };

export const PICKS: Record<SlipPick, string> = { home: "Home win", draw: "Draw", away: "Away win", over: "Over 2.5 goals", "home-draw": "Home or draw", "draw-away": "Away or draw", "home-away": "No draw" };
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
    { title: "Safest", risk: "low", rule: "The three double chances LightGBM is surest of: one side wins or it is a draw.", legs: take(likeliest(doubles(all)).sort((a, b) => b.model - a.model), 3) },
    { title: "A bit risky", risk: "medium", rule: "The three straight results LightGBM is surest of.", legs: take(top.sort((a, b) => b.model - a.model), 3) },
    { title: "Ambitious", risk: "high", rule: "Outcomes the market gives under 40%, where LightGBM is furthest above it.", legs: take(unique(priced.filter((leg) => leg.market! < 0.4 && edge(leg) > 0).sort((a, b) => edge(b) - edge(a))), 3) },
    { title: "Model v market", risk: "high", rule: "Outcomes where LightGBM is furthest above the market, at any price.", legs: take(unique(priced.filter((leg) => edge(leg) > 0).sort((a, b) => edge(b) - edge(a))), 3) },
    { title: "Goals", risk: "medium", rule: "Matches LightGBM most expects to have over 2.5 goals. No market price is held for this.", legs: take(goals, 3) },
  ];
}

export const product = (values: readonly number[]) => values.reduce((total, value) => total * value, 1);

/** Club names without the legal suffixes that make every row wrap. */
export const club = (name: string) => name.replace(/(\s+(FC|AFC|CF|BC|OSC|AC|SC|Calcio|\d{4}))+$/, "").replace(/^(FC|AFC|AC|AJ|SC|CA|RB|VfB|SV|TSG|US)\s+(?=\S{4,})/, "");

const share = (value: number) => `${Math.round(value * 100)}%`;
const one = (value: number) => value.toFixed(1);

/** Plain reasons from the frozen inputs. They show what the model saw, not how LightGBM weighed it. */
export function reasons(leg: Leg): string[] {
  const { match } = leg;
  const facts = match.facts;
  const [home, away] = [club(match.home), club(match.away)];
  const out: string[] = [];
  if (leg.side === "over") {
    if (facts?.goalsHome != null && facts.goalsAway != null) out.push(`Goals model expects ${one(facts.goalsHome + facts.goalsAway)} goals (${home} ${one(facts.goalsHome)}, ${away} ${one(facts.goalsAway)})`);
    if (facts?.form) out.push(`Last 5: ${home} score ${one(facts.form.scored[0])} and concede ${one(facts.form.conceded[0])} a game; ${away} ${one(facts.form.scored[1])} and ${one(facts.form.conceded[1])}`);
    if (facts?.overChance != null) out.push(`Dixon-Coles gives over 2.5 ${share(facts.overChance)}`);
    return out;
  }
  const single = SIDES.find((side) => side === leg.side);
  if (single && leg.model < 0.4 && leg.market !== null && leg.model > leg.market) {
    const favourite = SIDES.filter((side) => side !== single).reduce((best, side) => (match.lightgbm![side]! > match.lightgbm![best]! ? side : best));
    out.push(`Outsider, not the likely result: LightGBM gives it ${share(leg.model)} and expects ${favourite === "draw" ? "a draw" : favourite === "home" ? home : away} (${share(match.lightgbm![favourite]!)}). It is here only because the market gives it ${share(leg.market)}`);
  }
  const backs = leg.side === "home" || leg.side === "home-draw" ? "home" : leg.side === "away" || leg.side === "draw-away" ? "away" : null;
  if (backs) {
    const [team, other] = backs === "home" ? [home, away] : [away, home];
    const [at, them] = backs === "home" ? ([0, 1] as const) : ([1, 0] as const);
    if (facts?.ratingGap != null) {
      const gap = backs === "home" ? facts.ratingGap : -facts.ratingGap;
      out.push(gap >= 25 ? `Elo rates ${team} ${Math.round(gap)} points above ${other}` : gap <= -25 ? `Against it: Elo rates ${team} ${Math.round(-gap)} points below ${other}` : `Elo sees the two sides as nearly even`);
    }
    if (facts?.goalsHome != null && facts.goalsAway != null) {
      const [mine, theirs] = backs === "home" ? [facts.goalsHome, facts.goalsAway] : [facts.goalsAway, facts.goalsHome];
      out.push(`Goals model expects ${team} ${one(mine)} goals, ${other} ${one(theirs)}`);
    }
    if (facts?.form) out.push(`Last 5: ${team} ${one(facts.form.points[at])} points a game, ${other} ${one(facts.form.points[them])}`);
    if (facts?.rest) {
      const extra = facts.rest[at] - facts.rest[them];
      if (extra >= 3) out.push(`${team} has had ${extra} more days' rest`);
    }
  } else {
    const draw = match.lightgbm?.draw;
    if (leg.side === "home-away" && draw != null) out.push(`LightGBM gives the draw only ${share(draw)}`);
    if (leg.side === "draw" && facts?.ratingGap != null) out.push(`Elo gap is ${Math.round(Math.abs(facts.ratingGap))} points`);
    if (facts?.goalsHome != null && facts.goalsAway != null) out.push(`Goals model expects ${home} ${one(facts.goalsHome)}, ${away} ${one(facts.goalsAway)}`);
  }
  if (single) {
    const others = [match.elo?.[single] != null ? `Elo ${share(match.elo[single]!)}` : null, match.dixonColes ? `Dixon-Coles ${share(match.dixonColes[single])}` : null].filter(Boolean);
    if (others.length) out.push(`Other models: ${others.join(", ")}`);
  }
  if (leg.market !== null) {
    const gap = Math.round((leg.model - leg.market) * 100);
    out.push(gap >= 3 ? `LightGBM is ${gap} points above the market's ${share(leg.market)}` : gap <= -3 ? `The market is surer, at ${share(leg.market)}` : `In line with the market's ${share(leg.market)}`);
  }
  return out;
}
