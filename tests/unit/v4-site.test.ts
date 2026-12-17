import { readFileSync } from "node:fs";
import { z } from "zod/v4";
import { expect, it } from "vitest";
import { renderDashboard, renderSiteSections } from "../../src/dashboard/page.js";
import { siteRows } from "../../src/dashboard/site.js";
import { prepareV4, publishedSchema } from "../../src/dashboard/v4.js";
import { fixture } from "./v4-site-fixture.js";

it("preserves ScoreVane's prediction, lazy Analyst, Picks and board selectors", () => {
  const { data, input } = fixture();
  const { tabs, scripts } = renderSiteSections(data, input);
  const row = /<tr data-league="en.1" data-kick="[^"]+">([\s\S]*?)<\/tr>/.exec(tabs.predictions)?.[1] ?? "";
  expect(row).toContain('data-tip="Model: home 52.0%');
  expect(row).toContain('data-tip="V4: home 61.0%');
  expect(row).toContain('data-kind="result"');
  expect(row.match(/<td class="extra n">/g)).toHaveLength(2);
  expect(tabs.picks).toContain('data-key="77|winner|home|null"');
  expect(tabs.picks).toContain("7/7 models agree");
  const body = /<details class="an-game" data-id="77"[^>]*>[\s\S]*?<div class="an-body">([\s\S]*?)<\/div><\/details>/.exec(tabs.analyst)?.[1];
  expect(body).toContain("Player &lt;A&gt;");
  expect(body).toContain("How they play");
  expect(body).toContain("Player B");
  expect(body).toContain("replacement rating change");
  const board = JSON.parse(/id="bs-data">(.*)<\/script>/.exec(tabs.build)![1]!);
  expect(board.board.games[0]).toMatchObject({ id: "77", v4: { p: [.61,.23,.16], correlated: ["es.1"] }, legs: [{ c: .64 }] });
  expect(input.weekly.board!.games[0]!.v4).toBeUndefined();
  expect(scripts[1]).toContain("Correlation warning");
  expect(tabs.performance).toContain("V4 · experimental");
  expect(tabs.performance).toContain("LightGBM · production");
  const html = renderDashboard(data, { ...input, matchesAction: "/matches", matchAction: "/match" });
  expect(html).toContain('data-panel="performance"');
  expect(html).toContain('tabs.push(["Forecast history"');
});

it("publishes the structured version and the same timestamps as meta, excluding raw model internals", () => {
  const { data, input, raw } = fixture();
  const rows = siteRows(data, input);
  const meta = JSON.parse(rows.at(-1)!.body);
  const json = JSON.parse(rows.find(r => r.kind === meta.forecasts.kind)!.body);
  expect(publishedSchema.parse(json)).toEqual(json);
  expect(JSON.parse(readFileSync("docs/v4-site.schema.json", "utf8"))).toEqual(z.toJSONSchema(publishedSchema, { reused: "ref" }));
  expect(JSON.parse(readFileSync("docs/v4-site.example.json", "utf8"))).toEqual(json);
  expect(json).toMatchObject({ ...raw, builtAt: meta.builtAt, sources: { LightGBM: "production", V4: "experimental" } });
  expect(meta.tabs).toContain("performance");
  expect(meta.slipTabs).not.toContain("performance");
});

it("keeps production output with unavailable, invalid, stale or mismatched experimental inputs", () => {
  const { data, input, raw } = fixture();
  for (const invalid of [null, { ...raw, version: 2 }, { ...raw, generatedAt: "2027-01-11T12:00:00Z" },
    { ...raw, games: [{ ...raw.games[0], confidence: 2 }] }, { ...raw, games: [{ ...raw.games[0], kickoff: "2027-01-12T16:00:00Z" }] }]) {
    const v4 = prepareV4(invalid, data);
    const { tabs } = renderSiteSections(data, { ...input, v4 });
    expect(tabs.predictions).not.toContain('data-tip="V4:');
    expect(tabs.predictions).toContain('data-tip="Model:');
    expect(tabs.build).not.toContain('"v4":');
    expect(tabs.picks).toContain("Can go on a slip");
  }
});
