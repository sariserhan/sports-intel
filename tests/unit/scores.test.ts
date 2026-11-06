import { describe, expect, it } from "vitest";

import { getSource } from "../../src/registry/sources.js";
import { assertUse } from "../../src/registry/sources.js";
import { CREDITS_PER_CALL, SCORES_MONTHLY_CREDITS, parseScores, scoresUrl } from "../../src/sources/odds/scores.js";
import { MONTHLY_CREDIT_CEILING } from "../../src/sources/odds/theoddsapi.js";

const event = (over: Record<string, unknown>) => ({
  id: "e", commence_time: "2026-11-06T19:47:00Z", completed: true, home_team: "Venezia", away_team: "Udinese",
  scores: [{ name: "Udinese", score: "1" }, { name: "Venezia", score: "2" }], last_update: "2026-11-06T21:50:00Z", ...over,
});
const encode = (rows: unknown[]) => new TextEncoder().encode(JSON.stringify(rows));

describe("parseScores", () => {
  it("reads the score by team name, not position", () => {
    expect(parseScores(encode([event({})]), "it.1").fixtures?.[0]).toMatchObject({ naturalKey: "oddsapi|e", ftHome: 2, ftAway: 1, status: "finished", seasonLabel: "2026-27" });
  });

  it("keeps no live or upcoming match", () => {
    expect(parseScores(encode([event({ completed: false }), event({ completed: false, scores: null })]), "it.1").fixtures).toEqual([]);
  });

  it("quarantines a completed match with no usable score", () => {
    const parsed = parseScores(encode([event({ scores: null }), event({ scores: [{ name: "Venezia", score: "2" }, { name: "Udinese", score: "x" }] })]), "it.1");
    expect(parsed.fixtures).toEqual([]);
    expect(parsed.quarantined).toHaveLength(2);
  });
});

describe("the scores source", () => {
  it("cannot train a model, and the price source still has no results role", () => {
    expect(() => assertUse("the-odds-api-scores", "ml_training")).toThrow();
    expect(getSource("the-odds-api-scores").resultsRole).toBe("cross_check");
    expect(getSource("the-odds-api-free").resultsRole).toBe("none");
  });

  it("never asks for paid history, and leaves room for a month of daily odds", () => {
    expect(scoresUrl("soccer_epl")).toMatch(/\/scores\?daysFrom=3&/);
    expect(scoresUrl("soccer_epl")).not.toContain("historical");
    expect(CREDITS_PER_CALL).toBe(2);
    expect(310 + SCORES_MONTHLY_CREDITS).toBeLessThanOrEqual(MONTHLY_CREDIT_CEILING);
  });
});
