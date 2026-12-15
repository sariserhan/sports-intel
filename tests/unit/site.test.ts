import { describe, expect, it } from "vitest";

import type { Dashboard } from "../../src/dashboard/data.js";
import { renderSiteSections, SITE_SLIP_TABS, SITE_TABS, withoutImages } from "../../src/dashboard/page.js";
import { SCOREVANE_ACTIONS, siteRows } from "../../src/dashboard/site.js";

const dashboard = () => ({
  loadedAt: new Date("2026-12-15T05:30:00Z"), runs: [], bets: [], predictions: [], leagues: [], transfer: [], counts: { usable: 0, fixtures: 0 },
  forecasts: { settled: 0, scores: [], byType: [], underdogs: [], calibration: [] }, leagueLogos: {},
  ledger: { verified: true, forecasts: 0, decisions: 0, bets: 0, oddsRows: 0, artifacts: 0 }, forward: { totals: { fixtures: 0, predictions: 0 }, freshness: [] },
}) as unknown as Dashboard;
const input = { weekly: null, review: null, books: null, usPredictions: null, footballPredictions: null, valueRecord: null, press: null, analyst: null, usAnalyst: null, myBets: null, actions: SCOREVANE_ACTIONS };

describe("public site parts", () => {
  it("drops every image tag, whatever its attributes", () => {
    expect(withoutImages(`a<img src="x.png" alt="">b<IMG\nsrc='y'>c<image-x>`)).toBe("abc<image-x>");
  });

  it("draws every public tab and nothing private", () => {
    const site = renderSiteSections(dashboard(), input);
    expect(Object.keys(site.tabs).sort()).toEqual([...SITE_TABS].sort());
    const all = Object.values(site.tabs).join("") + site.scripts.join("");
    expect(all).not.toContain("Run now");
    expect(all).not.toContain("/admin/sports-intel");
    expect(site.style).toContain("--win:");
    for (const tab of SITE_SLIP_TABS) expect(SITE_TABS).toContain(tab);
  });

  it("writes the tabs, style and both scripts before the meta record", () => {
    const rows = siteRows(dashboard(), input);
    expect(rows.map((r) => r.kind)).toEqual([...SITE_TABS.map((t) => `tab:${t}`), "style", "script:main", "script:builder", "meta"]);
    const meta = JSON.parse(rows.at(-1)!.body);
    expect(meta).toMatchObject({ builtAt: "2026-12-15T05:30:00.000Z", tabs: [...SITE_TABS], slipTabs: [...SITE_SLIP_TABS] });
    for (const r of rows) expect(r.kind).toMatch(/^[a-z0-9:_-]{1,40}$/);
  });
});
