import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { BY_CODE } from "../contract/sports-data/v1/catalog.js";

const pathPattern = /^\/v1\/(site|web)(\/apis\/(?:site\/v[23]|v2|common\/v3)\/sports\/([a-z]+)\/([a-z0-9._-]+)\/(?:scoreboard|summary|news|injuries|standings|statistics|leaders|teams(?:\/\d{1,12}(?:\/(?:schedule|roster|statistics))?)?|athletes\/\d{1,12}(?:\/overview)?))$/;
const params = new Set(["dates", "limit", "groups", "team", "fixture", "event", "week", "seasontype", "season"]);

export function upstream(raw: string) {
  if (!raw.startsWith("/v1/") || raw.length > 512) return null;
  const url = new URL(raw, "http://local");
  const match = pathPattern.exec(url.pathname);
  if (!match || BY_CODE.get(match[4]!)?.s !== match[3]) return null;
  for (const [key, value] of url.searchParams) {
    if (!params.has(key) || url.searchParams.getAll(key).length !== 1) return null;
    if (key === "fixture" ? value !== "true" : !/^\d{1,12}$/.test(value)) return null;
    if (key === "limit" && Number(value) > 1000) return null;
  }
  const host = match[1] === "site" ? "site.api.espn.com" : "site.web.api.espn.com";
  return "https://" + host + match[2] + url.search;
}

export function feedServer(secret: string, request: typeof fetch = fetch) {
  if (secret.trim().length < 32) throw Error("Set a private SPORTS_INTEL_FEED_TOKEN of at least 32 characters");
  const expected = Buffer.from("Bearer " + secret);
  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const supplied = Buffer.from(req.headers.authorization ?? "");
    if (supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) return res.writeHead(401).end();
    if (req.method !== "GET") return res.writeHead(405).end();
    const target = upstream(req.url ?? "");
    if (!target) return res.writeHead(400).end();
    try {
      const data = await request(target, { headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(7500) });
      if (!data.ok || !data.headers.get("content-type")?.includes("json")) {
        await data.body?.cancel();
        return res.writeHead(data.status === 429 ? 429 : 502).end();
      }
      const body = Buffer.from(await data.arrayBuffer());
      res.writeHead(200, { "Content-Type": "application/json" }).end(body);
    } catch { res.writeHead(502).end(); }
  });
}
