import { describe, expect, it } from "vitest";

import { parseBookEvents, widen, type Books } from "../../src/dashboard/books.js";
import { bookName, compare, comparedGames, renderOddsCompare } from "../../src/dashboard/odds-compare.js";

const GAME = {
  home: "Arsenal", away: "Chelsea", commence: "2026-12-20T15:00:00Z",
  books: {
    pinnacle: { home: 2.0, draw: 3.6, away: 4.0 },
    williamhill: { home: 1.95, draw: 3.4, away: 4.2 },
    onexbet: { home: 2.1, draw: 3.5, away: 3.9 },
    pmu_fr: { home: 1.9 }, // incomplete: no margin
  },
};

describe("the Odds tab's comparison", () => {
  const g = compare(GAME, "en.1", "Premier League", false);

  it("works out each bookmaker's margin and sorts the lowest first", () => {
    const pin = g.rows.find((r) => r.key === "pinnacle")!;
    expect(pin.margin).toBeCloseTo(1 / 2 + 1 / 3.6 + 1 / 4 - 1, 6);
    expect(g.rows.map((r) => r.key)).toEqual(["onexbet", "pinnacle", "williamhill", "pmu_fr"]);
    expect(g.rows.at(-1)!.margin).toBeNull();
  });

  it("finds the best price for each result and where it is", () => {
    expect(g.best.home).toEqual({ price: 2.1, keys: ["onexbet"] });
    expect(g.best.draw).toEqual({ price: 3.6, keys: ["pinnacle"] });
    expect(g.best.away).toEqual({ price: 4.2, keys: ["williamhill"] });
  });

  it("takes Pinnacle's margin out for the fair price, which adds up to exactly 100%", () => {
    const f = g.fair!;
    expect(1 / f.home! + 1 / f.draw! + 1 / f.away!).toBeCloseTo(1, 9);
    expect(f.home!).toBeGreaterThan(2.0);
  });

  it("says when the best prices together pay whatever happens", () => {
    expect(g.bestBook).toBeCloseTo(1 / 2.1 + 1 / 3.6 + 1 / 4.2, 9);
    const sure = compare({ ...GAME, books: { a: { home: 2.2, draw: 3.4, away: 3.3 }, b: { home: 1.9, draw: 4.4, away: 3.8 } } }, "en.1", "Premier League", false);
    expect(sure.bestBook!).toBeLessThan(1);
  });

  it("puts the away side first and has no draw in the US sports", () => {
    const us = compare({ home: "Celtics", away: "Spurs", commence: GAME.commence, books: { draftkings: { home: 1.6, away: 2.4 }, fanduel: { home: 1.65, away: 2.3 } } }, "basketball_nba", "NBA", true);
    expect(us.sides).toEqual(["away", "home"]);
    expect(us.rows[0]!.margin).not.toBeNull();
    expect(us.best.away!.keys).toEqual(["draftkings"]);
  });

  it("keeps only games still to play, soonest first, from both soccer and US prices", () => {
    const raw = JSON.stringify([{ home_team: "Celtics", away_team: "Spurs", commence_time: "2026-12-20T00:30:00Z", bookmakers: [
      { key: "draftkings", markets: [{ key: "h2h", outcomes: [{ name: "Celtics", price: 1.6 }, { name: "Spurs", price: 2.4 }] }] },
      { key: "fanduel", markets: [{ key: "h2h", outcomes: [{ name: "Celtics", price: 1.65 }, { name: "Spurs", price: 2.3 }] }] },
    ] }]);
    const books = {
      fetched: "2026-12-14T05:00:00Z", credits: null, note: null, soccer: {},
      sports: { basketball_nba: { at: "x", markets: ["h2h"], events: parseBookEvents(raw) } },
      wide: { "en.1": { at: "x", events: [GAME, { ...GAME, home: "Old", commence: "2026-12-01T15:00:00Z" }] } },
    } as Books;
    const games = comparedGames(books, new Date("2026-12-14T06:00:00Z"));
    expect(games.map((x) => `${x.leagueName}:${x.home}`)).toEqual(["NBA:Celtics", "Premier League:Arsenal"]);
    const html = renderOddsCompare(books, new Date("2026-12-14T06:00:00Z"));
    expect(html).toContain("Spurs <span class=\"oc-at\">@</span> Celtics");
    expect(html).toContain("1xBet");
    expect(html).not.toContain("Old");
  });

  it("keeps every bookmaker when told to, and names the ones it knows", () => {
    const raw = JSON.stringify([{ home_team: "A", away_team: "B", commence_time: GAME.commence, bookmakers: [{ key: "tipico_de", markets: [{ key: "h2h", outcomes: [{ name: "A", price: 2 }, { name: "B", price: 3 }, { name: "Draw", price: 3.2 }] }] }] }]);
    expect(Object.keys(widen(parseBookEvents(raw, null))[0]!.books)).toEqual(["tipico_de"]);
    expect(parseBookEvents(raw)[0]!.books).toEqual({});
    expect(bookName("tipico_de")).toBe("Tipico");
    expect(bookName("some_new_book")).toBe("Some New Book");
  });

  it("escapes team names", () => {
    const books = { fetched: "2026-12-14T05:00:00Z", credits: null, note: null, soccer: {}, sports: {}, wide: { "en.1": { at: "x", events: [{ ...GAME, home: "<b>x</b>" }] } } } as Books;
    expect(renderOddsCompare(books, new Date("2026-12-14T06:00:00Z"))).not.toContain("<b>x</b>");
  });
});

describe("exchanges on the Odds tab", () => {
  it("lists an exchange but never calls its pre-commission price the best", () => {
    const g = compare({ home: "A", away: "B", commence: "2026-12-20T15:00:00Z", books: { betfair_ex_eu: { home: 2.5, draw: 3.6, away: 3.4 }, pinnacle: { home: 2.3, draw: 3.4, away: 3.1 } } }, "en.1", "Premier League", false);
    expect(g.rows.map((r) => r.key)).toContain("betfair_ex_eu");
    expect(g.best.home).toEqual({ price: 2.3, keys: ["pinnacle"] });
  });
});
