import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { Sql } from "postgres";

import { connect } from "../db/client.js";

export const VIEWER_ROLE = "leaguecred_viewer";

/**
 * Gives LeagueCred's login a fresh password and writes its connection string to
 * a file only the owner can read, so the password is never printed. Running it
 * again replaces the password, which is how it is rotated.
 */
export async function activateViewer(sql: Sql, ownerUrl: string, outFile: string) {
  const [role] = await sql<{ exists: boolean }[]>`select exists (select from pg_roles where rolname = ${VIEWER_ROLE}) as exists`;
  if (!role?.exists) throw new Error(`${VIEWER_ROLE} does not exist yet. Apply migration 0016 first.`);

  // base64url has no quote, so the literal cannot be broken out of; ALTER ROLE takes no parameters.
  const password = randomBytes(24).toString("base64url");
  await sql.unsafe(`alter role ${VIEWER_ROLE} login password '${password}'`);

  const url = new URL(ownerUrl);
  url.username = VIEWER_ROLE;
  url.password = password;
  await writeFile(outFile, `${url.toString()}\n`, { mode: 0o600 });
  return { host: url.hostname, ...(await checkViewer(url.toString())) };
}

/** What the new login can actually do, asked of the server rather than assumed. */
export async function checkViewer(viewerUrl: string) {
  const viewer = connect(viewerUrl, { readOnly: true });
  try {
    const [row] = await viewer<{ count: string }[]>`select count(*) from dashboard_snapshots`;
    const blocked = await viewer`select 1 from paper_decisions limit 1`.then(() => false, () => true);
    return { snapshots: Number(row!.count), otherTablesBlocked: blocked };
  } finally {
    await viewer.end();
  }
}
