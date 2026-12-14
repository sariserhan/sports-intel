import { describe, expect, it } from "vitest";

import { CLUBS_SCRIPT, renderLeagues, renderTeams } from "../../src/dashboard/clubs.js";

type Game = { sport: string; home: { id?: string | null; name: string }; away: { id?: string | null; name: string } };
type Star = { slug: string; name: string; logo: string | null; sport: string | null; espnId: string | null };
const C = new Function(`${CLUBS_SCRIPT}; return CLUBS_LOGIC;`)() as {
  readTeams(raw: string | null): Star[];
  orderLeagues<T extends { sport: string; code: string }>(leagues: T[], starred: Set<string>): T[];
  ordinal(n: number): string; resultOf(a: number | null, b: number | null): string | null;
  byDay<T extends { kickoff: string }>(list: T[]): Array<{ day: string; items: T[] }>;
  sides(sport: string): string[]; mineOf(game: Game, teams: Star[]): boolean;
};

describe("the Leagues and Teams tabs' logic", () => {
  it("reads only well-formed starred clubs", () => {
    const raw = JSON.stringify([{ slug: "arsenal", name: "Arsenal", logo: "https://x/a.png", sport: "soccer", espnId: "359" }, { slug: "../x", name: "Bad" }, { slug: "spurs", name: "Spurs", logo: "javascript:alert(1)", espnId: "abc" }, 4]);
    expect(C.readTeams(raw)).toEqual([
      { slug: "arsenal", name: "Arsenal", logo: "https://x/a.png", sport: "soccer", espnId: "359" },
      { slug: "spurs", name: "Spurs", logo: null, sport: null, espnId: null },
    ]);
    expect(C.readTeams("nope")).toEqual([]);
    expect(C.readTeams(null)).toEqual([]);
  });

  it("puts the leagues starred on Matchday first", () => {
    const leagues = [{ sport: "soccer", code: "eng.1", slug: "premier-league" }, { sport: "soccer", code: "tur.1", slug: "super-lig" }, { sport: "basketball", code: "nba", slug: "nba" }];
    expect(C.orderLeagues(leagues, new Set(["basketball/nba", "soccer/tur.1"])).map((l) => l.slug)).toEqual(["super-lig", "nba", "premier-league"]);
  });

  it("says 1st, 2nd, 3rd, 11th and 22nd", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(C.ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st"]);
  });

  it("gives a result only once both scores are in", () => {
    expect(C.resultOf(2, 1)).toBe("W");
    expect(C.resultOf(1, 1)).toBe("D");
    expect(C.resultOf(0, 3)).toBe("L");
    expect(C.resultOf(null, 1)).toBeNull();
  });

  it("groups fixtures by their US Eastern day", () => {
    const groups = C.byDay([{ kickoff: "2026-12-14T01:00:00Z" }, { kickoff: "2026-12-14T15:00:00Z" }, { kickoff: "2026-12-14T23:00:00Z" }]);
    expect(groups.map((g) => [g.day, g.items.length])).toEqual([["2026-12-13", 1], ["2026-12-14", 2]]);
  });

  it("matches a starred club on Matchday by ESPN id within its sport, else by name", () => {
    const game: Game = { sport: "soccer", home: { id: "359", name: "Arsenal" }, away: { id: "363", name: "Chelsea" } };
    expect(C.mineOf(game, [{ slug: "arsenal", name: "Arsenal FC", logo: null, sport: "soccer", espnId: "359" }])).toBe(true);
    expect(C.mineOf(game, [{ slug: "x", name: "X", logo: null, sport: "basketball", espnId: "359" }])).toBe(false);
    expect(C.mineOf(game, [{ slug: "chelsea", name: "Chelsea", logo: null, sport: null, espnId: null }])).toBe(true);
    expect(C.mineOf(game, [])).toBe(false);
    expect(C.sides("hockey")).toEqual(["away", "home"]);
  });
});

describe("the Leagues and Teams tabs' shells", () => {
  it("say they work on the admin page only without LeagueCred's routes", () => {
    expect(renderLeagues(null)).toContain("admin page only");
    expect(renderTeams(null, null)).toContain("admin page only");
    expect(renderTeams("/t", null)).toContain("admin page only");
  });
  it("carry the route each tab asks", () => {
    expect(renderLeagues("/admin/sports-intel/leagues")).toContain('data-action="/admin/sports-intel/leagues"');
    expect(renderTeams("/admin/sports-intel/team", "/l")).toContain('data-action="/admin/sports-intel/team"');
  });
});
