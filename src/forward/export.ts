import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Sql } from "postgres";

import { sha256 } from "../canonical.js";
import { toCsv } from "../export/modeling.js";
import { logTransfer } from "../reports/budget.js";
import { linkOddsEvents } from "../sources/odds/link.js";
import { buildForwardData, recordFreshness } from "./dataset.js";

export const FORWARD_MODEL_VERSION = "m3-1";

/**
 * Writes what the frozen models may see today. This includes results from the old
 * holdout period, which is fine now that it has been used, and the access is logged
 * against the frozen config so it stays on the record.
 */
export async function exportForward(sql: Sql, directory: string, today = new Date()) {
  const frozen = (await readFile("research/frozen_config.json", "utf8")).trim();
  const configHash = sha256(frozen);
  const codeRef = (JSON.parse(frozen) as { code_ref: string }).code_ref;
  await sql`insert into holdout_access (config_hash, code_ref, purpose)
    values (${configHash}, ${codeRef}, 'forward forecasting with the frozen config, after evaluation') on conflict do nothing`;

  await linkOddsEvents(sql);
  const data = await buildForwardData(sql, today);
  await recordFreshness(sql, data.freshness);

  await mkdir(directory, { recursive: true });
  const csv = toCsv([...data.history, ...data.upcoming]);
  await writeFile(join(directory, "forward-matches.csv"), csv);
  await logTransfer(sql, "forward-export", Buffer.byteLength(csv));
  await writeFile(join(directory, "forward-context.json"), JSON.stringify({ asOf: today.toISOString(), configHash, freshness: data.freshness, skips: data.skips, join: data.join, kickoffs: data.kickoffs }, null, 1));
  return { history: data.history.length, upcoming: data.upcoming.length, skipped: data.skips.length, freshness: data.freshness.map((row) => `${row.code} ${row.status} ${row.lastResultDate}`), disputed: data.join.disputed };
}
