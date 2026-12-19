import type { Sql, TransactionSql } from "postgres";

/** Under Neon Free's 1 GB per project, leaving room to act before writes fail. */
export const DEFAULT_STORAGE_LIMIT_MB = 800;

export class StorageLimitError extends Error {}

export async function databaseBytes(sql: Sql | TransactionSql) {
  const [row] = await sql<{ bytes: string }[]>`select pg_database_size(current_database()) as bytes`;
  return Number(row?.bytes ?? 0);
}

/** Stops collection before a free tier does it for us, mid-write. */
export async function assertStorageHeadroom(sql: Sql, limitMb = DEFAULT_STORAGE_LIMIT_MB) {
  const bytes = await databaseBytes(sql);
  if (bytes > limitMb * 1_048_576) {
    throw new StorageLimitError(`Database is ${(bytes / 1_048_576).toFixed(0)} MB, over the ${limitMb} MB limit. Collection stopped.`);
  }
  return bytes;
}

export async function recordUsage(sql: Sql) {
  const tables = await sql<{ name: string; bytes: string; rows: string }[]>`
    select c.relname as name, pg_total_relation_size(c.oid) as bytes, c.reltuples::bigint as rows
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' order by 2 desc`;
  const [totals] = await sql<{ artifact_bytes: string; requests: string; downloaded: string; seconds: string; cost: string }[]>`
    select
      (select coalesce(sum(byte_size), 0) from source_artifacts) as artifact_bytes,
      (select count(*) from request_ledger where requested_at > now() - interval '24 hours') as requests,
      (select coalesce(sum(bytes), 0) from request_ledger where requested_at > now() - interval '24 hours') as downloaded,
      (select coalesce(sum(extract(epoch from o.finished_at - r.started_at)), 0) from ingest_runs r join ingest_run_outcomes o on o.run_id = r.id
        where r.started_at > now() - interval '24 hours') as seconds,
      (select coalesce(sum(cost_usd), 0) from request_ledger) as cost`;

  const row = {
    database_bytes: await databaseBytes(sql),
    artifact_bytes: Number(totals?.artifact_bytes ?? 0),
    table_bytes: sql.json(Object.fromEntries(tables.map((table) => [table.name, Number(table.bytes)]))),
    table_rows: sql.json(Object.fromEntries(tables.map((table) => [table.name, Number(table.rows)]))),
    requests_24h: Number(totals?.requests ?? 0),
    downloaded_bytes_24h: Number(totals?.downloaded ?? 0),
    run_seconds_24h: Number(totals?.seconds ?? 0),
    cost_usd_total: Number(totals?.cost ?? 0),
  };
  await sql`insert into usage_snapshots ${sql(row as never)}`;
  return { ...row, table_bytes: undefined, table_rows: undefined };
}
