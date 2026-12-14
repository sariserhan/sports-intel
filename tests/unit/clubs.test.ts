import { describe, expect, it } from "vitest";

import { CLUBS_SCRIPT, renderLeagues, renderTeams, renderTop } from "../../src/dashboard/clubs.js";

type Game = { sport: string; home: { id?: string | null; name: string }; away: { id?: string | null; name: string } };
type Star = { slug: string; name: string; logo: string | null; sport: string | null; espnId: string | null };
const C = new Function(`${CLUBS_SCRIPT}; return CLUBS_LOGIC;`)() as {
  readTeams(raw: string | null): Star[];
  orderLeagues<T extends { sport: string; code: string }>(leagues: T[], starred: Set<string>): T[];
  ordinal(n: number): string; resultOf(a: number | null, b: number | null): string | null;
  byDay<T extends { kickoff: string }>(list: T[]): Array<{ day: string; items: T[] }>;
  sides(sport: string): string[]; mineOf(game: Game, teams: Star[]): boolean;
  ranksOf(top: Array<{ slug: string | null; rank: number }>): Map<string, { rank: number }>;
  weekGames(leagues: Array<{ league: { slug: string }; top: Array<{ slug: string | null; rank: number }>; games: Array<{ kickoff: string }> }>): Array<{ kickoff: string; league: { slug: string } }>;
  clash(game: { home: { slug: string }; away: { slug: string } }, ranks: Map<string, unknown>): boolean;
  words(name: string): string[];
  boardGameOf(f: { espnId: string | null; kickoff: string; home: { name: string }; away: { name: string } }, code: string, games: Array<{ id: string; competition: string; kickoff: string; home: string; away: string }> | undefined): { id: string } | null;
  legGroups(g: { legs: Array<{ m: string; s: string }> }): Array<{ m: string; title: string; legs: Array<{ s: string }> }>;
  tally(meetings: Array<{ home: string; away: string; hs: string; as: string }>, name: string): { won: number; drawn: number; lost: number };
  compName(c: string | null): string;
};

describe("the Top 3 tab's logic", () => {
  const top = [{ slug: "arsenal", rank: 1 }, { slug: "man-city", rank: 2 }, { slug: null, rank: 3 }];
  it("ranks the top three by slug, skipping a club LeagueCred does not know", () => {
    const ranks = C.ranksOf(top);
    expect([...ranks.keys()]).toEqual(["arsenal", "man-city"]);
    expect(C.clash({ home: { slug: "arsenal" }, away: { slug: "man-city" } }, ranks)).toBe(true);
    expect(C.clash({ home: { slug: "arsenal" }, away: { slug: "fulham" } }, ranks)).toBe(false);
  });
  it("merges every league's week in kickoff order for By day", () => {
    const week = C.weekGames([
      { league: { slug: "premier-league" }, top, games: [{ kickoff: "2026-12-20T15:00:00Z" }] },
      { league: { slug: "nba" }, top: [], games: [{ kickoff: "2026-12-19T00:00:00Z" }, { kickoff: "2026-12-21T00:00:00Z" }] },
    ]);
    expect(week.map((g) => g.league.slug)).toEqual(["nba", "premier-league", "nba"]);
  });
  const board = [
    { id: "401", competition: "eng.1", kickoff: "2026-12-20T17:30Z", home: "Manchester City", away: "Arsenal" },
    { id: "402", competition: "eng.1", kickoff: "2026-12-20T17:30Z", home: "Manchester United", away: "Chelsea" },
    { id: "403", competition: "tur.1", kickoff: "2026-12-19T17:00Z", home: "Fenerbahce", away: "Galatasaray" },
  ];
  it("finds a game on the priced board by its ESPN event, else by competition, kickoff and both teams", () => {
    const f = (espnId: string | null, home: string, away: string, kickoff = "2026-12-20T17:30:00.000Z") => ({ espnId, kickoff, home: { name: home }, away: { name: away } });
    expect(C.boardGameOf(f("402", "x", "y"), "eng.1", board)?.id).toBe("402");
    expect(C.boardGameOf(f(null, "Manchester City", "Arsenal"), "eng.1", board)?.id).toBe("401");
    // LeagueCred's accents and ESPN's plain spelling are the same club.
    expect(C.boardGameOf(f(null, "Fenerbahçe", "Galatasaray", "2026-12-19T16:00:00.000Z"), "tur.1", board)?.id).toBe("403");
    expect(C.boardGameOf(f(null, "Arsenal", "Manchester City"), "eng.1", board)).toBeNull();
    expect(C.boardGameOf(f(null, "Manchester City", "Arsenal", "2026-12-21T17:30:00.000Z"), "eng.1", board)).toBeNull();
    expect(C.boardGameOf(f(null, "Manchester City", "Arsenal"), "eng.1", undefined)).toBeNull();
    expect(C.words("FC Bayern München")).toEqual(["bayern", "munchen"]);
    expect(C.boardGameOf(f(null, "Brighton & Hove Albion", "Chelsea"), "eng.1", [{ id: "9", competition: "eng.1", kickoff: "2026-12-20T17:30Z", home: "Brighton", away: "Chelsea" }])?.id).toBe("9");
    // A derby the other way round is not this game.
    expect(C.boardGameOf(f(null, "Manchester United", "Manchester City"), "eng.1", [{ id: "8", competition: "eng.1", kickoff: "2026-12-20T17:30Z", home: "Manchester City", away: "Manchester United" }])).toBeNull();
  });
  it("groups a board game's legs by market, result first", () => {
    const groups = C.legGroups({ legs: [{ m: "total", s: "over" }, { m: "winner", s: "home" }, { m: "winner", s: "away" }, { m: "corners", s: "over" }] });
    expect(groups.map((g) => [g.m, g.legs.length])).toEqual([["winner", 2], ["total", 1], ["other", 1]]);
  });
  it("tallies ESPN's meetings from one side, by name", () => {
    expect(C.tally([{ home: "Brighton", away: "Ipswich", hs: "2", as: "0" }, { home: "Ipswich", away: "Brighton", hs: "2", as: "2" }, { home: "Ipswich", away: "Brighton", hs: "1", as: "0" }], "Brighton")).toEqual({ won: 1, drawn: 1, lost: 1 });
  });
  it("drops the season from ESPN's competition names", () => {
    expect(C.compName("2024-25 English Premier League")).toBe("English Premier League");
    expect(C.compName("2026 MLS")).toBe("MLS");
    expect(C.compName("NBA")).toBe("NBA");
    expect(C.compName(null)).toBe("");
  });
  it("works on the admin page only", () => {
    expect(renderTop(null, null)).toContain("admin page only");
    expect(renderTop("/admin/sports-intel/leagues", "/admin/sports-intel/team")).toContain('id="tp"');
  });
});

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
