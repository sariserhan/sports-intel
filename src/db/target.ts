export class ProductionGuardError extends Error {}

function isLocal(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

/** Neon's endpoint id, the first label of its host, without the pooler suffix. */
export function endpointId(url: string) {
  return new URL(url).hostname.split(".")[0]!.replace(/-pooler$/, "");
}

export type Access = { url: string; readOnly: boolean; reason: string };

/**
 * Decides how a command may touch a database. A machine's .env can point anywhere,
 * so a remote database is read-only here by default. Writing takes the --production
 * flag and the endpoint typed out in INTEL_PRODUCTION_CONFIRM. CI is the normal
 * writer. The session itself is read-only, so forgetting a check elsewhere cannot write.
 */
export function resolveAccess(rawUrl: string, env: Readonly<Record<string, string | undefined>>, flags: { production: boolean }): Access {
  const parsed = new URL(rawUrl);
  if (isLocal(parsed.hostname)) return { url: rawUrl, readOnly: false, reason: "local database" };
  if (env.GITHUB_ACTIONS === "true") return { url: rawUrl, readOnly: false, reason: "hosted workflow" };

  // The direct host, since a pooler cannot hold the session setting that enforces this.
  parsed.hostname = parsed.hostname.replace("-pooler.", ".");
  parsed.searchParams.delete("channel_binding");
  const url = parsed.toString();

  if (!flags.production) return { url, readOnly: true, reason: "remote database, read-only by default" };
  if (env.INTEL_PRODUCTION_CONFIRM !== endpointId(rawUrl)) {
    throw new ProductionGuardError(`--production needs INTEL_PRODUCTION_CONFIRM set to ${endpointId(rawUrl)}.`);
  }
  return { url, readOnly: false, reason: "explicit production access" };
}
