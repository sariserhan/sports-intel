import type { Sql } from "postgres";

import { assertBudget } from "../reports/budget.js";
import { assertStorageHeadroom, recordUsage } from "../reports/usage.js";

export class CollectorBusyError extends Error {}

export type CollectStep = { name: string; run: () => Promise<unknown> };
export type StepResult = { name: string; status: "succeeded" | "failed"; detail: unknown };

/** Held on one connection, so two overlapping runs cannot interleave. Needs an unpooled URL. */
const LOCK_KEY = 7_316_204;

/**
 * Runs each step in order. One failing step does not cancel the rest, and every
 * step is idempotent and catches up from what is on record, so a missed or
 * crashed day is repaired by simply running again.
 */
export async function collect(sql: Sql, steps: readonly CollectStep[], options: { storageLimitMb?: number } = {}) {
  const connection = await sql.reserve();
  try {
    const [lock] = await connection<{ held: boolean }[]>`select pg_try_advisory_lock(${LOCK_KEY}) as held`;
    if (!lock?.held) throw new CollectorBusyError("Another collector is running.");

    await assertStorageHeadroom(sql, options.storageLimitMb);
    await assertBudget(sql);
    const results: StepResult[] = [];
    for (const step of steps) {
      try {
        const detail = await step.run();
        const failed = (detail as { status?: string } | null)?.status === "failed";
        results.push({ name: step.name, status: failed ? "failed" : "succeeded", detail });
      } catch (error) {
        results.push({ name: step.name, status: "failed", detail: error instanceof Error ? error.message : String(error) });
      }
    }
    const usage = await recordUsage(sql);
    await connection`select pg_advisory_unlock(${LOCK_KEY})`;
    return { results, usage, ok: results.every((result) => result.status === "succeeded") };
  } finally {
    connection.release();
  }
}
