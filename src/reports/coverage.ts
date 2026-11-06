import type { Sql } from "postgres";

import { auditAliases } from "./aliases.js";
import { auditSeasons, crossCheckBundesliga } from "./history.js";
import { reconcile } from "./reconcile.js";
import { sourceHealth } from "./status.js";

const OPENFOOTBALL = "openfootball-football-json";

const EMPTY_DOMAIN_REASON: Record<string, string> = {
  players: "No permitted player source is integrated. Wikidata is the M2 candidate.",
  availability_events: "No source with verified permission and free access was found. Nothing here is inferred.",
  news_evidence: "No news source is integrated. GDELT metadata is the M2 candidate.",
  odds_snapshots: "No free odds source with verified permission was found. football-data.co.uk has no licence; The Odds API is metered.",
  prediction_records: "No model exists. No accuracy or profitability claim can be made.",
};

/** Every number below is read from the database at report time. */
export async function buildCoverage(sql: Sql) {
  const asOf = new Date();
  const perSeason = await sql<Record<string, string>[]>`
    select competition_code as code, season_label as season, count(*) as matches,
      count(*) filter (where status = 'finished') as finished,
      count(*) filter (where status = 'scheduled') as scheduled,
      count(*) filter (where status = 'result_missing') as result_missing,
      count(*) filter (where status in ('postponed', 'cancelled', 'abandoned', 'unknown')) as not_played,
      count(*) filter (where status = 'awarded') as awarded,
      count(*) filter (where ht_home is not null) as with_ht,
      count(*) filter (where kickoff_local_time is not null) as with_time,
      count(*) filter (where 'date_outside_season' = any(quality_flags)) as bad_date
    from fixtures_as_of(now()) where source_id = ${OPENFOOTBALL}
    group by 1, 2 order by 1, 2`;

  const [totals] = await sql<Record<string, string>[]>`
    select count(*) as matches, count(*) filter (where status = 'finished') as finished,
      count(*) filter (where ht_home is not null) as with_ht,
      count(*) filter (where kickoff_local_time is not null) as with_time,
      count(*) filter (where kickoff_utc is not null) as with_utc,
      count(*) filter (where 'score_list_form' = any(quality_flags)) as list_form,
      count(*) filter (where 'score_list_form' = any(quality_flags) and ft_home = 0 and ft_away = 0) as list_form_zero,
      count(*) filter (where 'date_outside_season' = any(quality_flags)) as bad_date,
      count(*) filter (where status = 'result_missing') as result_missing,
      count(distinct competition_code) as competitions, count(distinct season_label) as seasons,
      min(kickoff_local_date)::text as first_match, max(kickoff_local_date)::text as last_match
    from fixtures_as_of(now()) where source_id = ${OPENFOOTBALL}`;

  const rights = await sql<{ rights_source_id: string; matches: string; ml: boolean; research: boolean; commercial: boolean }[]>`
    select rights_source_id, count(*) as matches,
      source_allows(rights_source_id, 'research') as research,
      source_allows(rights_source_id, 'ml_training') as ml,
      source_allows(rights_source_id, 'commercial') as commercial
    from fixtures_as_of(now()) group by 1 order by 1`;

  const [usable] = await sql<{ research: string; ml: string; commercial: string }[]>`
    select (select count(*) from usable_results(now(), 'research')) as research,
      (select count(*) from usable_results(now(), 'ml_training')) as ml,
      (select count(*) from usable_results(now(), 'commercial')) as commercial`;

  const aliasStates = await sql<{ state: string; method: string; names: string }[]>`
    select state, method, count(*) as names from current_aliases where source_id = ${OPENFOOTBALL} and entity_type = 'team' group by 1, 2 order by 1, 2`;
  const unresolved = await sql<{ scope: string; raw_value: string; state: string }[]>`
    select scope, raw_value, state from current_aliases
    where source_id = ${OPENFOOTBALL} and entity_type = 'team' and state <> 'resolved' order by scope, raw_value`;

  const leaguecred = await sql<{ rights_source_id: string; status: string; count: string }[]>`
    select rights_source_id, status, count(*) from fixtures_as_of(now()) where source_id = 'leaguecred-contract' group by 1, 2 order by 1, 2`;
  const [leaguecredRange] = await sql<{ first: string | null; last: string | null }[]>`
    select min(kickoff_utc)::date::text as first, max(kickoff_utc)::date::text as last
    from fixtures_as_of(now()) where source_id = 'leaguecred-contract' and rights_source_id <> 'leaguecred-seed'`;
  const identities = await sql<{ entity_type: string; count: string }[]>`
    select entity_type, count(*) from current_canonical group by 1 order by 1`;
  const quarantine = await sql<{ reason: string; count: string }[]>`
    select left(reason, 80) as reason, count(*) from ingest_quarantine group by 1 order by 2 desc limit 10`;
  const [versions] = await sql<{ fixtures: string; rows: string }[]>`
    select count(distinct natural_key) as fixtures, count(*) as rows from fixture_snapshots where source_id = ${OPENFOOTBALL}`;
  const [storage] = await sql<{ artifacts: string; bytes: string; observations: string; snapshots: string; requests: string; cost: string }[]>`
    select (select count(*) from source_artifacts) as artifacts, (select coalesce(sum(byte_size), 0) from source_artifacts) as bytes,
      (select count(*) from artifact_observations) as observations, (select count(*) from fixture_snapshots) as snapshots,
      (select count(*) from request_ledger) as requests, (select coalesce(sum(cost_usd), 0) from request_ledger) as cost`;

  const empty: Record<string, { rows: number; reason: string }> = {};
  for (const [table, reason] of Object.entries(EMPTY_DOMAIN_REASON)) {
    const [row] = await sql.unsafe<{ count: string }[]>(`select count(*) from ${table}`);
    empty[table] = { rows: Number(row?.count ?? 0), reason };
  }

  return {
    asOf, totals, versions, perSeason, rights, usable, aliasStates, unresolved, leaguecred, leaguecredRange, identities, quarantine, storage, empty,
    reconciliation: await reconcile(sql),
    seasons: await auditSeasons(sql),
    bundesliga: await crossCheckBundesliga(sql),
    aliasAudit: await auditAliases(sql),
    health: await sourceHealth(sql, asOf),
  };
}

