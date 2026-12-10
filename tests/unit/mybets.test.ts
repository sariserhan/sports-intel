import { describe, expect, it } from "vitest";

import { longestRun, renderMyBets, type MyBets } from "../../src/dashboard/mybets.js";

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
  it("shows money in, money back and the running balance when amounts were typed", () => {
    const money = { bets: 2, staked: 40, settled: 30, profit: -12.5, open: 10, expected: 1.2, path: [
      { at: "2026-12-01T18:00:00.000Z", id: "1", name: "BetMGM", profit: 7.5, balance: 7.5 }, { at: "2026-12-02T18:00:00.000Z", id: "2", name: "BetMGM", profit: -20, balance: -12.5 }] };
    const bets = data().bets.map((b) => ({ ...b, money: { staked: 30, settled: 30, returned: 17.5, open: 0, expected: 1.2 } }));
    const html = renderMyBets(data({ money, bets }));
    expect(html).toContain("You are down <b class=\"warning-text\">$12.50</b> on $30 settled");
    expect(html).toContain("bad luck rather than bad prices");
    expect(html).toContain("$30 in · back $17.50");
    expect(html).toContain("<polyline");
    expect(html).toContain("still riding");
  });

  it("guides the stake by the losing runs each slip size brings", () => {
    // A 10x slip wins about 9%: over 52 weekly slips the longest losing run is about 17.
    expect(longestRun(0.088)).toBe(17);
    expect(longestRun(0.44)).toBe(5);
    expect(longestRun(1)).toBe(0);
    const html = renderMyBets(null);
    expect(html).toContain("How much to stake");
    expect(html).toContain('id="mb-bankroll"');
    expect(html).toContain("17 in a row");
    expect(renderMyBets(data())).toContain("How much to stake");
  });

  it("shows how far a slip has got, and what it returns if the rest win", () => {
    const slip = { ...data().bets[0]!, book: "betmgm", name: "BetMGM", exchange: false, stake: 10, pays: 4.5, shown: "+350",
      legs: [leg({ shown: "-200", net: 1.5 }), leg({ shown: "+200", net: 3, state: "pending", clv: null, score: null })] };
    const html = renderMyBets(data({ bets: [slip] as MyBets["bets"] }));
    expect(html).toContain('aria-label="1 of 2 legs won, 0 lost, 1 to play"');
    expect(html).toContain("1 of 2 legs won · 1 to play · returns <b>$45</b> if the last leg wins");
    const lost = renderMyBets(data({ bets: [{ ...slip, legs: [leg({ state: "lost" }), slip.legs[1]!] }] as MyBets["bets"] }));
    expect(lost).toContain("0 of 2 legs won · 1 lost · 1 to play</span>");
  });

  it("adds the slips' record, the return on settled stakes and the biggest win", () => {
    const money = { bets: 2, staked: 20, settled: 20, profit: 15, open: 0, expected: null, path: [
      { at: "2026-12-01T18:00:00.000Z", id: "1", name: "BetMGM", profit: 25, balance: 25 }, { at: "2026-12-02T18:00:00.000Z", id: "2", name: "BetMGM", profit: -10, balance: 15 }] };
    const won = { ...data().bets[0]!, exchange: false, result: "won" as const };
    const html = renderMyBets(data({ money, bets: [won, { ...won, result: "lost" as const }] }));
    expect(html).toContain("1 – 1</div><div class=\"stat-label\">slips won – lost");
    expect(html).toContain("+75.0%");
    expect(html).toContain("+$25</div><div class=\"stat-label\">biggest win");
  });

  it("charts the balance from the first settled bet", () => {
    const money = { bets: 1, staked: 10, settled: 10, profit: 5, open: 0, expected: null, path: [{ at: "2026-12-01T18:00:00.000Z", id: "1", name: "BetMGM", profit: 5, balance: 5 }] };
    expect(renderMyBets(data({ money }))).toContain("<polyline");
  });

  it("leaves room for the bets saved since the build, which the page fills from this browser", () => {
    expect(renderMyBets(data())).toContain('<div id="mb-local" data-built="2026-12-03T05:10Z"></div>');
    expect(renderMyBets(null)).toContain('<div id="mb-local" data-built=""></div>');
    expect(renderMyBets(null)).toContain("It shows here straight away");
  });

  it("asks for a stake when no bet has an amount", () => {
    expect(renderMyBets(data())).toContain("Type a stake when you save");
  });
});
