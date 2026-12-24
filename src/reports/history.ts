import type { Sql } from "postgres";

import { normalizeTeamName } from "../resolve/teams.js";
import { SOURCE_ID as OPENFOOTBALL } from "../sources/openfootball/parser.js";

/** Leagues with no split phase, where n clubs play exactly n(n-1) matches. */
const PURE_ROUND_ROBIN = new Set(["en.1", "en.2", "de.1", "es.1", "it.1", "fr.1", "nl.1", "pt.1", "tr.1"]);

/** OpenLigaDB name to openfootball name, for clubs written unlike either alias. */
export const BUNDESLIGA_NAME_BRIDGE: Readonly<Record<string, string>> = {
  "Bor. Mönchengladbach": "Borussia Mönchengladbach",
  "DSC Arminia Bielefeld": "Arminia Bielefeld",
};

/** A club renamed mid-history counts once, or a season looks one team too large. */
const SAME_CLUB: Readonly<Record<string, string>> = { "Gazişehir Gaziantep FK": "Gaziantep FK" };

export type SeasonAudit = {
  code: string; season: string; teams: number; matches: number; regularMatches: number; expected: number | null; finished: number; missing: number;
  duplicatePairs: number; impossibleHalfTime: number;
};

/**
 * Checks each season against what its format demands. It proves a season is
 * complete and self-consistent. It cannot prove a score is true.
 */
export async function auditSeasons(sql: Sql): Promise<SeasonAudit[]> {
  // Return one summary per season, not every historical fixture. Keep playoffs
  // in result-quality totals but exclude them from the round-robin checks.
  const aliases = sql.json(SAME_CLUB);
  const rows = await sql<Omit<SeasonAudit, "expected">[]>`
    with games as (
      select competition_code as code, season_label as season, status,
        coalesce(${aliases}::jsonb ->> home_raw, home_raw) as home,
        coalesce(${aliases}::jsonb ->> away_raw, away_raw) as away,
        (coalesce(stage, '') in ('', 'Regular') and coalesce(round, '') !~* 'play.?off|semi|final') as regular,
        (ht_home is not null and ht_away is not null and ft_home is not null and ft_away is not null
          and (ht_home > ft_home or ht_away > ft_away)) as impossible
      from fixtures_as_of('infinity') where source_id = ${OPENFOOTBALL}
    ), totals as (
      select code, season, count(*)::int as matches,
        count(*) filter (where regular)::int as "regularMatches",
        count(*) filter (where status = 'finished')::int as finished,
        count(*) filter (where status = 'result_missing')::int as missing,
        count(*) filter (where impossible)::int as "impossibleHalfTime"
      from games group by code, season
    ), pairs as (
      select code, season, home, away, count(*) as played from games where regular
      group by code, season, home, away
    ), clubs as (
      select code, season, count(distinct club)::int as teams,
        count(*) filter (where played > 1 and side = 1)::int as "duplicatePairs"
      from pairs cross join lateral (values (1, home), (2, away)) as sides(side, club)
      group by code, season
    )
    select totals.*, coalesce(teams, 0) as teams, coalesce("duplicatePairs", 0) as "duplicatePairs"
    from totals left join clubs using (code, season)`;
  const audits = rows.map(row => ({
    ...row,
    expected: PURE_ROUND_ROBIN.has(row.code) ? row.teams * (row.teams - 1) : null,
    duplicatePairs: PURE_ROUND_ROBIN.has(row.code) ? row.duplicatePairs : 0,
  }));
  return audits.sort((left, right) => left.code.localeCompare(right.code) || left.season.localeCompare(right.season));
}

export type HistoryCheck = {
  seasons: Array<{ season: string; compared: number; agree: number; disagree: number; onlyOpenfootball: number; onlyOpenLigaDb: number }>;
  disagreements: Array<{ season: string; date: string; home: string; away: string; openfootball: string; openligadb: string }>;
  unmatchedNames: string[];
};

/**
 * Compares two independently maintained Bundesliga histories. Pairs are found
 * from season and clubs alone: a score must never help decide what matches
 * what, or disagreements would quietly disappear.
 */
export async function crossCheckBundesliga(sql: Sql): Promise<HistoryCheck> {
  const load = (source: string, code: string) => sql<{ season: string; date: string; home: string; away: string; ft_home: number | null; ft_away: number | null; status: string }[]>`
    select season_label as season, coalesce(kickoff_local_date, (kickoff_utc at time zone 'UTC')::date)::text as date, home_raw as home, away_raw as away, ft_home, ft_away, status
    from fixtures_as_of('infinity') where source_id = ${source} and competition_code = ${code}`;
  const [left, right] = await Promise.all([load(OPENFOOTBALL, "de.1"), load("openligadb", "bl1")]);

  const openfootballNames = new Map<string, string>();
  const unmatchedNames = new Set<string>();
  const canonical = (name: string) => normalizeTeamName(BUNDESLIGA_NAME_BRIDGE[name] ?? name);
  const toKey = (name: string) => {
    const key = canonical(name);
    if (!openfootballNames.has(key)) unmatchedNames.add(name);
    return key;
  };

  for (const row of left) for (const name of [row.home, row.away]) openfootballNames.set(canonical(name), name);

  const rightByPair = new Map(right.map((row) => [`${row.season}|${toKey(row.home)}|${toKey(row.away)}`, row]));
  const seasons = new Map<string, HistoryCheck["seasons"][number]>();
  const entry = (season: string) => {
    const existing = seasons.get(season);
    if (existing) return existing;
    const created = { season, compared: 0, agree: 0, disagree: 0, onlyOpenfootball: 0, onlyOpenLigaDb: 0 };
    seasons.set(season, created);
    return created;
  };

  const covered = new Set(right.map((row) => row.season));
  const disagreements: HistoryCheck["disagreements"] = [];
  const matched = new Set<string>();
  for (const row of left) {
    if (!covered.has(row.season)) continue;
    const key = `${row.season}|${canonical(row.home)}|${canonical(row.away)}`;
    const other = rightByPair.get(key);
    const stats = entry(row.season);
    if (!other) {
      stats.onlyOpenfootball += 1;
      continue;
    }
    matched.add(key);
    if (row.status !== "finished" || other.status !== "finished") continue;
    stats.compared += 1;
    if (row.ft_home === other.ft_home && row.ft_away === other.ft_away) stats.agree += 1;
    else {
      stats.disagree += 1;
      disagreements.push({ season: row.season, date: row.date, home: row.home, away: row.away, openfootball: `${row.ft_home}-${row.ft_away}`, openligadb: `${other.ft_home}-${other.ft_away}` });
    }
  }
  for (const [key, row] of rightByPair) if (!matched.has(key)) entry(row.season).onlyOpenLigaDb += 1;

  return { seasons: [...seasons.values()].sort((a, b) => a.season.localeCompare(b.season)), disagreements, unmatchedNames: [...unmatchedNames].sort() };
}
