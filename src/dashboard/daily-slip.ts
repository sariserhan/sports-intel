import type { TransactionSql } from "postgres";
import type { Dashboard } from "./data.js";
import { boardKey, type SiteInput } from "./page.js";
import { agreesWithMarket, product, SIDES } from "./slips.js";
import { blockers } from "./check.js";
import { v4For } from "./v4.js";

export const DAILY = { kind: "data:daily-slip", version: 1 } as const;
const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const dayOf = (date: Date) => calendar.format(date);
type Inputs = Pick<SiteInput, "weekly" | "analyst" | "v4">;
type Snapshot = Pick<Dashboard, "predictions" | "loadedAt">;

// Use only production probabilities. Lineups and league correlations are vetoes.
export function candidates(data: Snapshot, input: Inputs) {
  const now = +data.loadedAt,
    day = dayOf(data.loadedAt),
    board = input.weekly?.board?.games ?? [];
  const age = now - Date.parse(input.weekly?.built ?? "");
  if (!(age >= 0 && age <= 18 * 3600000)) return [];
  const games = new Map(board.map((g) => [g.id, g]));
  return data.predictions
    .flatMap((match) => {
      const { kickoff, lightgbm, dixonColes } = match;
      if (
        !kickoff ||
        dayOf(kickoff) !== day ||
        +kickoff <= now ||
        match.outcome ||
        !lightgbm ||
        !dixonColes ||
        !agreesWithMarket(match)
      )
        return [];
      const side = lightgbm.home! > lightgbm.away! ? "home" : "away";
      const other = side === "home" ? "away" : "home";
      const p = lightgbm[side]!,
        dc = dixonColes[side];
      if (!(
        p >= 0.55 &&
        dc >= 0.5 &&
        p <= 1 &&
        dc <= 1 &&
        Math.abs(p - dc) <= 0.15 &&
        dc > Math.max(dixonColes.draw, dixonColes[other])
      ))
        return [];
      const leg = { match, side, model: p, market: match.market?.probabilities[side] ?? null } as const;
      if (blockers(leg).length) return [];
      const key = boardKey(leg, board);
      if (!key) return [];
      const g = games.get(key.split("|")[0]!);
      if (
        !g ||
        !/^\d+$/.test(g.id) ||
        g.sport !== "soccer" ||
        Math.abs(Date.parse(g.kickoff) - +kickoff) > 900000 ||
        g.hold[side].length
      )
        return [];
      const price = g.legs.find((l) => l.m === "winner" && l.s === side && l.l === null);
      if (!price?.u || price.e || !(price.p > 1) || key !== g.id + "|winner|" + side + "|null") return [];
      const a = input.analyst?.games[g.id];
      const signals = v4For(input.v4 ?? null, g.id, g.kickoff);
      if (signals?.heldBack || signals?.playerImpact?.[side].some((x) => x.missing && x.impact > 0)) return [];
      const estimates = [p, dc];
      if (a && Date.parse(a.kickoff) === Date.parse(g.kickoff)) {
        const probs = (a.confirmed ?? a.early).p;
        const vote = probs[SIDES.indexOf(side)]!;
        if (!(vote === Math.max(...probs) && vote >= 0.45) || a.xi[side].key?.some((k) => k.missing)) return [];
        estimates.push(vote);
      }
      const chance = estimates.reduce((a, b) => a + b, 0) / estimates.length;
      const edge = chance * price.p - 1;
      if (!(chance >= 0.55 && edge > 0 && edge <= 0.25)) return [];
      return [
        {
          id: g.id,
          key,
          fixture: match.key,
          league: match.code,
          home: g.home,
          away: g.away,
          side,
          kickoff: new Date(Math.min(+kickoff, Date.parse(g.kickoff))).toISOString(),
          chance,
          price: price.p,
          confirmed: !!(a?.confirmed || signals?.confirmed),
          models: estimates.length,
        },
      ];
    })
    .sort((a, b) => b.chance - a.chance || a.key.localeCompare(b.key));
}
type PickLeg = ReturnType<typeof candidates>[number];
export function choose(legs: PickLeg[], pairs: readonly string[][], day: string) {
  const cutoff = Date.parse(day + "T14:30:00Z");
  const eligible = legs.filter((l) => Date.parse(l.kickoff) > cutoff);
  let best: PickLeg[] = [];
  for (const [i, a] of eligible.entries())
    for (const b of eligible.slice(i + 1)) {
      if (
        a.id === b.id ||
        a.league === b.league ||
        pairs.some((pair) => pair.includes(a.league) && pair.includes(b.league))
      )
        continue;
      if (new Set([a.home, a.away, b.home, b.away].map((t) => t.trim().toLowerCase())).size !== 4) continue;
      if (!best.length || a.chance * b.chance > product(best.map((l) => l.chance))) best = [a, b];
    }
  return best;
}
type Decision = { legs: PickLeg[]; issuedAt: string };
export function evaluateDaily(day: string, decision: Decision, outcomes: Map<string, string | null>) {
  const legs = decision.legs.map(({ fixture, ...leg }) => {
    const outcome = outcomes.get(fixture);
    const result =
      !outcome || !["home", "away", "draw"].includes(outcome) ? "pending" : outcome === leg.side ? "won" : "lost";
    return { ...leg, result };
  });
  const result = !legs.length
    ? "skipped"
    : legs.some((l) => l.result === "lost")
      ? "lost"
      : legs.every((l) => l.result === "won")
        ? "won"
        : "pending";
  return {
    day,
    issuedAt: decision.issuedAt,
    legs,
    result,
    chance: legs.length ? product(legs.map((l) => l.chance)) : null,
    odds: legs.length ? product(legs.map((l) => l.price)) : null,
  };
}

export async function dailyReport(tx: TransactionSql, data: Snapshot, input: Inputs) {
  const day = dayOf(data.loadedAt);
  const available = candidates(data, input);
  const pairs = input.v4?.payload.correlatedLeagues ?? [];
  const beforePost = +data.loadedAt < Date.parse(day + "T14:00:00Z");
  const legs = beforePost ? choose(available, pairs, day) : [];
  const decision = { legs, issuedAt: data.loadedAt.toISOString() };
  await tx`insert into daily_slips(day,decision) values(${day},${tx.json(decision)}) on conflict(day) do nothing`;
  const records = await tx<
    { day: string; decision: Decision }[]
  >`select day::text,decision from daily_slips where day<=${day} order by day desc`;
  const outcomes = new Map(data.predictions.map((m) => [m.key, m.outcome]));
  const history = records.map((r) => evaluateDaily(r.day, r.decision, outcomes));
  const settled = history.filter((r) => r.result === "won" || r.result === "lost");
  const won = settled.filter((r) => r.result === "won");
  const today = history[0]!;
  const live = available.filter((l) => today.legs.some((t) => t.key === l.key && t.kickoff === l.kickoff));
  const active = today.result === "pending" && choose(live, pairs, day).length === 2;
  return {
    version: 1,
    day,
    active,
    eligibleKeys: live.map((l) => l.key),
    history: history.slice(0, 91),
    settled: settled.length,
    wins: won.length,
    roi: settled.length ? won.reduce((sum, r) => sum + r.odds!, 0) / settled.length - 1 : null,
  };
}
