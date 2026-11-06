export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

function databaseIdentity(url: string) {
  const parsed = new URL(url);
  return `${parsed.hostname}:${parsed.port}${parsed.pathname}`;
}

/** The two systems must stay two systems. */
export function assertSeparateDatabases(intelUrl: string, contractUrl: string) {
  if (databaseIdentity(intelUrl) === databaseIdentity(contractUrl)) {
    throw new Error("INTEL_DATABASE_URL and LEAGUECRED_CONTRACT_URL point at the same database.");
  }
}
