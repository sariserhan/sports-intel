import type { Sql } from "postgres";

export type SourceHealth = {
  sourceId: string;
  lastRunAt: Date | null;
  lastStatus: string | null;
  latestDataAt: Date | null;
  ageHours: number | null;
  slaHours: number | null;
  stale: boolean;
  requests24h: number;
  costUsd: number;
};

/** Monitoring in one read: age against the promise, last outcome, and spend. */
export async function sourceHealth(sql: Sql, now = new Date()): Promise<SourceHealth[]> {
  const rows = await sql<{
    source_id: string; freshness_sla_hours: number | null; last_run: Date | null; last_status: string | null;
    latest: Date | null; requests: string; cost: string;
  }[]>`
    select s.source_id, s.freshness_sla_hours,
      r.started_at as last_run, o.status as last_status,
      (select coalesce(max(ob.source_published_at), max(ob.observed_at)) from artifact_observations ob
        join source_artifacts a on a.id = ob.artifact_id where a.source_id = s.source_id) as latest,
      (select count(*) from request_ledger l where l.source_id = s.source_id and l.requested_at > now() - interval '24 hours') as requests,
      (select coalesce(sum(cost_usd), 0) from request_ledger l where l.source_id = s.source_id) as cost
    from current_sources s
    left join lateral (select * from ingest_runs i where i.source_id = s.source_id order by started_at desc limit 1) r on true
    left join ingest_run_outcomes o on o.run_id = r.id
    where s.collection = 'enabled' order by s.source_id`;

  return rows.map((row) => {
    const ageHours = row.latest ? (now.getTime() - row.latest.getTime()) / 3_600_000 : null;
    return {
      sourceId: row.source_id,
      lastRunAt: row.last_run,
      lastStatus: row.last_status,
      latestDataAt: row.latest,
      ageHours,
      slaHours: row.freshness_sla_hours,
      stale: ageHours === null || (row.freshness_sla_hours !== null && ageHours > row.freshness_sla_hours),
      requests24h: Number(row.requests),
      costUsd: Number(row.cost),
    };
  });
}
