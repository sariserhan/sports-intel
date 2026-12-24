/** Server-only configuration. A partial deployment must not silently contact the source. */
export function sportsFetch(url: string, init: RequestInit, request: typeof fetch = fetch) {
  const origin = process.env.SPORTS_INTEL_FEED_ORIGIN;
  const token = process.env.SPORTS_INTEL_FEED_TOKEN;
  if (origin === undefined && token === undefined) return request(url, init);
  if (!origin || !token || token.length < 32) throw Error("Incomplete Sports Intel feed configuration");
  const host = new URL(origin);
  if (host.origin !== origin || (host.protocol !== "https:" && !(host.protocol === "http:" && host.hostname === "127.0.0.1")))
    throw Error("Expected a secure Sports Intel feed origin");
  const src = new URL(url);
  const key = src.origin === "https://site.api.espn.com" ? "site" : src.origin === "https://site.web.api.espn.com" ? "web" : null;
  if (!key) throw Error("Unknown sports source");
  return request(origin + "/v1/" + key + src.pathname + src.search, {
    ...init, redirect: "error", headers: { Accept: "application/json", Authorization: "Bearer " + token },
  });
}
