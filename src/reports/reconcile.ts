import type { Sql } from "postgres";

import { COMPETITION_TO_LEAGUE } from "../sources/openfootball/catalog.js";
import { SOURCE_ID as OPENFOOTBALL } from "../sources/openfootball/parser.js";

export type Reconciliation = {
  comparableInLeagueCred: number;
  linked: number;
  bothFinished: number;
  scoresAgree: number;
  scoresDisagree: number;
  listForm: { compared: number; agree: number; disagree: number; zeroZeroCompared: number; zeroZeroAgree: number };
  statusGaps: number;
  byLeague: Array<{ league: string; comparable: number; linked: number }>;
  disagreements: Array<{ league: string; date: string; home: string; away: string; openfootball: string; leaguecred: string; flags: string[] }>;
};

/**
 * Compares the two independent sources where they overlap. This is an
 * identity-join use of LeagueCred's rows: ESPN-origin scores are used here to
 * measure openfootball's quality and are copied nowhere. The day window is ±1
 * because openfootball is local and LeagueCred is UTC.
 */
export async function reconcile(sql: Sql): Promise<Reconciliation> {
  const slugs = Object.values(COMPETITION_TO_LEAGUE);
  const openfootball = await sql<{
    code: string; date: string; home_raw: string; away_raw: string; status: string;
    ft_home: number | null; ft_away: number | null; quality_flags: string[];
  }[]>`
    select competition_code as code, kickoff_local_date::text as date, home_raw, away_raw, status, ft_home, ft_away, quality_flags
    from fixtures_as_of(now()) where source_id = ${OPENFOOTBALL} and kickoff_local_date >= '2026-01-01'`;
  const leaguecred = await sql<{
    slug: string; date: string; home: string; away: string; status: string; ft_home: number | null; ft_away: number | null;
  }[]>`
    select competition_code as slug, kickoff_utc::date::text as date, home_team_ref::text as home, away_team_ref::text as away, status, ft_home, ft_away
    from fixtures_as_of(now())
    where source_id = 'leaguecred-contract' and rights_source_id <> 'leaguecred-seed' and competition_code = any(${sql.array(slugs, 25)})`;
  const aliases = await sql<{ scope: string; raw_value: string; canonical_ref: string }[]>`
    select scope, raw_value, canonical_ref from current_aliases
    where entity_type = 'team' and source_id = ${OPENFOOTBALL} and state = 'resolved'`;

  const teamId = new Map(aliases.map((alias) => [`${alias.scope}|${alias.raw_value}`, alias.canonical_ref]));
  const byPairing = Map.groupBy(leaguecred, (row) => `${row.slug}|${row.home}|${row.away}`);
  const DAY = 86_400_000;
  const pairs = openfootball.flatMap((row) => {
    const league = COMPETITION_TO_LEAGUE[row.code];
    if (!league) return [];
    const home = teamId.get(`${league}|${row.home_raw}`);
    const away = teamId.get(`${league}|${row.away_raw}`);
    if (!home || !away) return [];
    return (byPairing.get(`${league}|${home}|${away}`) ?? [])
      .filter((match) => Math.abs(Date.parse(match.date) - Date.parse(row.date)) <= DAY)
      .map((match) => ({
        league, date: row.date, of_home: row.home_raw, of_away: row.away_raw, of_status: row.status,
        of_ft_home: row.ft_home, of_ft_away: row.ft_away, lc_ft_home: match.ft_home, lc_ft_away: match.ft_away,
        lc_status: match.status, flags: row.quality_flags,
      }));
  });

  const linkedByLeague = Map.groupBy(pairs, (pair) => pair.league);
  const byLeague = [...Map.groupBy(leaguecred, (row) => row.slug)]
    .map(([league, rows]) => ({ league, comparable: rows.length, linked: linkedByLeague.get(league)?.length ?? 0 }))
    .sort((left, right) => left.league.localeCompare(right.league));

  const result: Reconciliation = {
    comparableInLeagueCred: leaguecred.length,
    linked: pairs.length, bothFinished: 0, scoresAgree: 0, scoresDisagree: 0,
    listForm: { compared: 0, agree: 0, disagree: 0, zeroZeroCompared: 0, zeroZeroAgree: 0 },
    statusGaps: 0, byLeague, disagreements: [],
  };
  for (const pair of pairs) {
    const ofHas = pair.of_status === "finished" || pair.of_status === "awarded";
    if (!ofHas || pair.lc_status !== "finished") {
      result.statusGaps += 1;
      continue;
    }
    result.bothFinished += 1;
    const agree = pair.of_ft_home === pair.lc_ft_home && pair.of_ft_away === pair.lc_ft_away;
    if (agree) result.scoresAgree += 1;
    else {
      result.scoresDisagree += 1;
      result.disagreements.push({
        league: pair.league, date: pair.date, home: pair.of_home, away: pair.of_away,
        openfootball: `${pair.of_ft_home}-${pair.of_ft_away}`, leaguecred: `${pair.lc_ft_home}-${pair.lc_ft_away}`, flags: pair.flags,
      });
    }
    if (pair.flags.includes("score_list_form")) {
      result.listForm.compared += 1;
      result.listForm[agree ? "agree" : "disagree"] += 1;
      if (pair.of_ft_home === 0 && pair.of_ft_away === 0) {
        result.listForm.zeroZeroCompared += 1;
        if (agree) result.listForm.zeroZeroAgree += 1;
      }
    }
  }
  return result;
}
