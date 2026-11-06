import postgres from "postgres";

export function connect(url: string, options: { readOnly?: boolean } = {}) {
  return postgres(url, {
    max: 4, idle_timeout: 20, connect_timeout: 10, onnotice: () => {},
    ...(options.readOnly ? { connection: { default_transaction_read_only: "on" } as never } : {}),
  });
}
