import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { it, expect } from "vitest";
import { prepareV5 } from "../../src/dashboard/v5.js";
import { renderDashboard } from "../../src/dashboard/page.js";
import { siteRows } from "../../src/dashboard/site.js";
import { v5Fixture } from "./v5-fixture.js";

it("only adds the optional section and pointer, with no private feed fields", () => {
  const { data, input, v5 } = v5Fixture();
  const old = siteRows(data, input),
    rows = siteRows(data, { ...input, v5 });
  expect(rows.slice(0, -2)).toEqual(old.slice(0, -1));
  expect(rows.slice(-2).map((r) => r.kind)).toEqual(["data:v5", "meta"]);
  const meta = JSON.parse(rows.at(-1)!.body);
  expect(meta.forecastsV5.kind).toBe("data:v5");
  delete meta.forecastsV5;
  expect(meta).toEqual(JSON.parse(old.at(-1)!.body));
  const body = rows.at(-2)!.body;
  expect(body).not.toMatch(/Private player|offers|kalshi|polymarket/i);
  expect(JSON.parse(body)).toEqual(JSON.parse(readFileSync("docs/v5-site.example.json", "utf8")));
  expect(gzipSync(body).length).toBeLessThan(1500);
  const html = renderDashboard(data, { ...input, v5 });
  expect(html).toContain("Private player");
  expect(html).toContain('id="v5-toggle"');
  expect(html).toContain("V5 · experimental");
  expect(html).toContain("v5Estimate(picks,");
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Function(m[1]!)).not.toThrow();
});

it("rejects invalid, future, stale, duplicate and mismatched snapshots without relabelling other sources", () => {
  const { data, input, game, payload } = v5Fixture();
  for (const patch of [
    { id: "wrong" },
    { kickoff: game.issuedAt },
    { fixtureKey: "other" },
    { sport: "football" },
    { probabilities: { V5: [1, 1, 1] } },
    { probabilities: { V4: [0.5, 0.3, 0.2] } },
    { issuedAt: "2028-01-01T00:00:00Z" },
    { market: { ...game.market, observedAt: game.kickoff } },
  ]) {
    expect(prepareV5({ payload: { ...payload, games: [{ ...game, ...patch }] } }, data, input.v4)).toBeNull();
  }
  expect(prepareV5({ payload: { ...payload, games: [game, game] } }, data)).toBeNull();
  expect(prepareV5({ payload }, { ...data, loadedAt: new Date("2027-01-12T22:00Z") })).toBeNull();
  expect(prepareV5(null, data)).toBeNull();
});

it("keeps V5 slip estimates optional and withholds correlated and uncovered legs", () => {
  const { game } = v5Fixture();
  const estimate = new Function(readFileSync("src/dashboard/v5-slip.client.js", "utf8") + ";return v5Estimate")();
  const v = { ...game, p: game.probabilities.V5 },
    pick = { g: game, l: { m: "winner", s: "home" } };
  const evalSlip = (p: unknown[]) => estimate(p, { games: [v], correlatedLeagues: [] }, Date.parse(game.issuedAt));
  expect(evalSlip([pick])).toContain("53.0%");
  expect(evalSlip([pick, pick])).toContain("correlation");
  expect(evalSlip([{ ...pick, l: { m: "total", s: "over" } }])).toContain("incomplete");
  expect(evalSlip([{ ...pick, l: { m: "double_chance", s: "away" } }])).toContain("47.0%");
});
