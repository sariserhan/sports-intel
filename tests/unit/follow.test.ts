import { describe, expect, it } from "vitest";
import { boardKey, sameTeam } from "../../src/dashboard/page.js";
import { renderFollowing } from "../../src/dashboard/follow.js";
import { followButton } from "../../src/dashboard/weekly.js";
import { BUILDER_SCRIPT, type BoardGame } from "../../src/dashboard/builder.js";
import { LIVE_SCORES_SCRIPT } from "../../src/dashboard/live-scores.js";
import type { Leg } from "../../src/dashboard/slips.js";

const game = (id: string, home: string, away: string, kickoff = "2026-12-13T15:00Z", competition = "eng.1"): BoardGame => ({
  id, sport: "soccer", competition, kind: "league", kickoff, home, away,
  legs: [
    { m: "winner", s: "home", l: null, t: `${home} to win`, p: 1.8, f: 0.52, c: 0.52, u: true },
    { m: "winner", s: "draw", l: null, t: "Draw", p: 3.6, f: 0.26, c: 0.26, u: true },
    { m: "double_chance", s: "away", l: 0.5, t: `${away} or draw`, p: 2.1, f: 0.46, c: 0.46, u: true },
    { m: "total", s: "over", l: 2.5, t: "Over 2.5 goals", p: 1.9, f: 0.5, c: 0.5, u: true },
  ],
} as unknown as BoardGame);
const leg = (side: string, home: string, away: string, kickoff = "2026-12-13T15:00:00Z", code = "en.1") =>
  ({ side, model: 0.5, market: 0.5, match: { code, home, away, kickoff: new Date(kickoff) } }) as unknown as Leg;

describe("Model slips legs on the price board", () => {
  const games = [game("1", "Fulham", "Brentford"), game("2", "Manchester City", "Manchester United"), game("3", "Arsenal", "Chelsea", "2026-12-14T16:30Z")];

  it("finds the game by league, kickoff and both teams, then the same market", () => {
    expect(boardKey(leg("home", "Fulham FC", "Brentford FC"), games)).toBe("1|winner|home|null");
    expect(boardKey(leg("draw-away", "Fulham FC", "Brentford FC"), games)).toBe("1|double_chance|away|0.5");
    expect(boardKey(leg("over", "Manchester City FC", "Manchester United FC"), games)).toBe("2|total|over|2.5");
    // Arsenal play a day later than this forecast says, so no match.
    expect(boardKey(leg("home", "Arsenal FC", "Chelsea FC"), games)).toBeNull();
  });

  it("leaves out what the board cannot take", () => {
    // "No draw" has no board market, and a market the game lacks finds nothing.
    expect(boardKey(leg("home-away", "Fulham FC", "Brentford FC"), games)).toBeNull();
    expect(boardKey(leg("away", "Fulham FC", "Brentford FC"), games)).toBeNull();
    // Another league's game of the same name is not taken.
    expect(boardKey(leg("home", "Fulham FC", "Brentford FC", "2026-12-13T15:00:00Z", "es.1"), games)).toBeNull();
    // Both Manchester sides share a word: the city's game is not mistaken for a United home game.
    expect(boardKey(leg("home", "Manchester United FC", "Manchester City FC"), games)).toBeNull();
  });

  it("matches names as the live scores do", () => {
    expect(sameTeam("St. Pauli", "FC St. Pauli")).toBe(1);
    expect(sameTeam("Bayern München", "Bayern Munich")).toBeGreaterThanOrEqual(0.5);
    expect(sameTeam("Real Madrid", "Real Sociedad")).toBeLessThan(1);
  });
});

describe("the Following tab", () => {
  it("is drawn by the page from LeagueCred, and the follow button carries the slip", () => {
    expect(renderFollowing()).toContain('id="follow-list"');
    const button = followButton("picks", "Safe <slip>", ["1|winner|home|null"]);
    expect(button).toContain('data-source="picks"');
    expect(button).toContain('data-title="Safe &#60;slip&#62;"');
    expect(button).toContain('data-keys="[&#34;1|winner|home|null&#34;]"');
    for (const part of ["drawFollows", 'method: "PATCH"', 'method: "DELETE"', "data-back=\"1080\"", "live-scores:check"]) expect(BUILDER_SCRIPT).toContain(part);
  });

  it("looks a followed leg up as far back as it asks, and on request", () => {
    expect(LIVE_SCORES_SCRIPT).toContain("back:Number(el.dataset.back)*3600e3||LOOK_BACK");
    expect(LIVE_SCORES_SCRIPT).toContain('addEventListener("live-scores:check"');
    expect(() => new Function(LIVE_SCORES_SCRIPT)).not.toThrow();
  });
});
