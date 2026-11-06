import postgres, { type Sql } from "postgres";

// Neon's proxy drops a bare startup parameter without saying so, but passes `options` on.
const READ_ONLY = { options: "-c default_transaction_read_only=on" };

export function connect(url: string, options: { readOnly?: boolean } = {}) {
  return postgres(url, {
    max: 4, idle_timeout: 20, connect_timeout: 10, onnotice: () => {},
    ...(options.readOnly ? { connection: READ_ONLY as never } : {}),
  });
}

export class ReadOnlyNotEnforcedError extends Error {}

/** Asks the server, because a setting that was silently dropped looks just like one that worked. */
export async function assertReadOnly(sql: Sql) {
  const [row] = await sql<{ default_transaction_read_only: string }[]>`show default_transaction_read_only`;
  if (row?.default_transaction_read_only !== "on") throw new ReadOnlyNotEnforcedError("This session should be read-only, but the server says it is not. Stopping.");
}
