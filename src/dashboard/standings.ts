import { matchKey } from "../forward/names.js";

export type FormResult = "W" | "D" | "L";
export type Record3 = { played: number; won: number; drawn: number; lost: number; points: number };
/** A run of at least three: the same result each time, or unbeaten, or without a win. */
export type Streak = { kind: "won" | "drawn" | "lost" | "unbeaten" | "winless"; length: number };
export type Standing = Record3 & {
  rank: number; scored: number; conceded: number; goalDifference: number;
  home: Record3; away: Record3; form: FormResult[]; streak: Streak | null; heat: "hot" | "cold" | null;
};
type Result = { code: string; home: string; away: string; ft_home: number; ft_away: number; date?: string | null };

/** At least 11 points from the last five is hot, 4 or fewer is cold. Fixed rules, not fitted. */
export const HOT_POINTS = 11;
export const COLD_POINTS = 4;
const MIN_STREAK = 3;

const empty = (): Record3 => ({ played: 0, won: 0, drawn: 0, lost: 0, points: 0 });
const POINTS: Record<FormResult, number> = { W: 3, D: 1, L: 0 };

function add(record: Record3, result: FormResult) {
  record.played += 1;
  record.points += POINTS[result];
  if (result === "W") record.won += 1;
  else if (result === "D") record.drawn += 1;
  else record.lost += 1;
}

/** The current run, newest result last, or null when it is shorter than three. */
export function streakOf(results: readonly FormResult[]): Streak | null {
  const last = results.at(-1);
  if (!last) return null;
  const run = (keep: (result: FormResult) => boolean) => {
    let length = 0;
    for (let index = results.length - 1; index >= 0 && keep(results[index]!); index -= 1) length += 1;
    return length;
  };
  const same = run((result) => result === last);
  if (same >= MIN_STREAK) return { kind: ({ W: "won", D: "drawn", L: "lost" } as const)[last], length: same };
  const unbeaten = run((result) => result !== "L");
  if (unbeaten >= MIN_STREAK) return { kind: "unbeaten", length: unbeaten };
  const winless = run((result) => result !== "W");
  return winless >= MIN_STREAK ? { kind: "winless", length: winless } : null;
}

/**
 * This season's table per league, from every source's results with each match counted once.
 * Ordered by points, then goal difference, then goals scored: close to every league's
 * rule, though head-to-head tie-breaks are not applied.
 *
 * Form, streaks and heat need results in order, so they come from dated results only, and
 * streak and heat only when every result a club has played is dated: an undated match in
 * the middle would make a run look longer than it was.
 */
export function computeStandings(results: readonly Result[]): Record<string, Record<string, Standing>> {
  const seen = new Set<string>();
  type Entry = Record3 & { scored: number; conceded: number; home: Record3; away: Record3; dated: Array<[string, FormResult]> };
  const tables = new Map<string, Map<string, Entry>>();
  for (const row of results) {
    const [home, away] = [matchKey(row.code, row.home), matchKey(row.code, row.away)];
    const match = `${row.code}|${home}|${away}`;
    if (seen.has(match)) continue;
    seen.add(match);
    const table = tables.get(row.code) ?? tables.set(row.code, new Map()).get(row.code)!;
    for (const [team, scored, conceded, venue] of [[home, row.ft_home, row.ft_away, "home"], [away, row.ft_away, row.ft_home, "away"]] as const) {
      const entry = table.get(team) ?? { ...empty(), scored: 0, conceded: 0, home: empty(), away: empty(), dated: [] };
      const result: FormResult = scored > conceded ? "W" : scored === conceded ? "D" : "L";
      if (row.date) entry.dated.push([row.date, result]);
      add(entry, result);
      add(entry[venue], result);
      entry.scored += scored;
      entry.conceded += conceded;
      table.set(team, entry);
    }
  }
  return Object.fromEntries([...tables].map(([code, table]) => {
    const ordered = [...table].sort(([nameA, a], [nameB, b]) =>
      b.points - a.points || (b.scored - b.conceded) - (a.scored - a.conceded) || b.scored - a.scored || nameA.localeCompare(nameB));
    return [code, Object.fromEntries(ordered.map(([team, { dated, ...entry }], index) => {
      const inOrder = dated.sort(([a], [b]) => a.localeCompare(b)).map(([, result]) => result);
      const complete = inOrder.length === entry.played;
      const lastFive = inOrder.slice(-5);
      const points = lastFive.reduce((total, result) => total + POINTS[result], 0);
      const standing: Standing = {
        rank: index + 1, ...entry, goalDifference: entry.scored - entry.conceded, form: lastFive,
        streak: complete ? streakOf(inOrder) : null,
        heat: complete && lastFive.length === 5 ? (points >= HOT_POINTS ? "hot" : points <= COLD_POINTS ? "cold" : null) : null,
      };
      return [team, standing];
    }))];
  }));
}

export const standingOf = (tables: Record<string, Record<string, Standing>>, code: string, team: string) => tables[code]?.[matchKey(code, team)] ?? null;

export const ordinal = (rank: number) => `${rank}${rank % 100 >= 11 && rank % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][rank % 10] ?? "th"}`;

/** "W4 D2 L1" */
export const record = (entry: Record3) => `W${entry.won} D${entry.drawn} L${entry.lost}`;

/** "won 4 in a row", "unbeaten in 6" */
export const streakText = (streak: Streak) =>
  streak.kind === "unbeaten" ? `unbeaten in ${streak.length}` : streak.kind === "winless" ? `without a win in ${streak.length}` : `${streak.kind} ${streak.length} in a row`;
