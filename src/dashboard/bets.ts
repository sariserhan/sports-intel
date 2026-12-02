import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { Sql } from "postgres";

/**
 * Bets the owner saved from the Build a slip tab (migration 0020), written to a file for
 * research/clv.py, which scores each leg's price against the closing price. Reading needs this
 * project's own login: LeagueCred's may add a bet but never read one.
 */
export async function exportPlacedBets(sql: Sql, file = "research/out/placed.json") {
  const rows = await sql`
    select id::text, placed_at, book, slip_american, slip_price::float8 as slip_price, stake::float8 as stake, legs
    from placed_bets order by placed_at, id`;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(rows.map((row) => ({ ...row, placed_at: new Date(row.placed_at as string).toISOString() })), null, 1)}\n`);
  return `${rows.length} placed bet${rows.length === 1 ? "" : "s"} written to ${file}`;
}
