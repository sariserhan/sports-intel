import type { Sql } from "postgres";

/** Emptied files must not have been fetched for this long (migration 0024 enforces the same). */
export const KEEP_FILES_DAYS = 14;
/** Tables whose deleted or emptied rows leave space only VACUUM FULL gives back to Neon's storage count. */
const COMPACTED = ["source_artifacts", "odds_snapshots", "dashboard_snapshots"] as const;
/** Rows take about this much more room on disk than their own bytes: page and line headers, part-filled pages. */
const PAGE_OVERHEAD = 1.15;
/** A table is rewritten when at least this much of it, and this share of it, is spare room. */
export const COMPACT_MIN_MB = 8;
export const COMPACT_MIN_SHARE = 0.2;

/**
 * Whether a table holds enough spare room to rewrite: its size on disk (rows and their long values,
 * indexes left out) against what its live rows take. Not by dead-row counts: autovacuum clears those
 * soon after a delete while the space stays counted (12 Dec: 0 dead rows, yet half the table spare).
 */
export const worthCompacting = (tableBytes: number, liveBytes: number) => {
  const spare = tableBytes - liveBytes * PAGE_OVERHEAD;
  return spare >= COMPACT_MIN_MB * 1_048_576 && spare >= tableBytes * COMPACT_MIN_SHARE;
};

/**
 * Empties downloaded files nobody has fetched for 14 days, keeping their records and the rows read
 * from them, and keeping the Odds API's files, which the paper audit replays. Then rewrites a table
 * with 8 MB and a fifth of it spare (worthCompacting), so the freed space leaves Neon's storage count.
 */
export async function pruneStorage(sql: Sql, archived?: string[]) {
  const before = await databaseBytes(sql);
  if (before >= 0.7 * 1024) {
    // Clean up even when publishing was paused. Preserve the last complete build.
    await sql`delete from dashboard_snapshots where built_at < now()-interval '2 days'
      and built_at < (select max(built_at) from dashboard_snapshots)`;
    await sql`delete from site_sections where built_at < now()-interval '2 days'
      and built_at < (select max(built_at) from site_sections)`;
  }
  const emptied = await sql`
    update source_artifacts a set body = null, body_encoding = null, body_emptied_at = now()
    where a.body is not null
      ${archived ? sql`and a.id = any(${sql.array(archived)}::uuid[])` : sql``}
      and a.source_id not in ('the-odds-api-free', 'the-odds-api-scores')
      and a.first_fetched_at < now() - make_interval(days => ${KEEP_FILES_DAYS})
      and not exists (select 1 from artifact_observations o where o.artifact_id = a.id and o.observed_at >= now() - make_interval(days => ${KEEP_FILES_DAYS}))`;

  const compacted: string[] = [];
  for (const table of COMPACTED) {
    // The table name is one of COMPACTED, never input.
    const [size] = await sql.unsafe<{ table_bytes: string; live_bytes: string | null }[]>(
      `select pg_table_size('${table}') as table_bytes, (select sum(pg_column_size(t.*)) from ${table} t) as live_bytes`);
    if (worthCompacting(Number(size!.table_bytes), Number(size!.live_bytes ?? 0)) &&
        before + Number(size!.live_bytes ?? 0) * PAGE_OVERHEAD / 1048576 < 1024) {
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
