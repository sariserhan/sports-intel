import { describe, expect, it } from "vitest";

import { openingPrices, parseBookEvents, widen, type Books } from "../../src/dashboard/books.js";
import { ageOf, american, bookName, compare, comparedGames, isUsLicensed, renderOddsCompare } from "../../src/dashboard/odds-compare.js";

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

  it("shows the real last read instead of the cache rewrite time", () => {
    const now = new Date("2026-12-19T18:00Z");
    const books = { fetched: now.toISOString(), sports: {}, soccer: {}, note: null, credits: null, lastRead: "2026-12-17T06:00Z" };
    expect(renderOddsCompare(books, now)).toContain("Current odds are unavailable");
    expect(renderOddsCompare(books, now)).toContain("Dec 17, 6:00 AM UTC");
    expect(renderOddsCompare({ ...books, lastRead: now.toISOString() }, now)).toContain("No upcoming games");
  });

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

  it("no longer shows a 'pays either way' badge", () => {
    const books = { fetched: "2026-12-14T05:00:00Z", credits: null, note: null, soccer: {}, sports: {}, wide: { "en.1": { at: "2026-12-14T05:30:00Z", events: [{ ...GAME, books: { a: { home: 2.2, draw: 3.4, away: 3.3 }, b: { home: 1.9, draw: 4.4, away: 3.8 } } }] } } } as Books;
    const html = renderOddsCompare(books, new Date("2026-12-14T06:00:00Z"));
    expect(html).toContain("oc-game");
    expect(html).not.toMatch(/Pays either way|oc-sure/);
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
      sports: { basketball_nba: { at: "2026-12-14T05:00:00Z", markets: ["h2h"], events: parseBookEvents(raw) } },
      wide: { "en.1": { at: "2026-12-14T04:00:00Z", events: [GAME, { ...GAME, home: "Old", commence: "2026-12-01T15:00:00Z" }] } },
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
    const books = { fetched: "2026-12-14T05:00:00Z", credits: null, note: null, soccer: {}, sports: {}, wide: { "en.1": { at: "2026-12-14T05:00:00Z", events: [{ ...GAME, home: "<b>x</b>" }] } } } as Books;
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

describe("American odds", () => {
  it("converts decimal prices", () => {
    expect(american(2.31)).toBe("+131");
    expect(american(1.57)).toBe("-175");
    expect(american(2)).toBe("+100");
    expect(american(1.5)).toBe("-200");
    expect(american(11)).toBe("+1000");
    expect(american(1)).toBe("–");
  });
  it("prints American by default and keeps the decimal for the switch", () => {
    const books = { fetched: "2026-12-14T05:00:00Z", credits: null, note: null, soccer: {}, sports: {}, wide: { "en.1": { at: "2026-12-14T05:30:00Z", events: [GAME] } } } as Books;
    const html = renderOddsCompare(books, new Date("2026-12-14T06:00:00Z"));
    expect(html).toContain('<span class="oc-p" data-dec="2.10">+110</span>');
    expect(html).toContain('data-ocf="american" aria-pressed="true"');
  });
});

describe("US sportsbooks only", () => {
  const NBA = { home: "Celtics", away: "Spurs", commence: "2026-12-20T00:30:00Z", books: {
    draftkings: { home: 1.6, away: 2.4 }, fanduel: { home: 1.65, away: 2.3 },
    bovada: { home: 1.7, away: 2.6 }, pinnacle: { home: 1.68, away: 2.5 }, fliff: { home: 1.75, away: 2.45 }, betfair_ex_eu: { home: 1.8, away: 2.7 },
  } };
  it("knows which books are licensed by US states", () => {
    for (const k of ["betmgm", "draftkings", "fanduel", "williamhill_us", "betrivers", "espnbet", "fanatics", "hardrockbet", "ballybet", "betparx"]) expect(isUsLicensed(k)).toBe(true);
    for (const k of ["bovada", "pinnacle", "fliff", "williamhill", "betfair_ex_eu", "onexbet"]) expect(isUsLicensed(k)).toBe(false);
  });
  it("takes the best price from licensed US books only, and from every book in the other view", () => {
    const g = compare(NBA, "basketball_nba", "NBA", true, "2026-12-19T20:00:00Z");
    expect(g.bestUs.home).toEqual({ price: 1.65, keys: ["fanduel"] });
    expect(g.bestUs.away).toEqual({ price: 2.4, keys: ["draftkings"] });
    expect(g.best.home).toEqual({ price: 1.75, keys: ["fliff"] });
    expect(g.best.away).toEqual({ price: 2.6, keys: ["bovada"] });
  });
  it("starts in the US view, marking non-US rows and the US best price", () => {
    const books = { fetched: "2026-12-19T21:00:00Z", credits: null, note: null, soccer: {}, wide: {}, sports: { basketball_nba: { at: "2026-12-19T20:00:00Z", markets: ["h2h"], events: [] } } } as unknown as Books;
    const html = renderOddsCompare({ ...books, wide: { "en.1": { at: "2026-12-19T20:00:00Z", events: [NBA] } } } as unknown as Books, new Date("2026-12-19T21:00:00Z"));
    const row = (name: string) => html.split("<tr").find((r) => r.includes(`</span> ${name}`)) ?? "";
    expect(row("DraftKings")).not.toContain("oc-int");
    expect(row("Bovada")).toContain("oc-int");
    expect(row("Fliff")).toContain("sweepstakes");
    expect(row("Fliff")).toContain("oc-int");
    expect(row("DraftKings")).toContain("oc-top-us");
    expect(html).toContain("2 US books");
  });
  it("says so when a game has no US price", () => {
    const books = { fetched: "2026-12-14T05:00:00Z", credits: null, note: null, soccer: {}, sports: {}, wide: { "en.1": { at: "2026-12-14T05:30:00Z", events: [GAME] } } } as Books;
    const html = renderOddsCompare(books, new Date("2026-12-14T06:00:00Z"));
    expect(html).toContain('<div id="oc-list" class="oc-us">');
    expect(html).toContain("No US sportsbook price for this game.");
    expect(html).toContain('data-ocb="us" aria-pressed="true"');
  });
});

describe("old prices", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  it("is fresh up to 3 hours, old up to 30, then hidden; an unknown time is never shown", () => {
    expect(ageOf("2026-12-14T09:00:00Z", now)).toBe("fresh");
    expect(ageOf("2026-12-14T08:59:00Z", now)).toBe("old");
    expect(ageOf("2026-12-14T00:00:00Z", now)).toBe("old");
    expect(ageOf("2026-12-13T06:00:00Z", now)).toBe("old");
    expect(ageOf("2026-12-13T05:59:00Z", now)).toBe("hidden");
    expect(ageOf("x", now)).toBe("hidden");
  });
  it("shows when the prices were read, with the zone, marks old ones and leaves out the stale", () => {
    const books = { fetched: "2026-12-14T11:59:00Z", credits: null, note: null, soccer: {}, sports: {}, wide: {
      "en.1": { at: "2026-12-14T07:00:00Z", events: [GAME] },
      "es.1": { at: "2026-12-13T05:00:00Z", events: [{ ...GAME, home: "Stale FC" }] },
    } } as Books;
    const html = renderOddsCompare(books, now);
    expect(html).toContain('Prices read <time class="oc-readt" datetime="2026-12-14T07:00:00.000Z">Dec 14, 7:00 AM UTC</time>');
    expect(html).not.toContain("11:59");
    expect(html).toContain('class="oc-game oc-is-old"');
    expect(html).not.toContain("Stale FC");
    expect(comparedGames(books, now).map((g) => g.home)).toEqual(["Arsenal"]);
  });
});


it("keeps the first observed price across refreshes but not rescheduled or finished games",()=>{
 const now=new Date("2026-12-19T17:00:00Z");
 const books=(at:string,home:number,commence=GAME.commence):Books=>({fetched:at,credits:null,note:null,sports:{},soccer:{},wide:{"en.1":{at,events:[{...GAME,commence,books:{...GAME.books,pinnacle:{home}}}]}}});
 const a=books("2026-12-19T15:00:00Z",1.8);
 const b=books("2026-12-19T16:00:00Z",1.9);
 b.firstSeen=openingPrices(b,a,now);
 const c=books(now.toISOString(),2);
 c.firstSeen=openingPrices(c,b,now);
 expect(renderOddsCompare(c,now)).toContain("↑ from 1.80");
 expect(renderOddsCompare(c,now)).toContain("data-book-star");
 const moved=books(now.toISOString(),2,"2026-12-20T20:00:00Z");
 moved.firstSeen=openingPrices(moved,c,now);
 expect(renderOddsCompare(moved,now)).not.toContain("↑ from");
 expect(openingPrices(c,b,new Date(GAME.commence))).toEqual({});
});
