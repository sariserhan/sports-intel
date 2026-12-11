import type { Sql } from "postgres";

/** Emptied files must not have been fetched for this long (migration 0024 enforces the same). */
export const KEEP_FILES_DAYS = 14;
/** Tables whose deleted or emptied rows leave space only VACUUM FULL gives back to Neon's storage count. */
const COMPACTED = ["source_artifacts", "odds_snapshots", "dashboard_snapshots"] as const;

/**
 * Empties downloaded files nobody has fetched for 14 days, keeping their records and the rows read
 * from them, and keeping the Odds API's files, which the paper audit replays. Then rewrites a table
 * when at least a fifth of it is dead space, so the freed space leaves Neon's storage count.
 */
export async function pruneStorage(sql: Sql) {
  const emptied = await sql`
    update source_artifacts a set body = null, body_encoding = null, body_emptied_at = now()
    where a.body is not null and a.source_id not in ('the-odds-api-free', 'the-odds-api-scores')
      and a.first_fetched_at < now() - make_interval(days => ${KEEP_FILES_DAYS})
      and not exists (select 1 from artifact_observations o where o.artifact_id = a.id and o.observed_at >= now() - make_interval(days => ${KEEP_FILES_DAYS}))`;

  const before = await databaseBytes(sql);
  const compacted: string[] = [];
  for (const table of COMPACTED) {
    const [stats] = await sql<{ live: string; dead: string }[]>`
      select n_live_tup as live, n_dead_tup as dead from pg_stat_user_tables where relname = ${table}`;
    const dead = Number(stats?.dead ?? 0);
    if (dead >= 20 && dead >= Number(stats?.live ?? 0) / 4) {
      await sql.unsafe(`vacuum (full, analyze) ${table}`);
      compacted.push(table);
    }
  }
  return { emptied: emptied.count, compacted, databaseMb: { before: before, after: await databaseBytes(sql) } };
}

async function databaseBytes(sql: Sql) {
  const [row] = await sql<{ bytes: string }[]>`select pg_database_size(current_database()) as bytes`;
  return Math.round(Number(row!.bytes) / 1_048_576);
}
