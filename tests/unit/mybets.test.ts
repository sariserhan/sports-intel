import { describe, expect, it } from "vitest";

import { renderMyBets, type MyBets } from "../../src/dashboard/mybets.js";

const totals = (over: Partial<MyBets["all"]> = {}): MyBets["all"] => ({ legs: 2, scored: 1, clv: 0.031, beat: 1, settled: 1, won: 1, expected: 0.6, vs_dk: 0.02, ...over });
const leg = (over: Record<string, unknown> = {}) => ({
  pick: "Boston to win", home: "Boston", away: "New York", league: "nba", sport: "basketball", kickoff: "2026-12-02T00:30Z", shown: "62¢", net: 1.58,
  dk_price: 1.55, dk_chance: 0.62, state: "won", clv: 0.031, close_price: 1.6, close_chance: 0.652, line_moved: false, score: [110, 101], ...over,
});
const data = (over: Partial<MyBets> = {}): MyBets => ({
  built: "2026-12-03T05:10Z", names: { kalshi: "Kalshi" }, books: { kalshi: totals() }, all: totals(),
  bets: [{ id: "4", placed_at: "2026-12-02T18:00:00.000Z", book: "kalshi", name: "Kalshi", exchange: true, stake: null, pays: null, shown: null, result: null, clv: null,
    legs: [leg(), leg({ pick: "<b>x</b>", state: "pending", clv: null, close_price: null, close_chance: null, score: null })] }] as MyBets["bets"],
  ...over,
});

describe("the My bets tab", () => {
  it("says how to record a bet when there is none", () => {
    expect(renderMyBets(null)).toContain("Placed it?");
    expect(renderMyBets(data({ bets: [] }))).toContain("No bets saved yet");
  });

  it("leads with closing line value and says when the sample is too small to judge", () => {
    const html = renderMyBets(data());
    expect(html).toContain("Your 1 finished leg beat the closing price by +3.1% on average");
    expect(html).toContain("about 200 are needed");
    expect(html).toContain("62¢");
    expect(html).toContain("1.58 after fee");
  });

  it("calls 200 or more finished legs below the close a verdict", () => {
    expect(renderMyBets(data({ all: totals({ scored: 240, clv: -0.02, beat: 0.3 }) }))).toContain("not an edge yet");
  });

  it("escapes what came from the page", () => {
    const html = renderMyBets(data());
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("&#60;b&#62;x&#60;/b&#62;");
  });
});

describe("an exchange bet's trades", () => {
  it("are counted one by one, not as a slip", () => {
    const html = renderMyBets(data());
    expect(html).toContain("1 of 1 won · 1 to play");
  });
});
