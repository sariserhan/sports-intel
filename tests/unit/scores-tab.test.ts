import { describe, expect, it } from "vitest";

import { SCORES_SCRIPT, renderScores, scoreLeagues } from "../../src/dashboard/scores.js";

type Side = { name: string; short: string; score: number | null };
type Game = { state: string; kickoff: string; home: Side; away: Side };
const L = new Function(`${SCORES_SCRIPT}; return SCORES_LOGIC;`)() as {
  ago(iso: string, now: number): string; week(day: string): string[];
  etDay(at: number | string): string; shiftDay(day: string, n: number): string; toInput(day: string): string; fromInput(v: string): string | null;
  playing(g: Game, now: number): boolean; scored(before: Game | undefined, after: Game): string | null; cancelled(before: Game | undefined, after: Game): string | null; banner(sport: string, side: string | null, g: Game, off?: boolean): string | null;
  visible(games: Game[] | null, liveOnly: boolean, now: number): Game[]; every(day: string, leagues: Record<string, Game[] | null>, now: number): number; safeLink(href: unknown): string | null;
  usRights(league: string): { names: string[]; part?: boolean; source: string; url: string } | null;
  usStreams(league: string, listed: string): { names: string[]; source: string; url: string } | null;
  homeChannel(byHome: { country: string; clubs: [string, string][]; other: string | null }, home: string): string | null;
};
const game = (state: string, kickoff: string, hs: number | null = null, as: number | null = null): Game => ({ state, kickoff, home: { name: "Arsenal", short: "Arsenal", score: hs }, away: { name: "Chelsea", short: "Chelsea", score: as } });

describe("the Scores tab", () => {
  it("is a script that parses and lists the page's leagues, the most followed first", () => {
    expect(() => new Function(SCORES_SCRIPT)).not.toThrow();
    const leagues = scoreLeagues();
    expect(leagues.slice(0, 3).map((l) => l.l)).toEqual(["eng.1", "esp.1", "ita.1"]);
    expect(leagues.find((l) => l.l === "nba")).toMatchObject({ s: "basketball", n: "NBA" });
    expect(leagues.find((l) => l.l === "nor.1")).toMatchObject({ s: "soccer", n: "Eliteserien", f: "🇳🇴" });
    expect(new Set(leagues.map((l) => l.l)).size).toBe(leagues.length);
    expect(leagues.map(l => l.l)).toEqual(expect.arrayContaining(["mex.1", "uefa.super_cup", "usa.open"]));
    expect(leagues.length).toBeLessThanOrEqual(80);
  });

  it("works in US Eastern days and moves between them", () => {
    expect(L.etDay(Date.parse("2026-12-13T04:30:00Z"))).toBe("20261212");
    expect(L.etDay(Date.parse("2026-12-13T05:30:00Z"))).toBe("20261213");
    expect(L.shiftDay("20261231", 1)).toBe("20270101");
    expect(L.shiftDay("20260301", -1)).toBe("20260228");
    expect(L.toInput("20261213")).toBe("2026-12-13");
    expect(L.fromInput("2026-12-13")).toBe("20261213");
    expect(L.fromInput("13/12/2026")).toBeNull();
  });

  it("reads the day again every minute while a game is in play, else every 15 minutes today", () => {
    const now = Date.parse("2026-12-13T17:00:00Z");
    const later = game("pre", "2026-12-13T20:00:00Z"), on = game("in", "2026-12-13T16:00:00Z", 1, 0), late = game("pre", "2026-12-13T16:55:00Z");
    expect(L.playing(on, now)).toBe(true);
    expect(L.playing(late, now)).toBe(true); // kicked off, ESPN not yet saying so
    expect(L.playing(later, now)).toBe(false);
    expect(L.playing(game("pre", "2026-12-13T10:00:00Z"), now)).toBe(false); // long past: postponed, not live
    expect(L.every("20261213", { "soccer/eng.1": [later, on] }, now)).toBe(60e3);
    expect(L.every("20261213", { "soccer/eng.1": [later], "basketball/nba": null }, now)).toBe(15 * 60e3);
    expect(L.every("20261210", { "soccer/eng.1": [game("post", "2026-12-10T15:00:00Z", 2, 1)] }, now)).toBe(0);
    expect(L.visible([later, on], true, now)).toEqual([on]);
    expect(L.visible([later, on], false, now)).toEqual([on, later]);
    expect(L.visible(null, false, now)).toEqual([]);
    const ended = game("post", "2026-12-13T14:00:00Z", 3, 2), later2 = game("in", "2026-12-13T16:30:00Z", 0, 0);
    expect(L.visible([ended, later, later2, on], false, now)).toEqual([on, later2, ended, later]); // in play on top, then by start time
  });

  it("flags a score that went up, with GOAL and the scorer, but not in basketball", () => {
    const before = game("in", "2026-12-13T16:00:00Z", 1, 0);
    expect(L.scored(undefined, before)).toBeNull();
    expect(L.scored(before, game("in", "x", 1, 0))).toBeNull();
    expect(L.scored(before, game("in", "x", 1, 1))).toBe("away");
    expect(L.scored(before, game("in", "x", 2, 1))).toBe("both");
    expect(L.scored(game("pre", "x"), game("in", "x", 0, 0))).toBeNull();
    const now = game("in", "x", 1, 1);
    expect(L.banner("soccer", "away", now)).toBe("GOAL! Chelsea");
    expect(L.banner("hockey", "both", now)).toBe("GOAL!");
    expect(L.banner("football", "home", now)).toBe("SCORE! Arsenal");
    expect(L.banner("basketball", "home", now)).toBeNull();
  });

  it("flags a score taken back (VAR, offside) as NO GOAL on that side", () => {
    const before = game("in", "x", 2, 1);
    expect(L.cancelled(undefined, before)).toBeNull();
    expect(L.cancelled(before, game("in", "x", 2, 1))).toBeNull();
    expect(L.cancelled(before, game("in", "x", 1, 1))).toBe("home");
    expect(L.cancelled(before, game("in", "x", 2, 2))).toBeNull();
    const now = game("in", "x", 1, 1);
    expect(L.banner("soccer", "home", now, true)).toBe("NO GOAL Arsenal");
    expect(L.banner("football", "away", now, true)).toBe("NO SCORE Chelsea");
    expect(L.banner("basketball", "home", now, true)).toBeNull();
  });

  it("shows a week of days around the chosen one, and how old a story is", () => {
    expect(L.week("20261213")).toEqual(["20261210", "20261211", "20261212", "20261213", "20261214", "20261215", "20261216"]);
    const now = Date.parse("2026-12-13T21:30:00Z");
    expect(L.ago("2026-12-13T21:24:00Z", now)).toBe("6 min ago");
    expect(L.ago("2026-12-13T18:30:00Z", now)).toBe("3 h ago");
    expect(L.ago("2026-12-10T21:30:00Z", now)).toBe("3 d ago");
    expect(L.ago("not a date", now)).toBe("");
  });

  it("opens ESPN's own pages only", () => {
    expect(L.safeLink("https://www.espn.com/soccer/match/_/gameId/1")).toBe("https://www.espn.com/soccer/match/_/gameId/1");
    expect(L.safeLink("https://espn.com.evil.example/x")).toBeNull();
    expect(L.safeLink("javascript:alert(1)")).toBeNull();
    expect(L.safeLink(null)).toBeNull();
  });

  it("works on the admin page only", () => {
    expect(renderScores(false)).toContain("admin page only");
    expect(renderScores(true)).toContain('id="sc-date"');
  });
});

