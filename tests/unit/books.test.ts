import { describe, expect, it } from "vitest";

import { activePriceReads, attachBooks, booksAllowance, EU_BOOK_NAMES, EU_BOOKS, booksUrl, findEvent, legPrice, nameMatch, parseBookEvents, planCalls, sharpChance, type Books } from "../../src/dashboard/books.js";
import type { Board, BoardGame } from "../../src/dashboard/builder.js";

const raw = [{
  id: "e1", sport_key: "basketball_nba", commence_time: "2026-12-04T00:10:00Z", home_team: "Los Angeles Clippers", away_team: "Boston Celtics",
  bookmakers: [
    { key: "betmgm", last_update: "2026-12-03T05:20:00Z", markets: [
      { key: "h2h", last_update: "2026-12-03T05:20:00Z", outcomes: [{ name: "Los Angeles Clippers", price: 2.2 }, { name: "Boston Celtics", price: 1.7 }] },
      { key: "totals", outcomes: [{ name: "Over", price: 1.91, point: 221.5 }, { name: "Under", price: 1.91, point: 221.5 }] },
      { key: "spreads", outcomes: [{ name: "Los Angeles Clippers", price: 1.95, point: 3.5 }, { name: "Boston Celtics", price: 1.87, point: -3.5 }] }] },
    { key: "draftkings", markets: [{ key: "h2h", outcomes: [{ name: "Los Angeles Clippers", price: 2.15 }, { name: "Boston Celtics", price: 1.71 }] }] },
    { key: "bovada", markets: [{ key: "h2h", outcomes: [{ name: "Los Angeles Clippers", price: 9 }] }] },
  ],
}];

const game = (over: Partial<BoardGame> = {}): BoardGame => ({
  id: "1", sport: "basketball", competition: "nba", kickoff: "2026-12-04T00:00Z", home: "LA Clippers", away: "Boston Celtics", hold: { home: [], away: [], total: [] },
  legs: [
    { m: "winner", s: "home", l: null, t: "LA Clippers to win", p: 2.1, f: 0.46, c: 0.46, u: true },
    { m: "winner", s: "away", l: null, t: "Boston Celtics to win", p: 1.74, f: 0.54, c: 0.54, u: true },
    { m: "total", s: "over", l: 221.5, t: "Over 221.5 points", p: 1.9, f: 0.5, c: 0.5, u: true },
    { m: "total", s: "under", l: 219.5, t: "Under 219.5 points", p: 1.9, f: 0.5, c: 0.5, u: true },
    { m: "handicap", s: "away", l: -3.5, t: "Boston Celtics -3.5", p: 1.9, f: 0.5, c: 0.5, u: true },
  ],
  ...over,
});

