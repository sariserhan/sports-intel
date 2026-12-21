import type { Sql } from "postgres";

import { databaseBytes } from "./usage.js";

/** Neon Free, with margin. Going over transfer or compute suspends the database for the month. */
export const LIMITS = { storageMb: 1024, stopStorageMb: 800, transferMb: 5120, stopTransferMb: 4000, computeCuHours: 100, stopComputeCuHours: 80, assumedCu: 0.25 } as const;

export class BudgetError extends Error {}

// Each promotion closes the previous project's interval. A return to that
// project in the same month must still count its earlier usage.
function projectTransfers(sql: Sql) {
  return sql`with boundaries as (
    select id, split_part(kind, ':', 2) project from transfer_log where kind like 'handover-from:%'
  )
  select l.* from transfer_log l
  where l.kind not like 'handover-from:%' and (
    current_setting('neon.project_id', true) is null or
    coalesce((select project from boundaries where id > l.id order by id limit 1),
      current_setting('neon.project_id', true)) = current_setting('neon.project_id', true)
  )`;
}

// Before incremental exports the CSV size was also logged for measured runs.
// A project total is a cumulative reading, never another operation to sum.
export async function transferRows(sql: Sql, now = new Date()) {
  const month = now.toISOString().slice(0, 7) + "-01T00:00:00Z";
  return sql<{ kind: string; runs: string; bytes: string }[]>`
    with logs as (
      select kind, bytes, recorded_at from (${projectTransfers(sql)}) project_logs
      where recorded_at >= ${month}::timestamptz and recorded_at < ${month}::timestamptz + interval '1 month'
    ), operations as (
      select * from logs l where kind <> 'neon-total' and
        (kind <> 'forward-export' or not exists (select 1 from logs m where m.kind = 'wire-out:forward:export'
          and m.recorded_at between l.recorded_at and l.recorded_at + interval '2 minutes'))
    ), readings as (
      select bytes - coalesce((select sum(o.bytes) from operations o where o.kind not like 'wire-in:%'
        and o.recorded_at <= l.recorded_at), 0) as gap from logs l where kind = 'neon-total'
    )
    select kind, count(*) as runs, sum(bytes)::text as bytes from operations group by kind
    union all select 'unattributed (estimate)', count(*), max(gap)::text from readings having max(gap) > 0`
    .then(rows => [...rows].sort((a, b) => Number(b.bytes) - Number(a.bytes)));
}

// Only the project API includes external readers. It can lag behind live usage.
export async function sampleNeon(sql: Sql) {
  const { NEON_API_KEY: key, NEON_PROJECT_ID: project } = process.env;
  if (!key || !project) return;
  try {
    const response = await fetch("https://console.neon.tech/api/v2/projects/" + encodeURIComponent(project), {
      headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(8000), redirect: "error",
    });
    if (!response.ok) throw new Error();
    const data = await response.json() as { project?: { data_transfer_bytes?: number } };
    const total = data.project?.data_transfer_bytes;
    if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0) throw new Error();
    await logTransfer(sql, "neon-total", total);
  } catch { console.warn("::warning::Neon usage reading unavailable. Using recorded transfers."); }
}

export async function monthlyBudget(sql: Sql, now = new Date()) {
  const month = `${now.toISOString().slice(0, 7)}-01`;
  const transfer = (await transferRows(sql, now)).reduce((sum, row) => row.kind.startsWith("wire-in:") ? sum : sum + Number(row.bytes), 0);
  const [row] = await sql<{ seconds: string; credits: number | null }[]>`
    select
      (select coalesce(sum(extract(epoch from o.finished_at - r.started_at)), 0) from ingest_runs r join ingest_run_outcomes o on o.run_id = r.id where r.started_at >= ${month}) as seconds,
      (select used from odds_quota_log where recorded_at >= ${month} order by recorded_at desc, id desc limit 1) as credits`;
  return {
    storageMb: Math.round((await databaseBytes(sql)) / 1_048_576),
    transferMb: Math.round(transfer / 1_048_576),
    computeCuHours: Number(((Number(row?.seconds ?? 0) / 3600) * LIMITS.assumedCu).toFixed(2)),
    oddsCredits: row?.credits ?? 0,
  };
}

/** Pure, so the limits can be tested. Transfer and compute are estimates; the Neon console is the record. */
export function budgetBreaches(budget: Awaited<ReturnType<typeof monthlyBudget>>) {
  return [
    budget.storageMb > LIMITS.stopStorageMb ? `storage ${budget.storageMb} MB over ${LIMITS.stopStorageMb}` : null,
    budget.transferMb > LIMITS.stopTransferMb ? `transfer ${budget.transferMb} MB over ${LIMITS.stopTransferMb}` : null,
    budget.computeCuHours > LIMITS.stopComputeCuHours ? `compute ${budget.computeCuHours} CU-hours over ${LIMITS.stopComputeCuHours}` : null,
  ].filter((breach): breach is string => breach !== null);
}

export async function assertBudget(sql: Sql) {
  const breaches = budgetBreaches(await monthlyBudget(sql));
  if (breaches.length) throw new BudgetError(`Free-tier guard: ${breaches.join("; ")}. Collection stopped.`);
}

export async function logTransfer(sql: Sql, kind: string, bytes: number) {
  await sql`insert into transfer_log (kind, bytes) values (${kind}, ${bytes})`;
}

/** Neon's limit is on what it sends. What it receives is kept apart, so writes can still be seen. */
export async function recordWire(sql: Sql, command: string, wire: { received: number; sent: number }) {
  await logTransfer(sql, `wire-out:${command}`, wire.received);
  await logTransfer(sql, `wire-in:${command}`, wire.sent);
}

export async function transferBreakdown(sql: Sql, now = new Date()) {
  const rows = await transferRows(sql, now);
  const used = rows.reduce((sum, row) => sum + (row.kind.startsWith("wire-in:") ? 0 : Number(row.bytes)), 0);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const daily = Math.max(0, LIMITS.transferMb - used / 1_048_576) / ((end - now.getTime()) / 86_400_000);
  const [sample] = await sql`select max(recorded_at) as at from (${projectTransfers(sql)}) project_logs where kind = 'neon-total' and recorded_at >= ${now.toISOString().slice(0, 7) + "-01T00:00:00Z"}`;
  const source = sample?.at ? "Last Neon reading " + sample.at.toISOString() : "Local estimate only. External reads are missing.";
  if (used >= LIMITS.transferMb * 0.8 * 1_048_576) console.warn("::warning::Database transfer is at least 80% of the configured allowance.");
  return renderTransfer(rows.map((row) => ({ kind: row.kind, runs: Number(row.runs), bytes: Number(row.bytes) }))) + "\n\n" + source + " Remaining average budget " + daily.toFixed(1) + " MiB/day.";
}

export function renderTransfer(rows: Array<{ kind: string; runs: number; bytes: number }>) {
  const lines = rows.map((row) => `| ${row.kind} | ${row.runs} | ${(row.bytes / 1_048_576).toFixed(2)} | ${(row.bytes / row.runs / 1_048_576).toFixed(2)} |`);
  return ["### Database transfer this month", "", "`wire-` rows are measured on the socket. Inbound rows are excluded from the budget. Unattributed usage estimates the gap between Neon readings and local operations.", "", "| Operation | Times | MB | MB each |", "| --- | ---: | ---: | ---: |", ...lines].join("\n");
}
