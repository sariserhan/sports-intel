import type { Sql } from "postgres";

import { databaseBytes } from "./usage.js";

/** Neon Free, with margin. Going over transfer or compute suspends the database for the month. */
export const LIMITS = { storageMb: 1024, stopStorageMb: 800, transferMb: 5120, stopTransferMb: 4000, computeCuHours: 100, stopComputeCuHours: 80, assumedCu: 0.25 } as const;

export class BudgetError extends Error {}

export async function monthlyBudget(sql: Sql, now = new Date()) {
  const month = `${now.toISOString().slice(0, 7)}-01`;
  const [row] = await sql<{ transfer: string; seconds: string; credits: number | null }[]>`
    select (select coalesce(sum(bytes), 0) from transfer_log where recorded_at >= ${month}) as transfer,
      (select coalesce(sum(extract(epoch from o.finished_at - r.started_at)), 0) from ingest_runs r join ingest_run_outcomes o on o.run_id = r.id where r.started_at >= ${month}) as seconds,
      (select used from odds_quota_log where recorded_at >= ${month} order by recorded_at desc, id desc limit 1) as credits`;
  return {
    storageMb: Math.round((await databaseBytes(sql)) / 1_048_576),
    transferMb: Math.round(Number(row?.transfer ?? 0) / 1_048_576),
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
