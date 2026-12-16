import type { Sql } from "postgres";

import { runIngest } from "../ingest/pipeline.js";
import { extractNews } from "../news/run.js";
import { syncRegistry } from "../registry/sync.js";
import { resolveTeams } from "../resolve/teams.js";
import { OddsApiScoresAdapter } from "../sources/odds/scores.js";
import { OddsApiAdapter } from "../sources/odds/theoddsapi.js";
import { registerStudy } from "../paper/run.js";
import { recordResolutions } from "../reports/crosscheck.js";
import { checkLicenses } from "../compliance/licenses.js";
import { FootballTxtAdapter } from "../sources/footballtxt/adapter.js";
import { GdeltGkgAdapter } from "../sources/gdelt/adapter.js";
import { LeagueCredContractAdapter, LeagueCredExportAdapter } from "../sources/leaguecred/contract.js";
import { readExport } from "../sources/leaguecred/export.js";
import { OpenfootballCatchUpAdapter, OpenfootballNewCompetitionsAdapter } from "../sources/openfootball/adapter.js";
import { OpenLigaDbAdapter } from "../sources/openligadb/adapter.js";
import { WikipediaResultsAdapter } from "../sources/wikipedia/adapter.js";
import { WikidataClubsAdapter, WikidataSquadsAdapter, resolveWikidataClubs } from "../sources/wikidata/adapter.js";
import type { CollectStep } from "./collect.js";

const WIKIDATA_REFRESH_DAYS = 7;

/** Bundesliga seasons start in August; both sides of a summer are worth asking about. */
export function currentSeasons(now: Date) {
  const year = now.getUTCFullYear();
  return now.getUTCMonth() >= 6 ? [year] : [year - 1];
}

export function footballSeason(now: Date) {
  const [start] = currentSeasons(now);
  return `${start}-${String(start! + 1).slice(-2)}`;
}

async function wikidataIsDue(sql: Sql, now: Date) {
  const [latest] = await sql<{ at: Date | null }[]>`select max(started_at) as at from ingest_runs where source_id = 'wikidata'`;
  return !latest?.at || now.getTime() - latest.at.getTime() > WIKIDATA_REFRESH_DAYS * 86_400_000;
}

export function dailySteps(sql: Sql, env: { contractUrl?: string; exportFile?: string; oddsApiKey?: string }, now = new Date()): CollectStep[] {
  return [
    { name: "registry", run: () => syncRegistry(sql) },
    { name: "paper-study", run: () => registerStudy(sql, process.env.GITHUB_SHA ?? "local") },
    { name: "resolutions", run: () => recordResolutions(sql) },
    {
      name: "leaguecred",
      run: async () => {
        if (env.contractUrl) return runIngest(sql, new LeagueCredContractAdapter(env.contractUrl));
        if (env.exportFile) return runIngest(sql, new LeagueCredExportAdapter(await readExport(env.exportFile)));
        return { skipped: "No contract URL or export file is configured." };
      },
    },
    { name: "openfootball", run: () => runIngest(sql, new OpenfootballCatchUpAdapter()) },
    // Once per newly mapped competition: its seasons from the last commit read (nothing to do after).
    { name: "openfootball-new", run: () => runIngest(sql, new OpenfootballNewCompetitionsAdapter()) },
    { name: "licenses", run: () => checkLicenses(sql) },
    { name: "openfootball-country", run: () => runIngest(sql, new FootballTxtAdapter([footballSeason(now)])) },
    { name: "wikipedia-results", run: () => runIngest(sql, new WikipediaResultsAdapter()) },
    { name: "openligadb", run: () => runIngest(sql, new OpenLigaDbAdapter(currentSeasons(now), ["bl1", "pl", "la1"])) },
    {
      name: "wikidata",
      run: async () => {
        if (!await wikidataIsDue(sql, now)) return { skipped: `Refreshed within ${WIKIDATA_REFRESH_DAYS} days.` };
        const clubs = await runIngest(sql, new WikidataClubsAdapter());
        const resolved = await resolveWikidataClubs(sql);
        const squads = await runIngest(sql, new WikidataSquadsAdapter());
        return { clubs: clubs.status, resolved, squads: squads.status, status: clubs.status === "failed" || squads.status === "failed" ? "failed" : "succeeded" };
      },
    },
    { name: "resolve-teams", run: () => resolveTeams(sql) },
    { name: "gdelt", run: () => runIngest(sql, new GdeltGkgAdapter()) },
    { name: "extract-news", run: () => extractNews(sql) },
    {
      name: "odds",
      run: () => env.oddsApiKey ? runIngest(sql, new OddsApiAdapter(env.oddsApiKey)) : Promise.resolve({ skipped: "ODDS_API_KEY is not set, so no market prices exist." }),
    },
    {
      name: "scores",
      run: () => env.oddsApiKey ? runIngest(sql, new OddsApiScoresAdapter(env.oddsApiKey)) : Promise.resolve({ skipped: "ODDS_API_KEY is not set, so no scores were checked." }),
    },
  ];
}