describe("the Watch tab's channel by home club", () => {
  const portugal = { country: "Portugal", clubs: [["SL Benfica", "BTV"], ["Moreirense", "TVI"]] as [string, string][], other: "Sport TV" };
  it("gives a club's home games to its own channel, whatever the spelling", () => {
    expect(L.homeChannel(portugal, "Benfica")).toBe("BTV");
    expect(L.homeChannel(portugal, "Moreirense FC")).toBe("TVI");
  });
  it("gives every other game to the channel for the rest", () => {
    expect(L.homeChannel(portugal, "SC Braga")).toBe("Sport TV");
    expect(L.homeChannel(portugal, "FC Porto")).toBe("Sport TV");
  });
});

describe("the Watch tab's US season rights", () => {
  it("names beIN for the leagues it holds in the US, each with an https source", () => {
    for (const league of ["por.1", "fra.1", "fra.2", "tur.1"]) {
      const r = L.usRights(league)!;
      expect(r.names).toContain("beIN SPORTS CONNECT");
      expect(r.url).toMatch(/^https:\/\//);
    }
  });
  it("has nothing for leagues ESPN covers itself", () => {
    expect(L.usRights("eng.1")).toBeNull();
    expect(L.usRights("esp.1")).toBeNull();
  });
});

describe("the Watch tab's every-match US streamers", () => {
  it("adds Paramount+ to the UEFA competitions unless ESPN already names it", () => {
    expect(L.usStreams("uefa.champions", "CBS Sports Network")!.names).toEqual(["Paramount+"]);
    expect(L.usStreams("uefa.europa", "Paramount+, CBS Sports Network")).toBeNull();
  });
  it("gives Serie A Paramount+ and Peacock in Spanish, the Bundesliga Peacock in Spanish", () => {
    expect(L.usStreams("ita.1", "")!.names).toEqual(["Paramount+", "Peacock (Spanish)"]);
    expect(L.usStreams("ita.1", "Paramount+")!.names).toEqual(["Peacock (Spanish)"]);
    expect(L.usStreams("ger.1", "USA Network")!.names).toEqual(["Peacock (Spanish)"]);
  });
  it("leaves the Premier League and the US sports to ESPN's per-game listing", () => {
    for (const league of ["eng.1", "nfl", "nba", "mens-college-basketball"]) expect(L.usStreams(league, "")).toBeNull();
  });
});

describe("the Watch tab's EFL rights", () => {
  it("names Paramount+ for the EFL as a holder of selected matches", () => {
    for (const league of ["eng.2", "eng.3", "eng.4", "eng.league_cup"]) {
      expect(L.usRights(league)).toMatchObject({ names: ["Paramount+"], part: true });
      expect(L.usStreams(league, "")).toBeNull();
    }
  });
});
