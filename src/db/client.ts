import postgres from "postgres";

export function connect(url: string) {
  return postgres(url, { max: 4, idle_timeout: 20, connect_timeout: 10, onnotice: () => {} });
}
