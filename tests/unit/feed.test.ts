import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { expect, it, vi } from "vitest";
import { feedServer, upstream } from "../../src/feed.js";
import { sportsFetch } from "../../contract/sports-data/v1/transport.js";
import { LEAGUES } from "../../contract/sports-data/v1/catalog.js";
import { scoreboardUrl } from "../../contract/sports-data/v1/scores.js";
import { summaryUrl } from "../../contract/sports-data/v1/matches.js";

it("matches both providers for every catalog league and rejects arbitrary destinations", () => {
  for (const {s, l} of LEAGUES) {
    for (const src of [scoreboardUrl({sport:s,league:l,date:"20261224"}), summaryUrl(s,l,"123")]) {
      expect(upstream(src.replace("https://site.api.espn.com","/v1/site").replace("https://site.web.api.espn.com","/v1/web"))).toBe(src);
    }
  }
  for (const bad of ["//example.com", "/v1/site/apis/site/v2/sports/soccer/nba/news", "/v1/site/apis/site/v2/sports/soccer/eng.1/news?url=https://example.com"])
    expect(upstream(bad)).toBeNull();
});

it("authenticates locally, strips credentials upstream and never retries direct on feed failure", async () => {
  const token = randomBytes(32).toString("hex");
  const mock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({events:[]})).mockResolvedValueOnce(new Response(null,{status:403}));
  const server = feedServer(token,mock).listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("missing port");
    const origin = "http://127.0.0.1:" + address.port;
    const src = summaryUrl("soccer","eng.1","123");
    vi.stubEnv("SPORTS_INTEL_FEED_ORIGIN",origin);
    vi.stubEnv("SPORTS_INTEL_FEED_TOKEN",undefined);
    expect(() => sportsFetch(src,{})).toThrow();
    expect((await fetch(origin)).status).toBe(401);
    expect(mock).not.toHaveBeenCalled();
    vi.stubEnv("SPORTS_INTEL_FEED_TOKEN",token);
    expect(await (await sportsFetch(src,{})).json()).toEqual({events:[]});
    expect(mock.mock.calls[0]?.[0]).toBe(src);
    expect(mock.mock.calls[0]?.[1]?.headers).toEqual({Accept:"application/json"});
    expect((await sportsFetch(src,{})).status).toBe(502);
    expect(mock).toHaveBeenCalledTimes(2);
  } finally { vi.unstubAllEnvs(); server.close(); }
});
