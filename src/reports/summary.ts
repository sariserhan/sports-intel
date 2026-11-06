import type { Sql } from "postgres";

/** A short state record for the run summary, so persistence is visible run to run. */
export async function stateSummary(sql: Sql) {
  const [counts] = await sql<Record<string, string>[]>`
    select (select count(*) from fixture_snapshots) as fixture_snapshots,
      (select count(*) from news_evidence) as news_headlines,
      (select count(*) from news_events where extractor_version = current_extractor()) as news_claims,
      (select count(*) from artifact_observations) as observations,
      (select count(*) from ingest_runs) as ingest_runs,
      (select count(*) from usage_snapshots) as usage_snapshots,
      (select count(*) from request_ledger) as requests,
      (select coalesce(sum(cost_usd), 0) from request_ledger) as cost_usd,
      (select pg_size_pretty(pg_database_size(current_database()))) as database_size,
      (select max(known_at)::text from news_evidence) as newest_news,
      (select min(started_at)::text from ingest_runs) as first_run`;
  const lines = Object.entries(counts ?? {}).map(([name, value]) => `| ${name} | ${value} |`);
  return ["### State", "", "| Measure | Value |", "| --- | ---: |", ...lines, ""].join("\n");
}
