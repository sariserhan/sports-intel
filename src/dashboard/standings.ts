import { matchKey } from "../forward/names.js";

export type FormResult = "W" | "D" | "L";
export type Standing = { rank: number; played: number; points: number; goalDifference: number; form: FormResult[] };
type Result = { code: string; home: string; away: string; ft_home: number; ft_away: number; date?: string | null };

/**
 * This season's table per league, and each club's last five dated results, oldest first, from every source's results with each match counted once.
 * Ordered by points, then goal difference, then goals scored: close to every league's
 * rule, though head-to-head tie-breaks are not applied.
 */
export function computeStandings(results: readonly Result[]): Record<string, Record<string, Standing>> {
  const seen = new Set<string>();
  const tables = new Map<string, Map<string, { points: number; played: number; scored: number; conceded: number; dated: Array<[string, FormResult]> }>>();
  for (const row of results) {
    const [home, away] = [matchKey(row.code, row.home), matchKey(row.code, row.away)];
    const match = `${row.code}|${home}|${away}`;
    if (seen.has(match)) continue;
    seen.add(match);
    const table = tables.get(row.code) ?? tables.set(row.code, new Map()).get(row.code)!;
    for (const [team, scored, conceded] of [[home, row.ft_home, row.ft_away], [away, row.ft_away, row.ft_home]] as const) {
      const entry = table.get(team) ?? { points: 0, played: 0, scored: 0, conceded: 0, dated: [] };
      // Only a dated result can take its place in the run of form.
      if (row.date) entry.dated.push([row.date, scored > conceded ? "W" : scored === conceded ? "D" : "L"]);
      entry.points += scored > conceded ? 3 : scored === conceded ? 1 : 0;
      entry.played += 1;
      entry.scored += scored;
      entry.conceded += conceded;
      table.set(team, entry);
    }
  }
  return Object.fromEntries([...tables].map(([code, table]) => {
    const ordered = [...table].sort(([nameA, a], [nameB, b]) =>
      b.points - a.points || (b.scored - b.conceded) - (a.scored - a.conceded) || b.scored - a.scored || nameA.localeCompare(nameB));
    return [code, Object.fromEntries(ordered.map(([team, entry], index) => [team, {
      rank: index + 1, played: entry.played, points: entry.points, goalDifference: entry.scored - entry.conceded,
      form: entry.dated.sort(([a], [b]) => a.localeCompare(b)).slice(-5).map(([, result]) => result),
    }]))];
  }));
}

export const standingOf = (tables: Record<string, Record<string, Standing>>, code: string, team: string) => tables[code]?.[matchKey(code, team)] ?? null;

export const ordinal = (rank: number) => `${rank}${rank % 100 >= 11 && rank % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][rank % 10] ?? "th"}`;
