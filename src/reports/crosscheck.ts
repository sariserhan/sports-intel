import type { Sql } from "postgres";

import { matchKey } from "../forward/names.js";
import { OPENLIGADB_LEAGUES } from "../sources/openligadb/adapter.js";

/** OpenLigaDB spellings, to the name used on Wikipedia and in schedules. */
const OPENLIGADB_NAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "es.1": { "Racing Santander": "Racing de Santander", "FC Villareal": "Villarreal CF", "Deportivo A Coruña": "Deportivo de A Coruña" },
};

export function openLigaDbName(code: string, raw: string) {
  return matchKey(code, OPENLIGADB_NAMES[code]?.[raw] ?? raw);
}

export type RecentCheck = { league: string; compared: number; agree: number; onlyWikipedia: number; onlyOpenLigaDb: number; disagreements: string[]; unmatched: string[]; disputedKeys: string[] };

/**
 * Two independent, community-kept feeds for the same recent matches. Pairs come
 * from the clubs alone, so a disagreement cannot hide by failing to pair.
 */
export async function crossCheckRecent(sql: Sql): Promise<RecentCheck[]> {
  const results: RecentCheck[] = [];
  for (const [shortcut, code] of Object.entries(OPENLIGADB_LEAGUES)) {
    const norm = (raw: string) => openLigaDbName(code, raw);
    const wiki = await sql<{ home: string; away: string; ft_home: number; ft_away: number }[]>`
      select home_raw as home, away_raw as away, ft_home, ft_away from fixtures_as_of('infinity')
      where source_id = 'wikipedia-results' and competition_code = ${code} and season_label = '2026-27'
        and home_raw not like '[[%' and away_raw not like '[[%'`;
    const other = await sql<{ home: string; away: string; ft_home: number; ft_away: number }[]>`
      select home_raw as home, away_raw as away, ft_home, ft_away from fixtures_as_of('infinity')
      where source_id = 'openligadb' and competition_code = ${shortcut} and season_label = '2026-27' and status = 'finished'`;
    const wikiByPair = new Map(wiki.map((row) => [`${norm(row.home)}|${norm(row.away)}`, row]));
    const check: RecentCheck = { league: code, compared: 0, agree: 0, onlyWikipedia: 0, onlyOpenLigaDb: 0, disagreements: [], unmatched: [], disputedKeys: [] };
    const matched = new Set<string>();
    const wikiTeams = new Set(wiki.flatMap((row) => [norm(row.home), norm(row.away)]));
    for (const row of other) {
      const key = `${norm(row.home)}|${norm(row.away)}`;
      const found = wikiByPair.get(key);
      if (!found) {
        check.onlyOpenLigaDb += 1;
        for (const name of [row.home, row.away]) if (!wikiTeams.has(norm(name)) && !check.unmatched.includes(name)) check.unmatched.push(name);
        continue;
      }
      matched.add(key);
      check.compared += 1;
      if (found.ft_home === row.ft_home && found.ft_away === row.ft_away) check.agree += 1;
      else {
        check.disagreements.push(`${row.home} v ${row.away}: Wikipedia ${found.ft_home}-${found.ft_away}, OpenLigaDB ${row.ft_home}-${row.ft_away}`);
        check.disputedKeys.push(`${code}|${key}`);
      }
    }
    check.onlyWikipedia = wiki.length - matched.size;
    results.push(check);
  }
  return results;
}

/**
 * Disputes settled by evidence. A resolution needs a stated reason, because a feed
 * being outvoted proves nothing by itself.
 */
export const RESOLUTIONS = [
  {
    code: "en.1", season: "2026-27", home: "AFC Bournemouth", away: "Brentford F.C.", ftHome: 2, ftAway: 2, rejectedSource: "openligadb",
    evidence: {
      decided: "2-2",
      reason: "OpenLigaDB's own goal list has three entries, ending 2-1, where match reports name four scorers. It is missing a goal, not reporting a different match.",
      agreeing: ["openfootball-football-json (CC0)", "openfootball-country (CC0)", "wikipedia-results (CC BY-SA)"],
      corroboration: ["https://www.11v11.com/matches/afc-bournemouth-v-brentford-12-september-2026-394429/", "https://www.corrieredellosport.it/live/partita/bournemouth-brentford-2645225"],
      limits: "The Premier League's own record was not read. Press pages were read for this one fact and are not a data source.",
    },
  },
] as const;

export async function recordResolutions(sql: Sql) {
  let added = 0;
  for (const row of RESOLUTIONS) {
    added += (await sql`insert into result_resolutions (competition_code, season_label, home_key, away_key, ft_home, ft_away, rejected_source, evidence)
      values (${row.code}, ${row.season}, ${matchKey(row.code, row.home)}, ${matchKey(row.code, row.away)}, ${row.ftHome}, ${row.ftAway}, ${row.rejectedSource}, ${sql.json(row.evidence as never)})
      on conflict do nothing`).count;
  }
  return { resolutions: RESOLUTIONS.length, added };
}

export async function disputedPairs(sql: Sql) {
  const resolved = new Set((await sql<{ key: string }[]>`select competition_code || '|' || home_key || '|' || away_key as key from result_resolutions`).map((row) => row.key));
  return new Set((await crossCheckRecent(sql)).flatMap((check) => check.disputedKeys).filter((key) => !resolved.has(key)));
}
