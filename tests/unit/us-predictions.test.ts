import { describe, expect, it } from "vitest";

import { renderUsPredictions, US_ENOUGH, type UsPredictions } from "../../src/dashboard/us-predictions.js";

const row = (over: Partial<UsPredictions["games"][number]> = {}) => ({
  id: "1", league: "nba", kickoff: "2026-12-04T00:30Z", home: "Boston Celtics", away: "Chicago Bulls",
  elo: 0.62, market: 0.71, engine: 0.69, at: "2026-12-03T10:40Z", ...over,
});
const data = (games = [row()]): UsPredictions => ({
  built: "2026-12-04T05:00Z", leagues: ["nba", "mens-college-basketball", "nfl", "college-football"], since: "2026-11-27T00:00Z", games,
  record: { all: { n: 40, elo: { n: 40, hit: 0.6, logloss: 0.66 }, market: { n: 40, hit: 0.55, logloss: 0.65 }, engine: { n: 40, hit: 0.55, logloss: 0.651 } } },
});

describe("basketball and American football on Predictions", () => {
  it("shows nothing until the daily run writes the file, and says so when the week is empty", () => {
    expect(renderUsPredictions(null)).toBe("");
    expect(renderUsPredictions(data([]))).toContain("No game this week yet");
  });

  it("gives each game its three home · away chances with the likelier side in bold", () => {
    const html = renderUsPredictions(data());
    expect(html).toContain("<b>62</b> · 38");
    expect(html).toContain("<b>71</b> · 29");
    expect(html).toContain("<b>69</b> · 31");
    expect(html).toContain('data-league="nba"');
    expect(html).toContain("Friday 4 December");
  });

  it("scores a played game against the engine's favourite and marks a late one", () => {
    const html = renderUsPredictions(data([row({ hs: 98, as_: 104, won: 0, late: true }), row({ id: "2", hs: 110, as_: 100, won: 1, elo: null })]));
    expect(html).toContain("98–104");
    expect(html).toContain("✕ upset");
    expect(html).toContain("✓ favourite won");
    expect(html).toContain("worked out after");
    expect(html).toContain(">none</span>");
  });

  it("puts the best log-loss in bold and warns when there are too few games", () => {
    const html = renderUsPredictions(data());
    expect(html).toContain("<b>0.650</b>");
    expect(html).toContain("too few");
    expect(US_ENOUGH).toBeGreaterThan(40);
  });

  it("escapes team names", () => {
    expect(renderUsPredictions(data([row({ home: "<script>x</script>" })]))).not.toContain("<script>x");
  });
});

it("shows NFL blend only for pregame NFL prices and retains the calibrated pick", () => {
  const nfl = row({ league: "nfl", nflBlend: 0.4981, engine: 0.6, hs: 24, as_: 14, won: 1 });
  const input = data([nfl, row({ id: "2", nflBlend: 0.55 })]);
  input.record.nfl = { n: 3, nflBlend: { n: 2, hit: 0.5, logloss: 0.628 } };
  const html = renderUsPredictions(input);
  expect(html.match(/data-tip="NFL blend:/g)).toHaveLength(1);
  expect(html).toContain("NFL blend: Boston Celtics 49.81%, Chicago Bulls 50.19%");
  expect(html).toContain("Across 2 decided games");
  expect(html).toContain("✓ favourite won");
  for (const other of [{ late: true }, { at: null }, { at: nfl.kickoff }, { nflBlend: NaN }, { league: "nba" }]) {
    expect(renderUsPredictions(data([row({ ...nfl, ...other })]))).not.toContain("NFL blend");
  }
});
