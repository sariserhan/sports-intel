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
  expect(tabs.performance).toContain("V4 · comparison");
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

import { applyVersions, comparison } from "../../src/dashboard/versions.js";
it("publishes V6 ahead of V5 core and V4 only with a validated pregame snapshot", () => {
  const {data,input}=fixture();
  const v4=input.v4!;
  const peer=v4.payload.games[0]!;
  const g={id:peer.id,key:peer.fixtureKey,league:peer.league,kickoff:peer.kickoff,
    issued:peer.issuedAt,v4Issued:peer.issuedAt,V6:[.57,.22,.21],V5:[.54,.25,.21]};
  for(const invalid of [{...g,id:"89"},{...g,V6:[.8,.7,.3]},{...g,issued:g.kickoff},{...g,v4Issued:g.kickoff}])
    expect(applyVersions(v4,data.loadedAt,[],[invalid])).toHaveLength(0);
  expect(applyVersions(v4,new Date(g.kickoff),[],[g])).toHaveLength(0);
  expect(applyVersions(v4,data.loadedAt,[],[g])).toHaveLength(1);
  v4.comparison=comparison(v4,data);
  const {tabs}=renderSiteSections(data,input);
  expect(tabs.predictions).toMatch(/V6: home 57.0%.*V5: home 54.0%.*V4: home 61.0%/s);
  expect(tabs.performance).toContain("Awaiting results");
  expect(comparison(v4,{predictions:[{...data.predictions[0]!,outcome:"home"}]})).toContain("100.0%");
  expect(applyVersions(v4,new Date(g.kickoff),[g],[])).toHaveLength(1);
});

it("scores peers on their own coverage and only pairs shared outcomes with V6", () => {
  const { data, input } = fixture();
  const archive = input.v4!;
  const first = archive.payload.games[0]!;
  const second = structuredClone(first);
  archive.byKey.set("second", second);
  first.probabilities.V6 = [.1, .2, .7];
  first.probabilities.V5 = [.3, .5, .2];
  first.probabilities["Dixon-Coles"] = [.4, .3, .3];
  const row = data.predictions[0]!;
  const html = comparison(archive, { predictions: [
    { ...row, outcome: "home" }, { ...row, key: "second", outcome: "away" },
  ] });
  for (const model of ["V3", "V3.1", "V4-LightGBM", "Bayesian", "LightGBM", "CatBoost", "Analyst"]) {
    expect(html).toContain('scope="row">' + model + '</th><td>2</td><td>50.0%</td>');
  }
  expect(html).toContain('scope="row">Dixon-Coles</th><td>1</td>');
  expect(html).toContain('<td>1</td><td>100.0%</td><td>0.0%</td>');
  expect(html).toContain('scope="row">Elo</th><td>0</td><td colspan="3">Awaiting results');
  expect(renderSiteSections(data, input).tabs.predictions).toContain('data-tip="Bayesian: home');
});
