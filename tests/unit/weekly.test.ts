import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { type Dashboard } from "../../src/dashboard/data.js";
import { renderDashboard, renderPicksPage } from "../../src/dashboard/page.js";
import { competition, loadWeekly, oneIn, renderWeekly, type Weekly, type WeeklyLeg, type WeeklySlip } from "../../src/dashboard/weekly.js";

const leg = (overrides: Partial<WeeklyLeg> = {}): WeeklyLeg => ({
  id: "1", sport: "soccer", competition: "esp.1", kickoff: "2026-12-05T20:00Z", home: "Barcelona", away: "Celta Vigo",
  market: "winner", side: "home", line: null, pick: "Barcelona to win", price: 1.1, priced_chance: 0.9, chance: 0.89,
  held_because: [], market_usable: true, market_note: null, ...overrides,
});
const slip = (legs: WeeklyLeg[]): WeeklySlip => ({
  legs: legs.length, combined_price: legs.reduce((p, l) => p * l.price, 1), chance_all_win: legs.reduce((p, l) => p * l.chance, 1),
  expected_return: 0.9, by_competition: {}, by_market: {}, picks: legs,
});

function weekly(overrides: Partial<Weekly> = {}): Weekly {
  const legs = [leg(), leg({ id: "2", sport: "basketball", competition: "nba", home: "Celtics", away: "Wizards", pick: "Celtics -7.5", market: "handicap", price: 1.9, chance: 0.62 })];
  return {
    built: "2026-12-04T05:30+00:00", window: ["2026-12-04", "2026-12-10"], target: 10,
    rules: { min_leg: 0.6, cap_mix: 4, cap_sport: 8, max_legs: 25, long_share: 0.8 },
    markets: { "soccer/winner": { name: "Winner", usable: true, n: 9000, priced: 0.7, won: 0.71, gap: 0.01 },
      "soccer/total": { name: "Total", usable: false, n: 9000, priced: 0.62, won: 0.58, gap: -0.04, why: "won 58.0% against 62.0% priced over 9000 legs" } },
    tabs: {
      mix: { title: "All sports", games: 2, unpriced: 1, candidates: 2, slips: { ten: slip(legs), long: null, by_size: { "1": 0.5, "2": 0.55 } },
        rows: [{ id: "1", sport: "soccer", competition: "esp.1", kickoff: "2026-12-05T20:00Z", home: "Barcelona", away: "Celta Vigo", form: { home: "WWLWW", away: "LDLLD" }, legs: [leg(), leg({ pick: "Over 2.5 goals", market: "total", chance: 0.6, market_usable: false })] }] },
      soccer: { title: "Football", games: 1, unpriced: 0, candidates: 1, slips: { ten: null, long: null, by_size: {} }, rows: [] },
    },
    ...overrides,
  };
}

const dashboard = () => ({
  loadedAt: new Date("2026-11-07T15:00:00Z"), runs: [], bets: [], predictions: [], leagues: [], transfer: [], counts: { usable: 0, fixtures: 0 },
  ledger: { verified: true, forecasts: 0, decisions: 0, bets: 0, oddsRows: 0, artifacts: 0 }, forward: { totals: { fixtures: 0, predictions: 0 }, freshness: [] },
  forecasts: { settled: 0, scores: [], byType: [], underdogs: [], calibration: [] },
  paper: { pause: undefined, paper: null, roiInterval: null, coverage: [], budget: { storageMb: 1, transferMb: 1, computeCuHours: 0, oddsCredits: 1 } },
}) as unknown as Dashboard;

describe("weekly picks page", () => {
  it("says when nothing has been built", () => {
    expect(renderWeekly(null)).toContain("No weekly picks yet");
  });

  it("shows one button per sport with games, All sports first, without taking over the main tabs", () => {
    const html = renderWeekly(weekly());
    expect(html.indexOf('data-sport="mix"')).toBeLessThan(html.indexOf('data-sport="soccer"'));
    expect(html).not.toContain('data-sport="hockey"');
    expect(html).not.toMatch(/class="sport-tab"[^>]*role="tab"/);
  });

  it("states a slip's chance, how often it comes in, its price and its average return", () => {
    const html = renderWeekly(weekly());
    expect(html).toContain("chance all 2 win");
    expect(html).toContain("55% of weeks");
    expect(html).toContain("Pays <b>2.09×</b>");
    expect(html).toContain("returns 0.90 per 1 staked");
    expect(html).toContain("Basketball 1");
  });

  it("explains an empty slip instead of drawing one", () => {
    expect(renderWeekly(weekly())).toContain("No set of legs that passed every check pays 10×");
  });

  it("marks legs from a market that failed the history test", () => {
    const html = renderWeekly(weekly());
    expect(html).toContain("Not used");
    expect(html).toContain("chip dim");
  });

  it("escapes team names", () => {
    const html = renderWeekly(weekly({ tabs: { mix: { ...weekly().tabs.mix!, rows: [{ ...weekly().tabs.mix!.rows[0]!, home: "<img src=x onerror=alert(1)>" }] } } }));
    expect(html).not.toContain("<img src=x");
  });

  it("puts Picks first on the dashboard and keeps the model's slips", () => {
    const page = renderDashboard(dashboard(), { weekly: weekly() });
    expect(page.indexOf('data-panel="picks"')).toBeLessThan(page.indexOf('data-panel="slips"'));
    expect(page).toContain("Model slips");
    expect(renderDashboard(dashboard())).toContain("No weekly picks yet");
  });

  it("renders the picks alone for a preview", () => {
    expect(renderPicksPage(weekly())).toContain("<title>Sports Intel picks</title>");
  });

  it("reads a saved file and refuses an unreadable one", () => {
    const dir = mkdtempSync(join(tmpdir(), "weekly-"));
    writeFileSync(join(dir, "good.json"), JSON.stringify(weekly()));
    writeFileSync(join(dir, "bad.json"), "{not json");
    expect(loadWeekly(join(dir, "good.json"))?.target).toBe(10);
    expect(loadWeekly(join(dir, "bad.json"))).toBeNull();
    expect(loadWeekly(join(dir, "missing.json"))).toBeNull();
  });

  it("reads small chances as weeks", () => {
    expect(oneIn(0.0877)).toBe("1 week in 11");
    expect(oneIn(0.6)).toBe("60% of weeks");
    expect(competition("tur.1")).toBe("Süper Lig");
    expect(competition("unknown.1")).toBe("unknown.1");
  });
});
