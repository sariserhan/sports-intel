import { describe, expect, it } from "vitest";

import { renderFootballPredictions, type FootballPredictions } from "../../src/dashboard/football-predictions.js";

const data: FootballPredictions = {
  built: "2026-12-09T12:00Z", leagues: ["uefa.champions"], since: "2026-12-08T20:00Z",
  games: [
    { id: "1", league: "uefa.champions", kickoff: "2026-12-08T20:00Z", home: "Liverpool", away: "FC Porto", analyst: [0.6, 0.2, 0.2], market: [0.55, 0.25, 0.2], engine: null, hs: 2, as_: 1, won: 0 },
    { id: "2", league: "uefa.champions", kickoff: "2026-12-09T20:00Z", home: "Inter", away: "Benfica", analyst: null, market: [0.5, 0.27, 0.23], engine: [0.49, 0.27, 0.24] },
  ],
  record: { all: { n: 1, analyst: { n: 1, hit: 1, logloss: 0.511 }, market: { n: 1, hit: 1, logloss: 0.598 } }, "uefa.champions": { n: 1, analyst: { n: 1, hit: 1, logloss: 0.511 } } },
};

describe("every other football competition on Predictions", () => {
  it("shows each game's three forecasts, its score and the record, UEFA's cups by name", () => {
    const html = renderFootballPredictions(data);
    expect(html).toContain("Every other football competition");
    expect(html).toContain("Champions League");
    expect(html).toContain("<b>60</b> · 20 · 20");
    expect(html).toContain("<b>2–1</b>");
    expect(html).toContain("Liverpool won");
    // A source with no forecast says why, and the best log-loss is in bold.
    expect(html).toContain("the engine&#39;s chance was not kept");
    expect(html).toContain("<b>0.511</b>");
  });

  it("is left out when the daily run has not written the file", () => {
    expect(renderFootballPredictions(null)).toBe("");
  });
});
