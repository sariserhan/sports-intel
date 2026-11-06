import type { Sql } from "postgres";

import { matchKey } from "../forward/names.js";
import { OPENLIGADB_LEAGUES } from "../sources/openligadb/adapter.js";

/** OpenLigaDB spellings, to the name used on Wikipedia and in schedules. */
const OPENLIGADB_NAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "es.1": { "Racing Santander": "Racing de Santander", "FC Villareal": "Villarreal CF", "Deportivo A Coruña": "Deportivo de A Coruña" },
};

export type RecentCheck = { league: string; compared: number; agree: number; onlyWikipedia: number; onlyOpenLigaDb: number; disagreements: string[]; unmatched: string[]; disputedKeys: string[] };

/**
 * Two independent, community-kept feeds for the same recent matches. Pairs come
 * from the clubs alone, so a disagreement cannot hide by failing to pair.
 */
export async function crossCheckRecent(sql: Sql): Promise<RecentCheck[]> {
  const results: RecentCheck[] = [];
  for (const [shortcut, code] of Object.entries(OPENLIGADB_LEAGUES)) {
    const norm = (raw: string) => matchKey(code, OPENLIGADB_NAMES[code]?.[raw] ?? raw);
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

export async function disputedPairs(sql: Sql) {
  return new Set((await crossCheckRecent(sql)).flatMap((check) => check.disputedKeys));
}
