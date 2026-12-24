import { expect, it, vi } from "vitest";
import { sportsReply } from "../../src/dashboard/sports.js";
import { dailySteps } from "../../src/collector/steps.js";
import type { Sql } from "postgres";

it("needs neither LeagueCred nor an upstream read for the local catalog", async () => {
  expect(dailySteps({} as Sql, {}).map(step => step.name)).not.toContain("leaguecred");
  expect(await sportsReply("/sports/leagues", {})).toMatchObject({ leagues: expect.arrayContaining([expect.objectContaining({ code: "eng.1" })]) });
});

it("rejects unknown sports, mismatched leagues and malformed identifiers before fetching", async () => {
  const request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected fetch"));
  try {
    const wrong = { sport: "soccer", league: "nba", id: "123" };
    expect(await sportsReply("/sports/live", { games: [wrong] })).toBeNull();
    expect(await sportsReply("/sports/match", wrong)).toBeNull();
    expect(await sportsReply("/sports/team", { team: "../bad" })).toBeNull();
    expect(await sportsReply("/sports/news", { leagues: [wrong] })).toBeNull();
    expect(request).not.toHaveBeenCalled();
  } finally { request.mockRestore(); }
});