export type Coverage = Awaited<ReturnType<typeof buildCoverage>>;

export function renderCoverage(report: Coverage) {
  const { totals, reconciliation: rec, storage, bundesliga } = report;
  const audited = report.seasons.filter((row) => row.expected !== null);
  const compared = bundesliga.seasons.reduce((sum, row) => sum + row.compared, 0);
  const agreed = bundesliga.seasons.reduce((sum, row) => sum + row.agree, 0);
  const pct = (part: string | number | undefined, whole: string | number | undefined) =>
    Number(whole) ? `${((Number(part) / Number(whole)) * 100).toFixed(1)}%` : "n/a";

  const lines = [
    "# Coverage and missing data",
    "",
    `Generated from the database at ${report.asOf.toISOString()} by \`pnpm intel report\`. Do not edit by hand.`,
    "",
    "## Collected",
    "",
    `- ${totals?.matches} matches across ${totals?.competitions} competitions and ${totals?.seasons} season labels, ${totals?.first_match} to ${totals?.last_match}.`,
    `- ${totals?.finished} have a played result. ${pct(totals?.with_ht, totals?.matches)} have a half-time score and ${pct(totals?.with_time, totals?.matches)} a local kickoff time.`,
    `- ${totals?.with_utc} have a UTC kickoff, because the source states no timezone and none is invented.`,
    `- ${storage?.artifacts} raw artifacts (${(Number(storage?.bytes) / 1_048_576).toFixed(1)} MiB), ${storage?.observations} observations, ${storage?.snapshots} snapshots, ${storage?.requests} HTTP attempts, $${Number(storage?.cost).toFixed(2)} spent.`,
    "",
    "## Usable by purpose",
    "",
    "| Purpose | Results usable |",
    "| --- | ---: |",
    `| Research | ${report.usable?.research} |`,
    `| ML training | ${report.usable?.ml} |`,
    `| Commercial | ${report.usable?.commercial} |`,
    "",
    "| Rights owner | Matches | Research | ML | Commercial |",
    "| --- | ---: | --- | --- | --- |",
    ...report.rights.map((row) => `| ${row.rights_source_id} | ${row.matches} | ${row.research ? "yes" : "no"} | ${row.ml ? "yes" : "no"} | ${row.commercial ? "yes" : "no"} |`),
    "",
    "## Missing",
    "",
    "| Domain | Rows | Why |",
    "| --- | ---: | --- |",
    ...Object.entries(report.empty).map(([table, value]) => `| ${table} | ${value.rows} | ${value.reason} |`),
    "",
    "## Source freshness",
    "",
    "| Source | Latest data | Age (hours) | SLA (hours) | Stale | Last run |",
    "| --- | --- | ---: | ---: | --- | --- |",
    ...report.health.map((row) => `| ${row.sourceId} | ${row.latestDataAt?.toISOString() ?? "never"} | ${row.ageHours?.toFixed(0) ?? "n/a"} | ${row.slaHours ?? "n/a"} | ${row.stale ? "**yes**" : "no"} | ${row.lastStatus ?? "never"} |`),
    "",
    "## Quality",
    "",
    `- ${totals?.list_form} scores arrive in list form, read as full-time; ${totals?.list_form_zero} of them are 0-0.`,
    `- ${totals?.bad_date} matches have a date outside their season and are excluded from use.`,
    `- ${totals?.result_missing} past matches have no result in the source.`,
    ...(report.quarantine.length ? report.quarantine.map((row) => `- Quarantined ${row.count}: ${row.reason}`) : ["- Quarantined rows: 0."]),
    "",
    "## LeagueCred overlap check",
    "",
    `LeagueCred had ${rec.comparableInLeagueCred} comparable fixtures in mapped leagues; ${rec.linked} linked to an openfootball match (${pct(rec.linked, rec.comparableInLeagueCred)}).`,
    "",
    `- Finished in both: ${rec.bothFinished}. Scores agree: ${rec.scoresAgree} (${pct(rec.scoresAgree, rec.bothFinished)}). Disagree: ${rec.scoresDisagree}.`,
    `- List-form scores compared: ${rec.listForm.compared}, agreeing: ${rec.listForm.agree}. Of those, 0-0: ${rec.listForm.zeroZeroCompared}, agreeing: ${rec.listForm.zeroZeroAgree}.`,
    `- Linked but not finished in both: ${rec.statusGaps}.`,
    "",
    "This covers only LeagueCred's window. It says nothing about the accuracy of earlier seasons.",
    "",
    "| League | LeagueCred fixtures | Linked |",
    "| --- | ---: | ---: |",
    ...rec.byLeague.map((row) => `| ${row.league} | ${row.comparable} | ${row.linked} |`),
    "",
    ...(rec.disagreements.length
      ? ["| League | Date | Match | openfootball | LeagueCred |", "| --- | --- | --- | --- | --- |",
        ...rec.disagreements.slice(0, 40).map((row) => `| ${row.league} | ${row.date} | ${row.home} v ${row.away} | ${row.openfootball} | ${row.leaguecred} |`), ""]
      : []),
    "## Historical checks",
    "",
    `A row is one version of a fixture: ${report.versions?.fixtures} fixtures have ${report.versions?.rows} versions, because a fixture gains a row when the source changes it.`,
    "",
    `- Season format audit: ${report.seasons.length} competition seasons, ${audited.length} with a checkable format, ${audited.filter((row) => row.regularMatches !== row.expected).length} with the wrong match count, ${report.seasons.reduce((sum, row) => sum + row.duplicatePairs, 0)} duplicate pairings, ${report.seasons.reduce((sum, row) => sum + row.impossibleHalfTime, 0)} impossible half-time scores.`,
    `- Bundesliga against OpenLigaDB, ${bundesliga.seasons.length} seasons: ${compared} compared, ${agreed} agree, ${bundesliga.disagreements.length} disagree, ${bundesliga.seasons.reduce((sum, row) => sum + row.onlyOpenfootball + row.onlyOpenLigaDb, 0)} in one source only.`,
    "- Only the Bundesliga has an independent check. Other leagues pass format checks, which show completeness and not that a score is true.",
    "",
    "## Team mapping audit",
    "",
    `- ${report.aliasAudit.overrides} overrides, ${report.aliasAudit.resolved} resolved names.`,
    `- Same-season collisions: ${report.aliasAudit.sameSeasonCollisions.length}${report.aliasAudit.sameSeasonCollisions.map((row) => ` (${row.season} ${row.team}: ${row.names.join(" / ")})`).join("")}.`,
    `- Country mismatches: ${report.aliasAudit.countryMismatches.length}. Ambiguous override targets: ${report.aliasAudit.duplicateTargets.length}. Unused overrides: ${report.aliasAudit.unusedOverrides.length}.`,
    `- Unresolved: ${report.aliasAudit.unresolvedNoCandidate.length} with no similar LeagueCred team, ${report.aliasAudit.unresolvedWithCandidate.length} with a similar name, kept apart pending review:`,
    "",
    ...report.aliasAudit.unresolvedWithCandidate.map((row) => `  - ${row.raw}: similar to ${row.possible.slice(0, 3).join(", ")}`),
    "",
    "## LeagueCred identities and fixtures",
    "",
    `Observed fixture range: ${report.leaguecredRange?.first ?? "none"} to ${report.leaguecredRange?.last ?? "none"}.`,
    "",
    ...report.identities.map((row) => `- ${row.entity_type}: ${row.count}`),
    ...report.leaguecred.map((row) => `- fixtures, ${row.rights_source_id}, ${row.status}: ${row.count}`),
    "",
    "## Team name resolution",
    "",
    "| State | Method | Names |",
    "| --- | --- | ---: |",
    ...report.aliasStates.map((row) => `| ${row.state} | ${row.method} | ${row.names} |`),
    "",
    ...(report.unresolved.length
      ? ["Not resolved, so these names are not linked to a LeagueCred team:", "",
        ...Object.entries(Object.groupBy(report.unresolved, (row) => row.scope)).map(([scope, rows]) => `- **${scope}**: ${(rows ?? []).map((row) => row.state === "ambiguous" ? `${row.raw_value} (ambiguous)` : row.raw_value).join(", ")}`), ""]
      : []),
    "## Per season",
    "",
    "| Code | Season | Matches | Finished | Scheduled | No result | Not played | Awarded | HT | Time | Bad date |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...report.perSeason.map((row) => `| ${row.code} | ${row.season} | ${row.matches} | ${row.finished} | ${row.scheduled} | ${row.result_missing} | ${row.not_played} | ${row.awarded} | ${row.with_ht} | ${row.with_time} | ${row.bad_date} |`),
    "",
  ];
  return lines.join("\n");
}