describe("other books' prices", () => {
  it("keeps only BetMGM, DraftKings and FanDuel, by side", () => {
    const [ev] = parseBookEvents(JSON.stringify(raw));
    expect(Object.keys(ev!.books)).toEqual(["betmgm", "draftkings"]);
    expect(ev!.books.betmgm).toEqual({ at: "2026-12-03T05:20:00Z", h2h: { home: 2.2, away: 1.7 }, totals: [{ line: 221.5, over: 1.91, under: 1.91 }], spreads: [{ line: 3.5, home: 1.95, away: 1.87 }] });
    expect(() => parseBookEvents("{}")).toThrow(/list/);
  });

  it("asks for up to ten books as one region, so a market costs one credit", () => {
    expect(booksUrl("basketball_nba", ["h2h", "totals"])).toBe("https://api.the-odds-api.com/v4/sports/basketball_nba/odds?bookmakers=betmgm,draftkings,fanduel,betrivers,espnbet,hardrockbet,ballybet,betparx,pinnacle&markets=h2h,totals&oddsFormat=decimal&dateFormat=iso");
  });

  it("limits extra books to the shared balance and their own daily cap", () => {
    expect(booksAllowance(0, 0)).toBe(0);
    expect(booksAllowance(3, 0)).toBe(3);
    expect(booksAllowance(25, 0)).toBe(6);
    expect(booksAllowance(25, 5)).toBe(1);
  });

  it("calls the longest-waiting pro sport with games soon first and college last, then adds totals to the busiest", () => {
    const now = new Date("2026-12-03T05:30:00Z");
    const g = (competition: string, kickoff = "2026-12-04T00:00Z") => game({ competition, kickoff });
    const board: Board = { games: [g("nba"), g("nba"), g("nhl"), g("mens-college-basketball"), g("nfl", "2026-12-07T18:00Z"), g("eng.1")], history: {} };
    const previous = { sports: { basketball_nba: { at: "2026-12-02T05:30:00Z", markets: ["h2h"], events: [] } } } as unknown as Books;
    expect(planCalls(board, previous, 1, now)).toEqual([{ sport: "icehockey_nhl", markets: ["h2h"] }]);
    expect(planCalls(board, null, 2, now)).toEqual([{ sport: "basketball_nba", markets: ["h2h"] }, { sport: "icehockey_nhl", markets: ["h2h"] }]);
    expect(planCalls(board, null, 4, now)).toEqual([{ sport: "basketball_nba", markets: ["h2h", "totals"] }, { sport: "icehockey_nhl", markets: ["h2h"] }, { sport: "basketball_ncaab", markets: ["h2h"] }]);
    expect(planCalls(board, null, 0, now)).toEqual([]);
  });

  it("reserves pro money lines and reports missing active feeds without idle leagues", () => {
    const now = new Date("2026-12-03T05:30Z");
    const games = ["nba", "mens-college-basketball", "nhl", "mlb", "nfl"].map(competition => game({ competition }));
    const board = { games, history: {} };
    expect(planCalls(board, null, 4, now).map(c => c.sport)).toEqual(["basketball_nba", "baseball_mlb", "icehockey_nhl", "americanfootball_nfl"]);
    const books: Books = { sports: { basketball_nba: { at: now.toISOString(), events: parseBookEvents(JSON.stringify(raw)), markets: ["h2h"] } }, soccer: {}, fetched: now.toISOString(), note: null, credits: null };
    expect(activePriceReads(board, books, now)).toEqual({ nba: now.toISOString(), nhl: null, mlb: null, nfl: null, "mens-college-basketball": null });
    expect(activePriceReads(board, books, new Date("2026-12-05"))).toEqual({});
  });

  it("matches team names spelt differently, and not a different team from the same place", () => {
    expect(nameMatch("LA Clippers", "Los Angeles Clippers")).toBe(1);
    expect(nameMatch("Kennesaw State Owls", "Kennesaw St Owls")).toBe(1);
    expect(nameMatch("Hamburg SV", "Hamburger SV")).toBe(1);
    expect(nameMatch("Brighton & Hove Albion", "Brighton and Hove Albion")).toBe(1);
    expect(nameMatch("Michigan Wolverines", "Michigan State Spartans")).toBeLessThan(0.6);
    expect(nameMatch("Texas Longhorns", "Texas A&M Aggies")).toBeLessThan(0.6);
  });

  it("finds the game by both teams and a kickoff within three hours, either way round", () => {
    const events = parseBookEvents(JSON.stringify(raw));
    expect(findEvent(game(), events)).toMatchObject({ swapped: false });
    expect(findEvent(game({ home: "Boston Celtics", away: "LA Clippers" }), events)).toMatchObject({ swapped: true });
    expect(findEvent(game({ kickoff: "2026-12-04T05:00Z" }), events)).toBeNull();
    expect(findEvent(game({ away: "Boston College Eagles" }), events)).toBeNull();
  });

  it("prices a leg only on the same line", () => {
    const lines = parseBookEvents(JSON.stringify(raw))[0]!.books.betmgm!;
    const legs = game().legs;
    expect(legs.map((l) => legPrice(lines, l, false))).toEqual([2.2, 1.7, 1.91, null, 1.87]);
    // Swapped: the board's home team is the event's away team.
    expect(legPrice(lines, { m: "winner", s: "home", l: null }, true)).toBe(1.7);
    expect(legPrice(lines, { m: "handicap", s: "home", l: -3.5 }, true)).toBe(1.87);
  });

  it("keeps Pinnacle from the soccer files and gives a winner leg its margin-free chance", () => {
    // Pinnacle 2.0 / 3.6 / 4.2: about 3% margin, which the power method takes out.
    const lines = { at: "", h2h: { home: 2.0, draw: 3.6, away: 4.2 } };
    const home = sharpChance(lines, { m: "winner", s: "home" }, false)!;
    const draw = sharpChance(lines, { m: "winner", s: "draw" }, false)!;
    const away = sharpChance(lines, { m: "winner", s: "away" }, false)!;
    expect(home + draw + away).toBeCloseTo(1, 3);
    expect(home).toBeGreaterThan(0.48);
    expect(home).toBeLessThan(0.5);
    // Swapped sides read the event's other team.
    expect(sharpChance(lines, { m: "winner", s: "home" }, true)).toBe(away);
    expect(sharpChance(lines, { m: "total", s: "over" }, false)).toBeNull();
    // A total on the same line, from Pinnacle's over and under (1.95 / 1.95 is an even 50%).
    const totals = { at: "", totals: [{ line: 221.5, over: 1.95, under: 1.95 }] };
    expect(sharpChance(totals, { m: "total", s: "over", l: 221.5 }, false)).toBe(0.5);
    expect(sharpChance(totals, { m: "total", s: "under", l: 219.5 }, false)).toBeNull();
    expect(sharpChance({ at: "", h2h: { home: 2 } }, { m: "winner", s: "home" }, false)).toBeNull();
    const soccer = [{ ...raw[0], home_team: "Arsenal", away_team: "Chelsea", bookmakers: [{ key: "pinnacle", markets: [{ key: "h2h", outcomes: [{ name: "Arsenal", price: 2.0 }, { name: "Chelsea", price: 4.2 }, { name: "Draw", price: 3.6 }] }] }] }];
    const books: Books = { fetched: "", sports: {}, credits: null, note: null, soccer: { "en.1": { at: "2026-12-03T05:20:00Z", markets: ["h2h"], events: parseBookEvents(JSON.stringify(soccer)) } } };
    const board: Board = { games: [game({ competition: "eng.1", home: "Arsenal", away: "Chelsea", kickoff: "2026-12-04T00:10Z" })], history: {} };
    attachBooks(board, books);
    expect(board.games[0]!.legs[0]!.x).toEqual({ pinnacle: 2 });
    expect(board.games[0]!.legs[0]!.pf).toBe(home);
  });

  it("adds the European books' prices to soccer legs only", () => {
    const outcomes = (h: number, a: number, d: number) => [{ key: "h2h", outcomes: [{ name: "Arsenal", price: h }, { name: "Chelsea", price: a }, { name: "Draw", price: d }] }];
    const soccer = [{ ...raw[0], home_team: "Arsenal", away_team: "Chelsea", bookmakers: [
      { key: "unibet_fr", markets: outcomes(2.1, 3.9, 3.5) }, { key: "williamhill", markets: outcomes(2.05, 4.0, 3.4) }, { key: "onexbet", markets: outcomes(2.3, 4.4, 3.9) }] }];
    const books: Books = { fetched: "", sports: {}, credits: null, note: null, soccer: { "en.1": { at: "2026-12-03T05:20:00Z", markets: ["h2h"], events: parseBookEvents(JSON.stringify(soccer), null) } } };
    const board: Board = { games: [game({ competition: "eng.1", home: "Arsenal", away: "Chelsea", kickoff: "2026-12-04T00:10Z" })], history: {} };
    const out = attachBooks(board, books)!;
    // 1xBet is in the file but not on the list.
    expect(board.games[0]!.legs[0]!.x).toEqual({ unibet_fr: 2.1, williamhill: 2.05 });
    expect(out.names.unibet_fr).toBe("Unibet (FR)");
    expect(out.eu).toContain("williamhill");
    // The American sports' events never carry them, even if a file did.
    const nba = [{ ...raw[0], bookmakers: [...raw[0]!.bookmakers!, { key: "unibet_fr", markets: [{ key: "h2h", outcomes: [{ name: raw[0]!.home_team, price: 9 }, { name: raw[0]!.away_team, price: 1.1 }] }] }] }];
    const us: Books = { fetched: "", soccer: {}, credits: null, note: null, sports: { basketball_nba: { at: "2026-12-03T05:20:00Z", markets: ["h2h"], events: parseBookEvents(JSON.stringify(nba), null) } } };
    const nbaBoard: Board = { games: [game()], history: {} };
    attachBooks(nbaBoard, us);
    expect(nbaBoard.games[0]!.legs[0]!.x?.unibet_fr).toBeUndefined();
  });

  it("puts each book's price on the board's legs, without touching games it cannot match", () => {
    const books: Books = { fetched: "", soccer: {}, credits: null, note: null, sports: { basketball_nba: { at: "2026-12-03T05:20:00Z", markets: ["h2h"], events: parseBookEvents(JSON.stringify(raw)) } } };
    const board: Board = { games: [game(), game({ id: "2", competition: "nhl" })], history: {} };
    expect(attachBooks(board, books)).toEqual({ at: { nba: "2026-12-03T05:20:00Z" }, names: { betmgm: "BetMGM", draftkings: "DraftKings", fanduel: "FanDuel", betrivers: "BetRivers", espnbet: "theScore Bet", hardrockbet: "Hard Rock Bet", ballybet: "Bally Bet", betparx: "betPARX", pinnacle: "Pinnacle", ...EU_BOOK_NAMES }, eu: [...EU_BOOKS] });
    expect(board.games[0]!.legs[0]!.x).toEqual({ betmgm: 2.2, draftkings: 2.15 });
    expect(board.games[0]!.legs[3]!.x).toBeUndefined();
    expect(board.games[1]!.legs[0]!.x).toBeUndefined();
    expect(attachBooks(board, null)).toBeNull();
  });
});
