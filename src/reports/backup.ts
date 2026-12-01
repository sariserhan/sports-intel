import postgres, { type Sql } from "postgres";

const FINGERPRINTS: ReadonlyArray<[string, string]> = [
  ["fixture_snapshots", "select md5(string_agg(content_hash, '' order by id)) as print from fixture_snapshots"],
  ["prediction_records", "select md5(string_agg(id::text || predicted_at::text || probabilities::text, '' order by id)) as print from prediction_records"],
  ["artifact_observations", "select md5(string_agg(id::text || observed_at::text, '' order by id)) as print from artifact_observations"],
];

/**
 * Logs the backup run writes to while it runs, so the live copy is always ahead of the dump:
 * backup_checks gets this check's row, usage_snapshots the usage reading, and transfer_log
 * the dump's size plus a wire row for every command after the dump (since 7 Nov 2026).
 */
const RUN_LOGS = new Set(["backup_checks", "usage_snapshots", "transfer_log"]);

async function describe(sql: Sql) {
  const tables = await sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public' order by 1`;
  const counts: Record<string, number> = {};
  for (const { tablename } of tables) {
    if (RUN_LOGS.has(tablename)) continue;
    const [row] = await sql.unsafe<{ count: string }[]>(`select count(*) from "${tablename}"`);
    counts[tablename] = Number(row?.count ?? 0);
  }
  const prints: Record<string, string | null> = {};
  for (const [name, query] of FINGERPRINTS) prints[name] = (await sql.unsafe<{ print: string | null }[]>(query))[0]?.print ?? null;
  return { counts, prints };
}

/** A backup that has never been restored is a hope. This restores one and compares it. */
export async function verifyBackup(sql: Sql, restoredUrl: string, kind: string) {
  const restored = postgres(restoredUrl, { max: 1, onnotice: () => {} });
  try {
    const left = await describe(sql);
    const right = await describe(restored);
    const differences = [...new Set([...Object.keys(left.counts), ...Object.keys(right.counts)])].filter((table) => left.counts[table] !== right.counts[table]);
    const prints = Object.keys(left.prints).filter((name) => left.prints[name] !== right.prints[name]);
    const matched = differences.length === 0 && prints.length === 0;
    await sql`insert into backup_checks (kind, matched, counts, detail)
      values (${kind}, ${matched}, ${sql.json(left.counts)}, ${matched ? null : `tables: ${differences.join(", ")}; prints: ${prints.join(", ")}`})`;
    return { matched, tables: Object.keys(left.counts).length, rows: Object.values(left.counts).reduce((sum, count) => sum + count, 0), differences, prints };
  } finally {
    await restored.end({ timeout: 2 });
  }
}
