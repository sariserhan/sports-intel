import { describe, expect, it } from "vitest";

import type { Board, BoardGame } from "../../src/dashboard/builder.js";
import { attachExchanges, parseKalshi, parsePolymarket, type Exchanges } from "../../src/dashboard/exchanges.js";

const NOW = new Date("2026-12-03T05:00:00Z");

const kalshi = [{
  title: "Tottenham vs Fulham",
  markets: [
    { yes_sub_title: "Tottenham", yes_ask_dollars: "0.5500", yes_bid_dollars: "0.5400", expected_expiration_time: "2026-12-03T23:00:00Z" },
    { yes_sub_title: "Fulham", yes_ask_dollars: "0.2000", yes_bid_dollars: "0.1900", expected_expiration_time: "2026-12-03T23:00:00Z" },
    { yes_sub_title: "Tie", yes_ask_dollars: "0.2600", yes_bid_dollars: "0.2500", expected_expiration_time: "2026-12-03T23:00:00Z" },
  ],
}, { title: "Nobody vs Else", markets: [{ yes_sub_title: "Nobody", yes_ask_dollars: "1.0000", expected_expiration_time: "2026-12-03T23:00:00Z" }] }];

const quote = (v: string | null) => (v === null ? null : { value: v, currency: "USD" });
const poly = [
  { title: "SAC Kings vs. PHO Suns", startTime: "2026-12-04T02:00:00Z", closed: false, live: false, markets: [
    { marketType: "moneyline", sportsMarketType: "basketball_team_full_game_winner", bestBidQuote: quote("0.3900"), bestAskQuote: quote("0.4100"),
      marketSides: [{ long: true, team: { name: "Sacramento Kings" } }, { long: false, team: { name: "Phoenix Suns" } }] }] },
  { title: "Tottenham Hotspur FC vs. Fulham FC", startTime: "2026-12-03T20:00:00Z", markets: [
    { slug: "atc-epl-tot-ful-2026-12-03-tot", marketType: "drawable_outcome", sportsMarketType: "soccer_team_full_time_winner", bestBidQuote: quote("0.5400"), bestAskQuote: quote("0.5500"), marketSides: [{ long: true, team: { name: "Tottenham Hotspur FC" } }, { long: false, team: { name: "Tottenham Hotspur FC" } }] },
    { slug: "atc-epl-tot-ful-2026-12-03-draw", marketType: "drawable_outcome", sportsMarketType: "soccer_team_full_time_winner", bestBidQuote: quote("0.2500"), bestAskQuote: quote("0.2600"), marketSides: [{ long: true, team: null }] },
    { slug: "atc-epl-tot-ful-2026-12-03-ful", marketType: "drawable_outcome", sportsMarketType: "soccer_team_full_time_winner", bestBidQuote: quote("0.1900"), bestAskQuote: quote("0.2100"), marketSides: [{ long: true, team: { name: "Fulham FC" } }] }] },
  { title: "Real Zaragoza vs. Burgos CF", startTime: "2026-12-03T18:00:00Z", markets: [
    { marketType: "moneyline", sportsMarketType: "soccer_game_to_advance", bestBidQuote: quote("0.5700"), bestAskQuote: quote("0.5800"), marketSides: [{ long: true, team: { name: "Real Zaragoza" } }, { long: false, team: { name: "Burgos CF" } }] }] },
  { title: "Started A vs. Started B", startTime: "2026-12-03T04:00:00Z", live: true, markets: [] },
];

describe("Kalshi and Polymarket US prices", () => {
  it("reads Kalshi's game events: a contract per team and the tie, at the best ask", () => {
    const [ev, ...rest] = parseKalshi(kalshi as never);
    expect(rest).toEqual([]);   // a market at $1 is no price to buy at
    expect(ev).toMatchObject({ home: "Tottenham", away: "Fulham", commence: "2026-12-03T20:00:00.000Z", home_ask: { ask: 0.55, bid: 0.54 }, away_ask: { ask: 0.2 }, draw_ask: { ask: 0.26 } });
  });

  it("reads Polymarket US: both sides of a money line, each football outcome, never a cup's to-advance or a live game", () => {
    const evs = parsePolymarket(poly as never, NOW);
    expect(evs).toHaveLength(2);
    // Backing the Suns costs one minus the best bid for the Kings.
    expect(evs[0]).toMatchObject({ home: "Sacramento Kings", away: "Phoenix Suns", home_ask: { ask: 0.41 }, away_ask: { ask: 0.61 } });
    expect(evs[1]).toMatchObject({ home: "Tottenham Hotspur FC", away: "Fulham FC", home_ask: { ask: 0.55 }, away_ask: { ask: 0.21 }, draw_ask: { ask: 0.26 } });
  });

  it("puts both exchanges' prices on the board's winner legs, by team names and kickoff", () => {
    const game: BoardGame = { id: "1", sport: "soccer", competition: "eng.1", kickoff: "2026-12-03T20:00Z", home: "Tottenham Hotspur", away: "Fulham", hold: { home: [], away: [], total: [] },
      legs: [{ m: "winner", s: "home", l: null, t: "Tottenham to win", p: 1.74, f: 0.56, c: 0.56, u: true }, { m: "winner", s: "draw", l: null, t: "Draw", p: 3.7, f: 0.26, c: 0.26, u: true },
        { m: "total", s: "over", l: 2.5, t: "Over 2.5", p: 1.8, f: 0.53, c: 0.53, u: true }] };
    const nba: BoardGame = { ...game, id: "2", sport: "basketball", competition: "nba", kickoff: "2026-12-04T02:00Z", home: "Phoenix Suns", away: "Sacramento Kings",
      legs: [{ m: "winner", s: "home", l: null, t: "Phoenix Suns to win", p: 1.6, f: 0.6, c: 0.6, u: true }] };
    const board: Board = { games: [game, nba], history: {} };
    const ex: Exchanges = { fetched: NOW.toISOString(), kalshi: parseKalshi(kalshi as never), polymarket: parsePolymarket(poly as never, NOW), faults: [] };
    expect(attachExchanges(board, ex)).toEqual({ fetched: NOW.toISOString(), priced: 5 });
    expect(game.legs[0]!.ex).toEqual({ kalshi: 0.55, polymarket: 0.55 });
    expect(game.legs[1]!.ex).toEqual({ kalshi: 0.26, polymarket: 0.26 });
    expect(game.legs[2]!.ex).toBeUndefined();
    // Listed the other way round on Polymarket: the board's home side is the Suns.
    expect(nba.legs[0]!.ex).toEqual({ polymarket: 0.61 });
    expect(attachExchanges(board, null)).toBeNull();
  });
});
