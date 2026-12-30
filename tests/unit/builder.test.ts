import { describe, expect, it } from "vitest";

import { BUILDER_SCRIPT, renderBuilder, type Board, type BoardGame, type BoardLeg } from "../../src/dashboard/builder.js";
import { renderPicksPage } from "../../src/dashboard/page.js";
import { type Weekly } from "../../src/dashboard/weekly.js";

type Pick = { g: BoardGame; l: BoardLeg; key: string };
type Report = {
  n: number; price: number; chance: number; expected: number; dist: number[]; level: string; headline: string; say: string[];
  engine: { picks: Pick[]; chance: number; price: number } | null; crowded: Array<[string, number]>;
  legs: Array<Pick & { problems: Array<{ kind: string; hard: boolean }>; started: boolean; swap?: Pick & { chance: number }; reasons: string[] }>;
};
type Engine = {
  upcomingKeys(keys: string[], board: Map<string, { g: { id: string; kickoff: string } }>, blocked: Set<string>, time: number): string[];
  key: (g: BoardGame, l: BoardLeg) => string;
  passes: (g: BoardGame, l: BoardLeg, rules: Weekly["rules"]) => boolean;
  distribution: (chances: number[]) => number[];
  band: (history: Board["history"], sport: string, market: string, chance: number) => { from: number } | null;
  bestOf: (cands: Pick[], n: number, target: number, cap?: number) => Pick[] | null;
  reasons: (g: BoardGame, l: BoardLeg, history: Board["history"]) => string[];
  evaluate: (picks: Pick[], ctx: Record<string, unknown>) => Report;
  fair: (prices: number[]) => number[];
  legsFrom: (sport: string, o: Record<string, unknown>, home: string, away: string) => Array<{ m: string; s: string; l: number | null; t: string; p: number; f: number; e?: number }>;
  calKey: (l: Partial<BoardLeg>) => string;
  problems: (g: BoardGame, l: BoardLeg, rules: Weekly["rules"]) => Array<{ kind: string; hard: boolean; text: string }>;
  scoreLeg: (sport: string, l: Record<string, unknown>, markets: Record<string, unknown>, history: Board["history"]) => BoardLeg;
  liveGame: (g: BoardGame, live: Record<string, unknown>, markets: Record<string, unknown>, history: Board["history"]) => { g: BoardGame & { state?: string }; changes: Array<{ kind: string; text: string }> };
  valueBets: (games: BoardGame[], o?: { now?: number; min?: number; max?: number; books?: string[] | null }) => Array<{ key: string; fair: number; edge: number; kelly: number; best: { book: string; price: number; net: number; maker?: number }; offers: Array<{ book: string; net: number }>; worth: string[] }>;
  VALUE_MIN: number;
  valueStart: (games: BoardGame[], o?: { now?: number; n?: number }) => Array<{ key: string; edge: number }>;
  liveLeg: (x: Pick, live: Record<string, unknown> | undefined, markets: Record<string, unknown>, history: Board["history"]) => Pick & { before: BoardLeg; changes: Array<{ kind: string; text: string }> };
};

// The tests run the same text the page runs.
const engine = new Function(`${BUILDER_SCRIPT}\nreturn SLIP_ENGINE;`)() as Engine;

const rules = { min_leg: 0.6, min_price: 1.05, cap_mix: 4, cap_sport: 8, max_legs: 25, min_return: 1 };
const history: Board["history"] = { "soccer/winner": [{ from: 0.7, to: 0.75, n: 400, priced: 0.72, won: 0.73 }, { from: 0.95, to: 1, n: 50, priced: 0.97, won: 0.98 }] };
const NOW = Date.parse("2026-12-01T00:00Z");

let next = 0;
function game(overrides: Partial<BoardGame> = {}, legs: Array<Partial<BoardLeg>> = [{}]): BoardGame {
  next += 1;
  const g: BoardGame = {
    id: `g${next}`, sport: "soccer", competition: `c${next}`, kickoff: "2026-12-05T15:00Z", home: `Home ${next}`, away: `Away ${next}`,
    hold: { home: [], away: [], total: [] }, legs: [], ...overrides,
  };
  g.legs = legs.map((l) => ({ m: "winner", s: "home", l: null, t: `${g.home} to win`, p: 1.35, f: 0.72, c: 0.72, u: true, ...l }));
  return g;
}
const pick = (g: BoardGame, i = 0): Pick => ({ g, l: g.legs[i]!, key: engine.key(g, g.legs[i]!) });
const ctx = (cands: Pick[]) => ({ rules, history, now: NOW, cands, cap: rules.cap_mix, maxLegs: rules.max_legs });

describe("the slip engine in the page", () => {
  it("gives the chance of each number of legs winning", () => {
    const d = engine.distribution([0.5, 0.5]);
    expect(d).toEqual([0.25, 0.5, 0.25]);
    expect(engine.distribution([0.9, 0.8, 0.7]).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });

  it("applies the engine's rules to any leg", () => {
    expect(engine.passes(game(), game().legs[0]!, rules)).toBe(true);
    const held = game({ hold: { home: ["backed side cold"], away: [], total: [] } });
    expect(engine.passes(held, held.legs[0]!, rules)).toBe(false);
    for (const leg of [{ u: false }, { c: 0.4 }, { c: 0.55 }, { p: 1.02 }]) {
      const g = game({}, [leg]);
      expect(engine.passes(g, g.legs[0]!, rules)).toBe(false);
    }
    const total = game({ hold: { home: ["backed side cold"], away: [], total: [] } }, [{ m: "total", s: "over", l: 2.5 }]);
    expect(engine.passes(total, total.legs[0]!, rules)).toBe(true);
  });

  it("finds the history row a chance falls in, top row included", () => {
    expect(engine.band(history, "soccer", "winner", 0.72)?.from).toBe(0.7);
    expect(engine.band(history, "soccer", "winner", 1)?.from).toBe(0.95);
    expect(engine.band(history, "soccer", "winner", 0.45)).toBeNull();
  });

  it("builds slips like slip.py: one leg per game, a cap per competition, the target reached", () => {
    const g1 = game({ competition: "x" }, [{ p: 1.3, c: 0.76 }, { s: "away", p: 1.2, c: 0.8 }]);
    const others = [1, 2, 3, 4].map(() => game({ competition: "x" }, [{ p: 1.4, c: 0.7 }]));
    const cands = [pick(g1, 0), pick(g1, 1), ...others.map((g) => pick(g))];
    const slip = engine.bestOf(cands, 4, 2, 4)!;
    expect(new Set(slip.map((x) => x.g.id)).size).toBe(4);
    expect(slip.reduce((p, x) => p * x.l.p, 1)).toBeGreaterThanOrEqual(2);
    expect(engine.bestOf(cands, 5, 2, 4)).toBeNull();
  });

  it("will not play a long slip that returns under 1 at the best price on offer", () => {
    const legs = [game(), game(), game(), game()].map((g) => pick(g));
    const r = engine.evaluate(legs, ctx(legs)) as Report & { returns: number; losing: boolean };
    expect(r.returns).toBeCloseTo((0.72 * 1.35) ** 4, 10);
    expect(r.losing).toBe(true);
    expect(r.level).toBe("avoid");
    expect(r.say.join(" ")).toContain("loses money");
    const two = [game(), game()].map((g) => pick(g));
    expect(engine.evaluate(two, ctx(two)).level).toBe("change");
  });

  it("plays a slip of legs from its own list when a book's price makes it return more than 1", () => {
    const legs = [game(), game(), game(), game()].map((g) => { g.legs[0]!.x = { draftkings: 1.35, betmgm: 1.42 }; return pick(g); });
    const r = engine.evaluate(legs, ctx(legs)) as Report & { returns: number; bestPrice: number };
    expect(r.bestPrice).toBeCloseTo(1.42 ** 4, 10);
    expect(r.returns).toBeGreaterThan(1);
    expect(r.level).toBe("play");
    expect(r.price).toBeCloseTo(1.35 ** 4, 10);
    expect(r.chance).toBeCloseTo(0.72 ** 4, 10);
    expect(r.dist).toHaveLength(5);
    expect(r.say.join(" ")).toContain("Every leg passed every check");
  });

  it("refuses two outsiders and names them", () => {
    const legs = [game({}, [{ c: 0.3, f: 0.3, p: 3, t: "Long shot A" }]), game({}, [{ c: 0.35, f: 0.35, p: 2.6, t: "Long shot B" }]), game()].map((g) => pick(g));
    const r = engine.evaluate(legs, ctx([]));
    expect(r.level).toBe("avoid");
    expect(r.say.join(" ")).toMatch(/Long shot A.*Long shot B/);
  });

  it("flags a game that has started since the page was built", () => {
    const r = engine.evaluate([pick(game({ kickoff: "2026-11-30T20:00Z" }))], ctx([]));
    expect(r.legs[0]!.started).toBe(true);
    expect(r.headline).toContain("already started");
  });

  it("suggests a better leg from another game for a held-back one", () => {
    const held = game({ hold: { home: ["backed side cold"], away: [], total: [] } }, [{ p: 1.5, c: 0.64 }]);
    const better = game({}, [{ p: 1.45, c: 0.67 }]);
    const r = engine.evaluate([pick(held), pick(game())], ctx([pick(better)]));
    expect(r.legs[0]!.swap?.g.id).toBe(better.id);
    expect(r.legs[0]!.swap!.chance).toBeGreaterThan(r.chance);
    expect(r.level).toBe("change");
  });

  it("warns when one competition has more legs than the engine allows", () => {
    const legs = [1, 2, 3, 4, 5].map(() => pick(game({ competition: "eng.1" })));
    expect(engine.evaluate(legs, ctx(legs)).crowded).toEqual([["eng.1", 5]]);
  });

  it("compares the slip with the engine's best at the same payout", () => {
    const pool = [1, 2, 3, 4, 5, 6].map(() => pick(game({}, [{ p: 1.4, c: 0.7 }])));
    const mine = [pick(game({}, [{ p: 1.9, c: 0.5, f: 0.5 }]))];
    const r = engine.evaluate(mine, ctx(pool));
    expect(r.engine!.price).toBeGreaterThanOrEqual(1.9);
    expect(r.engine!.chance).toBeCloseTo(0.49, 10);
  });

  it("explains any leg from the same numbers explain.py uses", () => {
    const g = game({ form: { home: "WWDWW", away: "LLDLL" }, rank: { home: 1, away: 20, of: 20 }, open: { H: 1.45 } }, [{ p: 1.35, f: 0.72, c: 0.71 }]);
    const text = engine.reasons(g, g.legs[0]!, history).join(" ");
    expect(text).toContain("won 73% of 400 times");
    expect(text).toContain("lowers the chance to 71%");
    expect(text).toContain("shortened from 1.45");
    expect(text).toContain("are 1st and");
    const hcap = game({}, [{ m: "handicap", s: "home", l: -1, t: "Home -1" }]);
    expect(engine.reasons(hcap, hcap.legs[0]!, history)[0]).toContain("winning by exactly 1 returns the stake");
  });
});

describe("the live check in the page", () => {
  // Reference values from research/markets.py (fair_pair, fair_three, legs).
  it("removes the margin exactly as markets.py does", () => {
    const [a, b] = engine.fair([1.5, 2.6]);
    expect(a).toBeCloseTo(0.644649937534058, 9);
    expect(b).toBeCloseTo(0.3553500624659421, 9);
    expect(engine.fair([1.5, 4.2, 6.5])[0]).toBeCloseTo(0.6485512698151532, 9);
  });

  it("turns raw prices into the same legs as markets.legs", () => {
    const football = engine.legsFrom("soccer", { H: 1.5, D: 4.2, A: 6.5, line: 2.5, over: 1.8, under: 2, hcap: -0.5, hcap_home: 1.5, hcap_away: 2.6 }, "A", "B");
    expect(football.filter((l) => !l.e).map((l) => [l.m, l.s, l.l, l.t])).toEqual([
      ["winner", "home", null, "A to win"], ["winner", "draw", null, "Draw"], ["winner", "away", null, "B to win"], ["double_chance", "away", 0.5, "B or draw"],
      ["total", "over", 2.5, "Over 2.5 goals"], ["total", "under", 2.5, "Under 2.5 goals"]]);
    expect(football[2]!.f).toBeCloseTo(0.13547328991946023, 9);
    const basketball = engine.legsFrom("basketball", { H: 1.3, A: 3.6, line: 221.5, over: 1.91, under: 1.91, hcap: -8, hcap_home: 1.91, hcap_away: 1.91 }, "A", "B");
    expect(basketball.map((l) => l.t)).toEqual(["A to win", "B to win", "A -8", "B +8", "Over 221.5 points", "Under 221.5 points"]);
    expect(basketball[0]!.f).toBeCloseTo(0.751735, 6);
  });

  it("estimates the bets ESPN does not price exactly as markets.estimated does", () => {
    // Bayer Leverkusen v RB Leipzig, 2 Dec 2026: the handicap prices only Leipzig or draw, and the total line is 3.5.
    const legs = engine.legsFrom("soccer", { H: 1.95, D: 3.9, A: 3.25, line: 3.5, over: 1.8, under: 1.95, hcap: -0.5, hcap_home: 1.95, hcap_away: 1.8 }, "Bayer Leverkusen", "RB Leipzig");
    expect(legs.filter((l) => l.e).map((l) => [l.m, l.s, l.l, l.t, l.p])).toEqual([
      ["double_chance", "home", 0.5, "Bayer Leverkusen or draw", 1.3], ["btts", "yes", null, "Both teams to score", 1.32], ["btts", "no", null, "Not both teams to score", 3.22],
      ["total", "over", 2.5, "Over 2.5 goals", 1.29], ["total", "under", 2.5, "Under 2.5 goals", 3.44]]);
    const f = Object.fromEntries(legs.map((l) => [`${l.m}|${l.s}|${l.l}`, l.f]));
    expect(f["double_chance|home|0.5"]).toBeCloseTo(0.7186663004, 9);
    expect(f["btts|yes|null"]).toBeCloseTo(0.7093000853, 8);
    expect(f["total|over|2.5"]).toBeCloseTo(0.7276157352, 8);
    expect(f["winner|draw|null"]).toBeCloseTo(0.2312192634, 9);
    expect(engine.legsFrom("basketball", { H: 1.3, A: 3.6, line: 221.5, over: 1.91, under: 1.91 }, "A", "B").some((l) => l.e)).toBe(false);
  });

  it("calibrates an estimated leg apart, and never puts one on the engine's list", () => {
    expect(engine.calKey({ m: "btts", e: 1 })).toBe("btts_est");
    expect(engine.calKey({ m: "total" })).toBe("total");
    const est = game({}, [{ m: "btts", s: "yes", l: null, t: "Both teams to score", p: 1.32, f: 0.71, c: 0.71, e: 1 }]);
    expect(engine.problems(est, est.legs[0]!, rules)).toEqual([]);
    expect(engine.passes(est, est.legs[0]!, rules)).toBe(false);
    const scored = engine.scoreLeg("soccer", { m: "btts", s: "yes", l: null, t: "x", p: 1.32, f: 0.71, e: 1 }, { "soccer/btts_est": { usable: true, n: 9000, gap: -0.003 } }, {});
    expect(scored.u).toBe(true);
    expect(scored.e).toBe(1);
    expect(engine.reasons(est, est.legs[0]!, {})[0]).toContain("ESPN carries no price");
    const r = engine.evaluate([{ g: est, l: est.legs[0]!, key: engine.key(est, est.legs[0]!) }], { rules, history: {}, now: NOW, cands: [], cap: 4, maxLegs: 25 });
    expect(r.say[1]).toContain("pay about 1.32");
    expect(r.say.join(" ")).toContain("estimated price");
  });

  it("scores a live leg like Calibration.adjust and refuses", () => {
    const markets = { "soccer/winner": { usable: true, n: 800, gap: -0.02 } };
    expect(engine.scoreLeg("soccer", { m: "winner", s: "home", l: null, t: "x", p: 1.35, f: 0.72 }, markets, history).c).toBeCloseTo(0.72 - (800 / 1000) * 0.02, 4);
    expect(engine.scoreLeg("soccer", { m: "winner", s: "away", l: null, t: "x", p: 4, f: 0.25 }, markets, history).c).toBe(0.25);
    const refused = engine.scoreLeg("soccer", { m: "winner", s: "home", l: null, t: "x", p: 1.35, f: 0.72 }, markets, { "soccer/winner": [{ from: 0.7, to: 0.75, n: 1000, priced: 0.72, won: 0.6 }] });
    expect(refused.u).toBe(false);
    expect(refused.n).toContain("won 60.0%");
    expect(engine.scoreLeg("soccer", { m: "total", s: "over", l: 2.5, t: "x", p: 1.8, f: 0.53 }, markets, history).n).toBe("never tested");
  });

  const nhl = () => game({ sport: "hockey", competition: "nhl", home: "Oilers", away: "Flames", key_players: { home: ["Connor McDavid"], away: [] }, key_out: { home: [], away: [] } },
    [{ t: "Oilers to win", p: 1.6, f: 0.6, c: 0.6 }, { m: "total", s: "over", l: 6.5, t: "Over 6.5 goals", p: 1.9, f: 0.5, c: 0.5 }]);
  const markets = { "hockey/winner": { usable: true, n: 900, gap: 0 }, "hockey/total": { usable: true, n: 900, gap: 0 } };

  it("treats a postponed game as unavailable even if its state is still pre", () => {
    const g = nhl();
    const result = engine.liveGame(g, { state: "pre", detail: "Postponed", kickoff: g.kickoff }, markets, history);
    expect(result.g.state).toBe("off");
    expect(result.changes[0]?.kind).toBe("postponed");
  });

  it("holds a side and the total when a key player is newly out, and says so", () => {
    const g = nhl();
    const { g: next, changes } = engine.liveGame(g, { state: "pre", kickoff: g.kickoff, prices: null, out: { home: [["Connor McDavid", "Out"], ["A Depth Player", "Out"]], away: [] } }, markets, history);
    expect(next.hold.home).toEqual(["key player out: Connor McDavid (Out)"]);
    expect(next.hold.total).toEqual(["key player out: Connor McDavid (Out)"]);
    expect(next.hold.away).toEqual([]);
    expect(changes.map((c) => c.text)).toEqual(["Oilers: Connor McDavid now listed out or doubtful."]);
  });

  it("lifts the hold when a key player is no longer listed out", () => {
    const g = nhl();
    g.key_out = { home: ["Connor McDavid (Out)"], away: [] };
    g.hold = { home: ["key player out: Connor McDavid (Out)", "backed side cold"], away: [], total: ["key player out: Connor McDavid (Out)"] };
    const { g: next, changes } = engine.liveGame(g, { state: "pre", kickoff: g.kickoff, prices: null, out: { home: [], away: [] } }, markets, history);
    expect(next.hold).toEqual({ home: ["backed side cold"], away: [], total: [] });
    expect(changes[0]!.kind).toBe("back");
  });

  it("follows a price, a moved line and a game that has begun", () => {
    const g = nhl();
    const moved = engine.liveLeg(pick(g, 1), { state: "pre", kickoff: g.kickoff, prices: { H: 1.45, A: 2.8, line: 6, over: 1.8, under: 2 }, out: null }, markets, history);
    expect(moved.l.l).toBe(6);
    expect(moved.changes.map((c) => c.kind)).toContain("line");
    const price = engine.liveLeg(pick(g, 0), { state: "pre", kickoff: g.kickoff, prices: { H: 1.45, A: 2.8 }, out: null }, markets, history);
    expect(price.l.p).toBe(1.45);
    expect(price.changes.find((c) => c.kind === "price")!.text).toContain("1.60 this morning, 1.45 now");
    const begun = engine.liveLeg(pick(g, 0), { state: "in", detail: "2nd period", kickoff: g.kickoff, prices: null, out: null }, markets, history);
    expect(engine.evaluate([begun], ctx([])).legs[0]!.started).toBe(true);
    const unread = engine.liveLeg(pick(g, 0), undefined, markets, history);
    expect(unread.l).toBe(g.legs[0]);
    expect(unread.changes[0]!.kind).toBe("unread");
  });

  it("warns when the market has moved 5 points or more against a leg since the morning", () => {
    const g = nhl();
    // Home was 1.60 this morning; at 1.95 against 1.95 the market now makes it a coin toss.
    const drifted = engine.liveLeg(pick(g, 0), { state: "pre", kickoff: g.kickoff, prices: { H: 1.95, A: 1.95 }, out: null }, markets, history);
    const warn = drifted.changes.find((c) => c.kind === "drift") as { text: string; points: number } | undefined;
    expect(warn).toBeDefined();
    expect(warn!.points).toBeGreaterThanOrEqual(5);
    expect(warn!.text).toContain("moved against it");
    // A shortening price, or a small move, is no warning.
    const better = engine.liveLeg(pick(g, 0), { state: "pre", kickoff: g.kickoff, prices: { H: 1.45, A: 2.8 }, out: null }, markets, history);
    expect(better.changes.some((c) => c.kind === "drift")).toBe(false);
    const small = engine.liveLeg(pick(g, 0), { state: "pre", kickoff: g.kickoff, prices: { H: 1.62, A: 2.3 }, out: null }, markets, history);
    expect(small.changes.some((c) => c.kind === "drift")).toBe(false);
  });
});

describe("the Build a slip tab", () => {
  const weekly = (board?: Board) => ({
    built: "2026-12-01T04:45+00:00", window: ["2026-12-01", "2026-12-07"], target: 10, rules, markets: {},
    tabs: { mix: { title: "All sports", games: 1, unpriced: 0, candidates: 1, slips: { ten: null, long: null, by_size: {} }, rows: [] } }, board,
  }) as Weekly;

  it("says when there is nothing to pick from", () => {
    expect(renderBuilder(null)).toContain("No priced games");
    expect(renderBuilder(weekly())).toContain("No priced games");
  });

  it("embeds the board so no team name can end the script element", () => {
    const html = renderBuilder(weekly({ games: [game({ home: "</script><script>alert(1)</script>", competition: "esp.1" })], history }));
    expect(html).not.toContain("</script><script>alert");
    const json = /<script type="application\/json" id="bs-data">(.*)<\/script>/s.exec(html)![1]!;
    const data = JSON.parse(json) as { board: Board; names: Record<string, string> };
    expect(data.board.games[0]!.home).toBe("</script><script>alert(1)</script>");
    expect(data.names["esp.1"]).toBe("LaLiga");
  });

  it("offers both starts: the best value bets and the engine's 10x slip", () => {
    const board: Board = { games: [game({ competition: "esp.1" })], history };
    const html = renderBuilder(weekly(board));
    expect(html).toContain('id="bs-value">Start from the best value bets');
    expect(html).toContain('id="bs-ten">Load the 10× slip');
    expect(html).toContain('id="bs-sure">Load the 5 surest winners');
    const json = /<script type="application\/json" id="bs-data">(.*)<\/script>/s.exec(html)![1]!;
    expect((JSON.parse(json) as { ten: string[] }).ten).toEqual([]);
  });

  it("tells the page where to check live, only when there is a site to ask", () => {
    const data = (html: string) => JSON.parse(/id="bs-data">(.*)<\/script>/s.exec(html)![1]!) as { live: string | null; markets: object };
    const board = { games: [game()], history };
    expect(data(renderBuilder(weekly(board))).live).toBeNull();
    expect(data(renderBuilder(weekly(board), null, "/admin/sports-intel/live")).live).toBe("/admin/sports-intel/live");
  });

  it("sits next to Picks and carries its script, which never closes its own element", () => {
    const page = renderPicksPage(weekly({ games: [game()], history }));
    expect(page).toContain('data-panel="build"');
    expect(page).toContain('id="bs-eval"');
    expect(BUILDER_SCRIPT).not.toMatch(/<\/script/i);
    // Placed it? fills each sportsbook price in (that book's, else DraftKings'), and the side slip has a book picker, a stake and a save button.
    expect(BUILDER_SCRIPT).toContain("priceAt(x.l, bk) || (x.l.e ? null : x.l.p)");
    expect(page).toContain('id="bs-at-book"');
    expect(BUILDER_SCRIPT).toContain('return "price" in t || !x ? t : { ...t, price: autoPrice(x, bk) };');
    expect(BUILDER_SCRIPT).toContain('localStorage.setItem("mb-saved"');
    // Favourites, Value and Build a slip draw each game's last meetings from the board's tech.h2h.
    expect(BUILDER_SCRIPT.match(/\$\{(wide\()?metLine\(/g)).toHaveLength(3);
  });

  it("puts every list of games under a date heading that folds", () => {
    // Build a slip, Favourites and Value each group by the day a game is played, and tag the group with it.
    expect(BUILDER_SCRIPT.match(/<div class="day" data-day="\$\{esc\(d\)\}"[^>]*><h3>/g)).toHaveLength(3);
    // Build a slip draws a day's games only once it is open; the day carries its count for the fold's label.
    expect(BUILDER_SCRIPT).toContain('data-count="${gs.length}" data-unit="game"><h3>${esc(dayName(d))}</h3><div class="bs-day-body"></div>');
    const page = renderPicksPage(weekly({ games: [game()], history }));
    expect(page).toContain(".day.shut>:not(h3){display:none}");
    expect(page).toContain('localStorage.setItem(KEY');
  });

  it("reads an away side's form newest first, and shows both sides' form on a game and on a Favourites pick alike", () => {
    expect(BUILDER_SCRIPT).toContain('${formSpan(g.form[first])} ${us ? "@" : "v"} ${formSpan(g.form[second], true)}');
    expect(BUILDER_SCRIPT).toContain('${esc(x.g.home)} ${formSpan(x.g.form.home)} <span class="muted">v</span> ${formSpan(x.g.form.away, true)} ${esc(x.g.away)}');
  });
});

type Tech = NonNullable<BoardGame["tech"]>;
type Read = { against: Array<{ w: number; text: string }>; support: Array<{ w: number; text: string }>; risk: number };
const matchup = (engine as unknown as { matchup: (g: BoardGame, l: BoardLeg) => Read }).matchup;
const strong: NonNullable<Tech["home"]> = {
  n: 6, gf: 2.5, ga: 0.5, w: 5, d: 1, l: 0, cs: 3, fts: 0, ns: 6, sf: 18, sa: 8, tf: 7, ta: 2.5, pos: 58,
  last: [["2026-11-29", "A", "h", 3, 0], ["2026-11-22", "B", "a", 2, 1], ["2026-11-15", "C", "h", 4, 0], ["2026-11-08", "D", "a", 1, 1], ["2026-11-01", "E", "h", 3, 1], ["2026-10-25", "F", "a", 2, 0]],
  v: { n: 5, w: 5, d: 0, l: 0, gf: 3, ga: 0.4 },
};
const weak: NonNullable<Tech["home"]> = {
  n: 6, gf: 0.67, ga: 1.83, w: 1, d: 1, l: 4, cs: 0, fts: 3, ns: 6, sf: 9, sa: 15, tf: 2.5, ta: 5.5, pos: 41,
  last: [["2026-11-29", "A", "a", 0, 2], ["2026-11-22", "B", "h", 1, 1], ["2026-11-15", "C", "a", 0, 3], ["2026-11-08", "D", "h", 2, 1], ["2026-11-01", "E", "a", 0, 2], ["2026-10-25", "F", "h", 1, 2]],
  v: { n: 5, w: 0, d: 1, l: 4, gf: 0.4, ga: 2.2 },
};

describe("the form and match-up read on Evaluate", () => {
  it("argues against a side that is out of form, out-shot and poor at this venue, and backs its opponent", () => {
    const g = game({ tech: { home: weak, away: strong, h2h: [["2026-03-01", 1, 0, 2], ["2025-10-01", 0, 1, 3]] } }, [{}, { s: "away", t: "Away to win" }]);
    const home = matchup(g, g.legs[0]!);
    expect(home.against.map((x) => x.text).join(" ")).toMatch(/won 1 of their last 6.*/);
    expect(home.against.some((x) => /out-played/.test(x.text))).toBe(true);
    expect(home.against.some((x) => /unbeaten there/.test(x.text))).toBe(true);
    expect(home.risk).toBeGreaterThanOrEqual(8);
    const away = matchup(g, g.legs[1]!);
    expect(away.risk).toBeLessThan(0);
    expect(away.support.some((x) => /won all of their last 2 meetings/.test(x.text))).toBe(true);
  });

  it("reads a handicap against the margins the side has won and lost by", () => {
    const g = game({ tech: { home: strong, away: weak } }, [{ m: "handicap", s: "home", l: -1.5, t: "Home -1.5" }, { m: "handicap", s: "away", l: 1.5, t: "Away +1.5" }]);
    const minus = matchup(g, g.legs[0]!);
    expect(minus.support.map((x) => x.text)).toContain(`${g.home} won by more than 1.5 in 4 of their last 6.`);
    expect(JSON.stringify(minus)).not.toContain("NaN");
    const plus = matchup(g, g.legs[1]!);
    expect(plus.against.map((x) => x.text)).toContain(`${g.away} lost by more than 1.5 in 3 of their last 6.`);
  });

  it("reads totals and both teams to score from the scores of the last games", () => {
    const g = game({ tech: { home: weak, away: weak } }, [{ m: "total", s: "over", l: 2.5, t: "Over 2.5 goals" }, { m: "btts", s: "yes", l: null, t: "Both teams to score" }]);
    expect(matchup(g, g.legs[0]!).against.some((x) => /went over 2.5/.test(x.text))).toBe(false);
    expect(matchup(g, g.legs[1]!).against.some((x) => /failed to score in 3/.test(x.text))).toBe(true);
    const low = { ...strong, last: strong.last.map(([d, o, v]) => [d, o, v, 1, 0] as [string, string, "h" | "a", number, number]), gf: 1, ga: 0 };
    const tight = game({ tech: { home: low, away: low } }, [{ m: "total", s: "over", l: 2.5, t: "Over 2.5 goals" }]);
    const read = matchup(tight, tight.legs[0]!);
    expect(read.against[0]).toMatchObject({ w: 2 });
    expect(read.against.map((x) => x.text).join(" ")).toContain("0 of their last 12 games went over 2.5");
  });

  it("puts the leg with the most doubts first and names it in the verdict", () => {
    const sound = game({ tech: { home: strong, away: weak } });
    const shaky = game({ tech: { home: weak, away: strong } }, [{ c: 0.75, f: 0.75 }]);
    const r = engine.evaluate([pick(sound), pick(shaky)], ctx([])) as Report & { onForm: Pick[] };
    expect(r.onForm[0]!.g.id).toBe(shaky.id);
    expect(r.say[0]).toMatch(new RegExp(`most likely to break is ${shaky.home} to win`));
  });

  it("says when one side's record is too short to read much from, without counting it against the bet", () => {
    const g = game({ tech: { home: { ...weak, n: 1, last: weak.last.slice(0, 1) }, away: strong } }, [{ s: "away", t: "Away to win" }]);
    const read = matchup(g, g.legs[0]!) as Read & { note: string | null };
    expect(read.note).toMatch(/have only 1 recent game on record here, so this read is thin/);
    expect(read.against.some((x) => /recent game/.test(x.text))).toBe(false);
  });

  it("says when there is nothing to read", () => {
    const g = game();
    expect(matchup(g, g.legs[0]!)).toMatchObject({ none: true, risk: 0, against: [] });
    const r = engine.evaluate([pick(game({ tech: { home: strong, away: weak } }))], ctx([]));
    expect(r.say[0]).toMatch(/no leg stands out/);
  });
});

type Placed = {
  americanOf: (p: number) => string;
  readPrice: (text: unknown) => { price: number; american: string } | null;
  readCents: (text: unknown) => { p: number; shown: string } | null;
  exchangePrice: (p: number, rate: number, spent?: number | null, fee?: number | null) => { net: number; fee: number; exact: boolean };
  placedBet: (book: string, picks: Pick[], typed: Record<string, Record<string, string>>, opts?: { slip?: string; stake?: string; maker?: boolean }) => { error?: string; unknown?: string[]; bet?: { book: string; slip_american: string | null; slip_price: number | null; stake: number | null; legs: Array<Record<string, unknown>> } };
  worth: (price: number, chance: number) => number;
  slipCost: (legs: Array<{ p: number; f: number; e?: number }>) => { back: number; keep: number; perLeg: number; estimated: boolean } | null;
};
const placed = engine as unknown as Placed;

describe("prices typed on the page", () => {
  it("reads American odds as BetMGM shows them, and decimal odds too", () => {
    expect(placed.readPrice("+120")).toEqual({ price: 2.2, american: "+120" });
    expect(placed.readPrice("-450")!.price).toBeCloseTo(1.2222, 4);
    expect(placed.readPrice(" \u2212450 ")!.american).toBe("-450");
    expect(placed.readPrice("120")).toEqual({ price: 2.2, american: "+120" });
    expect(placed.readPrice("even")).toEqual({ price: 2, american: "EVEN" });
    expect(placed.readPrice("1.40")).toEqual({ price: 1.4, american: "-250" });
    expect(placed.readPrice("1,4")!.price).toBe(1.4);
    for (const bad of ["", "+50", "-99", "1", "abc", "1.4.5", "+12a"]) expect(placed.readPrice(bad)).toBeNull();
  });

  it("shows a decimal price in American odds", () => {
    expect(placed.americanOf(2.2)).toBe("+120");
    expect(placed.americanOf(2)).toBe("+100");
    expect(placed.americanOf(1.25)).toBe("-400");
    expect(placed.americanOf(1)).toBe("");
  });

  it("reads an exchange price in cents, however it is typed", () => {
    for (const t of ["72", "72¢", "72c", " 72 ¢", "0.72", "$0.72"]) expect(placed.readCents(t)).toEqual({ p: 0.72, shown: "72¢" });
    expect(placed.readCents("72.5")).toEqual({ p: 0.725, shown: "72.5¢" });
    for (const bad of ["", "0", "100", "150", "abc", "-5", "0.005"]) expect(placed.readCents(bad)).toBeNull();
  });

  it("prices an exchange trade after its fee, exactly when the fill is typed", () => {
    const est = placed.exchangePrice(0.72, 0.07);
    expect(est.fee).toBeCloseTo(0.07 * 0.72 * 0.28, 12);
    expect(est.net).toBeCloseTo(1 / (0.72 + 0.07 * 0.72 * 0.28), 12);
    expect(est.exact).toBe(false);
    const fill = placed.exchangePrice(0.5, 0.07, 50, 1.75);
    expect(fill).toEqual({ net: 100 / 51.75, fee: 0.0175, exact: true });
    expect(placed.exchangePrice(0.5, 0).net).toBe(2);
  });

  it("saves a BetMGM slip with every leg at the typed price beside DraftKings'", () => {
    const a = game({}, [{ p: 1.25, f: 0.78 }]); const b = game({ sport: "basketball", competition: "nba" }, [{ p: 1.5, f: 0.64 }]);
    const picks = [pick(a), pick(b)];
    // A leg with no price is saved at -1000 rather than stopping the save; one typed wrong still stops it.
    const blank = placed.placedBet("betmgm", picks, { [picks[0]!.key]: { price: "-450" } });
    expect(blank.error).toBeUndefined();
    expect(blank.bet!.legs[1]).toMatchObject({ shown: "-1000", price: 1.1, net: 1.1 });
    expect(blank.unknown).toEqual([picks[1]!.l.t]);
    expect(placed.placedBet("betmgm", picks, { [picks[0]!.key]: { price: "-450" }, [picks[1]!.key]: { price: "abc" } }).error).toMatch(/neither \+120-style/);
    const typed = { [picks[0]!.key]: { price: "-450" }, [picks[1]!.key]: { price: "+105" } };
    // A thousands comma is a thousand, a decimal comma a fraction, and the stake box reads them alike.
    expect(placed.placedBet("betmgm", picks, typed, { stake: "1,000" }).bet!.stake).toBe(1000);
    expect(placed.placedBet("betmgm", picks, typed, { stake: "$2,5" }).bet!.stake).toBe(2.5);
    const made = placed.placedBet("betmgm", picks, typed, { slip: "+170", stake: "10" });
    expect(made.bet).toMatchObject({ book: "betmgm", slip_american: "+170", slip_price: 2.7, stake: 10 });
    expect(made.bet!.legs[1]).toMatchObject({ id: b.id, sport: "basketball", league: "nba", market: "winner", side: "home", line: null, shown: "+105", price: 2.05, net: 2.05, dk: { price: 1.5, chance: 0.64, estimated: false } });
    expect(placed.placedBet("betmgm", picks, typed).bet).toMatchObject({ slip_american: null, slip_price: null, stake: null });
    expect(placed.placedBet("betmgm", picks, typed, { slip: "x" }).error).toMatch(/slip price/);
    expect(placed.placedBet("betmgm", picks, typed, { stake: "-3" }).error).toMatch(/plain dollar|stake/);
  });

  it("saves each leg traded on an exchange as its own trade, with its fee", () => {
    const a = game({}, [{ p: 1.25, f: 0.78 }]); const b = game({}, [{ p: 1.5, f: 0.64 }]);
    const picks = [pick(a), pick(b)];
    expect(placed.placedBet("kalshi", picks, {}).error).toMatch(/at least one leg/);
    expect(placed.placedBet("kalshi", picks, { [picks[0]!.key]: { price: "abc" } }).error).toMatch(/in cents/);
    const made = placed.placedBet("kalshi", picks, { [picks[1]!.key]: { price: "62¢", spent: "31", fee: "0.83" } });
    expect(made.bet).toMatchObject({ book: "kalshi", slip_american: null, slip_price: null, stake: null });
    expect(made.bet!.legs).toHaveLength(1);
    expect(made.bet!.legs[0]).toMatchObject({ id: b.id, shown: "62¢", price: 1.6129, fee_rate: 0.07, spent: 31, fee_paid: 0.83, maker: false });
    expect(made.bet!.legs[0]!.net).toBeCloseTo(50 / 31.83, 4);
    const maker = placed.placedBet("polymarket", picks, { [picks[0]!.key]: { price: "75" } }, { maker: true });
    expect(maker.bet!.legs[0]).toMatchObject({ shown: "75¢", fee_rate: 0, net: 1.3333, maker: true });
    expect(placed.placedBet("nowhere", picks, {}).error).toMatch(/Choose/);
  });

  it("values a price against the margin-free chance", () => {
    expect(placed.worth(2.2, 0.5)).toBeCloseTo(0.1, 12);
    expect(placed.worth(1.25, 0.78)).toBeCloseTo(-0.025, 12);
  });

  it("adds a football competition's likeliest total and both-teams-to-score leg, only at 65% or more", () => {
    type Fav = { sport: string; comps: Array<{ competition: string; goals: Array<{ l: BoardLeg }> }> };
    const fav = (engine as unknown as { favourites: (g: BoardGame[], o: { now?: number }) => Fav[] }).favourites;
    const now = Date.parse("2026-12-03T00:00Z");
    const g1 = game({ competition: "fra.2" }, [{ s: "home", c: 0.7 }, { m: "total", s: "over", l: 1.5, c: 0.74, e: 1 }, { m: "total", s: "under", l: 3.5, c: 0.71, e: 1 }, { m: "btts", s: "no", c: 0.62, e: 1 }]);
    const g2 = game({ competition: "fra.2" }, [{ s: "home", c: 0.6 }, { m: "total", s: "over", l: 1.5, c: 0.8, e: 1 }, { m: "btts", s: "yes", c: 0.66, e: 1 }]);
    const nba = game({ sport: "basketball", competition: "nba" }, [{ s: "home", c: 0.8 }, { m: "total", s: "over", l: 221.5, c: 0.7 }]);
    const out = fav([g1, g2, nba], { now });
    const ligue2 = out.find((s) => s.sport === "soccer")!.comps[0]!;
    expect(ligue2.goals.map((x) => [x.l.m, x.l.c])).toEqual([["total", 0.8], ["btts", 0.66]]);
    // Totals elsewhere are priced near 50/50, so other sports show none.
    expect(out.find((s) => s.sport === "basketball")!.comps[0]!.goals).toEqual([]);
    // Below 65% nothing goes up: g1's 62% both-teams-to-score never shows.
    const low = fav([game({ competition: "x" }, [{ s: "home", c: 0.7 }, { m: "btts", s: "no", c: 0.62, e: 1 }])], { now });
    expect(low[0]!.comps[0]!.goals).toEqual([]);
  });

  it("finds the two likeliest winners in each competition, grouped by sport", () => {
    const fav = (engine as unknown as { favourites: (g: BoardGame[], o: { per?: number; now?: number }) => Array<{ sport: string; comps: Array<{ competition: string; picks: Array<{ l: BoardLeg; key: string }> }> }> }).favourites;
    const two = (c: number, comp: string, sport = "soccer", kickoff = "2026-12-05T15:00Z") =>
      game({ competition: comp, sport, kickoff }, [{ s: "home", c, p: 1 / c }, { s: "draw", c: 0.9 }, { s: "away", c: 1 - c, p: 1 / (1 - c) }]);
    const games = [two(0.8, "tur.1"), two(0.9, "tur.1"), two(0.55, "tur.1"), two(0.3, "eng.1"), two(0.45, "eng.1"), two(0.95, "nba", "basketball"), two(0.99, "tur.1", "soccer", "2026-12-01T15:00Z")];
    const out = fav(games, { per: 2, now: Date.parse("2026-12-03T00:00Z") });
    expect(out.map((s) => s.sport)).toEqual(["basketball", "soccer"]);
    const soccer = out[1]!.comps;
    expect(soccer.map((c) => c.competition)).toEqual(["tur.1", "eng.1"]);
    // Galatasaray-style favourites first; the started game and the draw never appear.
    expect(soccer[0]!.picks.map((x) => x.l.c)).toEqual([0.9, 0.8]);
    // The away side when it is the likelier, here 70% and 55%.
    expect(soccer[1]!.picks.map((x) => [x.l.s, Math.round(x.l.c * 100)])).toEqual([["away", 70], ["away", 55]]);
    expect(fav(games, { per: 2, now: Date.parse("2026-12-03T00:00Z"), min: 0.92 } as never).map((s) => s.sport)).toEqual(["basketball"]);
  });

  it("counts a league's two favourites each day when given the day, so today's best is not crowded out by later games", () => {
    type Fav = { sport: string; comps: Array<{ competition: string; day: string | null; picks: Array<{ l: BoardLeg }> }> };
    const fav = (engine as unknown as { favourites: (g: BoardGame[], o: { per?: number; now?: number; dayOf?: (k: string) => string }) => Fav[] }).favourites;
    const at = (c: number, kickoff: string) => game({ competition: "por.1", kickoff }, [{ s: "home", c }, { s: "away", c: 1 - c }]);
    // Sporting at 54% on Saturday, Porto and Benfica higher on Sunday and Monday: the Primeira Liga on 12 Dec.
    const games = [at(0.54, "2026-12-12T20:30Z"), at(0.48, "2026-12-12T18:00Z"), at(0.86, "2026-12-13T20:30Z"), at(0.67, "2026-12-14T20:15Z")];
    const now = Date.parse("2026-12-12T06:00Z");
    const week = fav(games, { per: 2, now })[0]!.comps;
    expect(week.map((c) => [c.day, c.picks.map((x) => x.l.c)])).toEqual([[null, [0.86, 0.67]]]);
    const daily = fav(games, { per: 2, now, dayOf: (k) => k.slice(0, 10) })[0]!.comps;
    expect(daily.map((c) => [c.day, c.picks.map((x) => x.l.c)])).toEqual([["2026-12-13", [0.86]], ["2026-12-14", [0.67]], ["2026-12-12", [0.54, 0.52]]]);
  });

  it("prices a round robin: every slip of k legs, the stake split between them", () => {
    type RR = { k: number; n: number; bets: number; allWin: number; any: number; profit: number; avg: number };
    const rr = (engine as unknown as { roundRobin: (l: Array<{ p: number; c: number }>, k: number, o?: { trials?: number; seed?: number }) => RR | null }).roundRobin;
    const legs = [{ p: 2, c: 0.5 }, { p: 2, c: 0.5 }, { p: 2, c: 0.5 }];
    const two = rr(legs, 2)!;
    // Three slips of two legs, a third of the stake each: 4/3 each when all win, so 4 in all.
    expect(two.bets).toBe(3);
    expect(two.allWin).toBeCloseTo(4, 12);
    // At fair prices the average back is the stake; at least 2 of 3 coin flips is 50%.
    expect(two.avg).toBeCloseTo(1, 12);
    expect(two.any).toBeCloseTo(0.5, 1);
    // Exactly two winners pays 4/3, a profit, so profit and any return are the same chance here.
    expect(two.profit).toBeCloseTo(two.any, 12);
    expect(rr(legs, 2)).toEqual(two);
    const all = rr(legs, 3)!;
    expect(all.bets).toBe(1);
    expect(all.allWin).toBeCloseTo(8, 12);
    expect(rr(legs, 4)).toBeNull();
  });

  it("says what a slip returns per dollar at the market's own chances, and the cut per leg", () => {
    expect(placed.slipCost([])).toBeNull();
    const c = placed.slipCost([{ p: 1.9, f: 0.5 }, { p: 1.25, f: 0.76 }])!;
    expect(c.back).toBeCloseTo(0.95 * 0.95, 12);
    expect(c.keep).toBeCloseTo(1 - 0.9025, 12);
    expect(c.perLeg).toBeCloseTo(0.05, 12);
    expect(c.estimated).toBe(false);
    expect(placed.slipCost([{ p: 1.9, f: 0.5, e: 1 }])!.estimated).toBe(true);
  });

  it("tells the page where to save a bet, and nowhere on the preview", () => {
    const board = { games: [game()], history };
    const w = { built: "2026-12-01T05:00Z", rules, tabs: {}, markets: {}, board } as unknown as Parameters<typeof renderBuilder>[0];
    const read = (html: string) => JSON.parse(/<script type="application\/json" id="bs-data">(.*?)<\/script>/s.exec(html)![1]!);
    expect(read(renderBuilder(w)).bets).toBeNull();
    expect(read(renderBuilder(w, null, "/admin/sports-intel/live", "/admin/sports-intel/bets")).bets).toBe("/admin/sports-intel/bets");
  });

  it("tells the page where the slip is kept on the site, and keeps it in the browser only on the preview", () => {
    const board = { games: [game()], history };
    const w = { built: "2026-12-01T05:00Z", rules, tabs: {}, markets: {}, board } as unknown as Parameters<typeof renderBuilder>[0];
    const read = (html: string) => JSON.parse(/<script type="application\/json" id="bs-data">(.*?)<\/script>/s.exec(html)![1]!);
    expect(read(renderBuilder(w)).slip).toBeNull();
    expect(read(renderBuilder(w, null, null, null, null, null, "/admin/sports-intel/slip")).slip).toBe("/admin/sports-intel/slip");
  });

  it("puts the slip in a panel with a collapsed tab, outside the games list", () => {
    const w = { built: "2026-12-01T05:00Z", rules, tabs: {}, markets: {}, board: { games: [game()], history } } as unknown as Parameters<typeof renderBuilder>[0];
    const html = renderBuilder(w);
    expect(html).toContain('id="bs-tab"');
    expect(html).toContain('aria-controls="bs-body"');
    expect(html).toContain('id="bs-collapse"');
    expect(html.indexOf('id="bs-slip"')).toBeGreaterThan(html.indexOf('id="bs-list"'));
  });
});

describe("the Value tab", () => {
  it("removes expired reference prices from Value", () => {
    const g = game({ xat: new Date(NOW - 31 * 3600000).toISOString() }, [{ p: 2.1, pf: 0.5 }]);
    expect(engine.valueBets([g], { now: NOW })).toEqual([]);
    g.xat = new Date(NOW).toISOString();
    expect(engine.valueBets([g], { now: NOW })).toHaveLength(1);
  });

  it("lists a leg a book pays above Pinnacle's fair chance, best price first, with a Kelly share", () => {
    // Pinnacle says 50%; BetMGM pays 2.10, so $1 returns 1.05 on average: a 5% edge.
    const g = game({}, [{ p: 1.95, pf: 0.5, x: { draftkings: 1.95, betmgm: 2.1, pinnacle: 1.98 } }]);
    const [v] = engine.valueBets([g], { now: NOW });
    expect(v!.best.book).toBe("betmgm");
    expect(v!.edge).toBeCloseTo(0.05, 6);
    expect(v!.kelly).toBeCloseTo(0.05 / 1.1, 6);
    expect(v!.worth).toEqual(["betmgm"]);
    expect(v!.offers.map((o) => o.book)).not.toContain("pinnacle");
  });

  it("counts theScore Bet, Hard Rock Bet, Bally Bet and betPARX among the books", () => {
    const g = game({}, [{ p: 1.95, pf: 0.5, x: { draftkings: 1.95, espnbet: 2.02, hardrockbet: 2.12, ballybet: 2.06, betparx: 2.04, pinnacle: 1.98 } }]);
    const [v] = engine.valueBets([g], { now: NOW });
    expect(v!.best.book).toBe("hardrockbet");
    expect(v!.offers.map((o) => o.book)).toEqual(["hardrockbet", "ballybet", "betparx", "espnbet", "draftkings"]);
    expect(v!.worth).toEqual(["hardrockbet", "ballybet", "betparx"]); // theScore Bet 2.02 is a 1% edge, under the 2% floor
  });

  it("looks only at the books chosen under the tabs", () => {
    const g = game({}, [{ p: 1.95, pf: 0.5, x: { draftkings: 1.95, betmgm: 2.1, fanduel: 2.08 }, ex: { kalshi: 0.45 } }]);
    const [v] = engine.valueBets([g], { now: NOW, books: ["fanduel", "draftkings"] });
    expect(v!.best.book).toBe("fanduel");
    expect(v!.offers.map((o) => o.book)).toEqual(["fanduel", "draftkings"]);
    expect(engine.valueBets([g], { now: NOW, books: ["draftkings"] })).toEqual([]);
  });

  it("scores an exchange after its taker fee, and shows the fee a resting order would pay", () => {
    // Kalshi at 45c: 1/0.45 = 2.22 before fee; the taker fee takes it to about 2.15.
    const g = game({}, [{ p: 1.9, pf: 0.5, ex: { kalshi: 0.45 } }]);
    const [v] = engine.valueBets([g], { now: NOW });
    expect(v!.best.book).toBe("kalshi");
    expect(v!.best.net).toBeCloseTo(1 / (0.45 + 0.07 * 0.45 * 0.55), 6);
    expect(v!.best.maker!).toBeGreaterThan(v!.best.net);
  });

  it("leaves out edges too small, too large to be real, estimated prices, legs without Pinnacle, and started games", () => {
    const small = game({}, [{ p: 2.02, pf: 0.5 }]);
    const silly = game({}, [{ p: 3, pf: 0.5 }]);
    const estimated = game({}, [{ p: 2.2, pf: 0.5, e: 1 }]);
    const noSharp = game({}, [{ p: 2.2 }]);
    const started = game({ kickoff: "2026-11-30T15:00Z" }, [{ p: 2.2, pf: 0.5 }]);
    expect(engine.valueBets([small, silly, estimated, noSharp, started], { now: NOW })).toEqual([]);
    expect(engine.VALUE_MIN).toBe(0.02);
  });

  it("starts a slip from the two best value bets, one per game", () => {
    const a = game({}, [{ p: 2.16, pf: 0.5 }, { s: "away", p: 2.12, pf: 0.5 }]);
    const b = game({}, [{ p: 2.06, pf: 0.5 }]);
    const c = game({}, [{ p: 2.1, pf: 0.5 }]);
    const top = engine.valueStart([a, b, c], { now: NOW });
    expect(top.map((v) => v.key)).toEqual([engine.key(a, a.legs[0]!), engine.key(c, c.legs[0]!)]);
    expect(engine.valueStart([game()], { now: NOW })).toEqual([]);
  });

  it("ranks the biggest edge first", () => {
    const a = game({}, [{ p: 2.06, pf: 0.5 }]);
    const b = game({}, [{ p: 2.16, pf: 0.5 }]);
    expect(engine.valueBets([a, b], { now: NOW }).map((v) => v.key)).toEqual([engine.key(b, b.legs[0]!), engine.key(a, a.legs[0]!)]);
  });
});

describe("published V4 slip comparison", () => {
  const v4 = (league: string, teams: string[], correlated: string[] = []) => ({
    version: 1, source: "V4", status: "experimental", p: [.55, .25, .2], teams, league, correlated, issuedAt: new Date(NOW).toISOString(),
  });
  const run = (picks: Pick[]) => engine.evaluate(picks, ctx(picks)) as Report & { v4: { chance: number | null; warnings: string[] } | null };
  const a = pick(game({ v4: v4("en.1", ["1","2"], ["fr.1"]) }));
  it("combines supported markets alongside the untouched production chance", () => {
    const b = pick(game({ v4: v4("es.1", ["3","4"]) }, [{ m: "double_chance", s: "away", l: .5 }]));
    expect(run([a,b]).v4?.chance).toBeCloseTo(.55 * .45);
    expect(run([a,b]).chance).toBeCloseTo(.72 * .72);
    expect(run([a,pick(game())]).v4?.chance).toBeNull();
    expect(run([pick(game())]).v4).toBeNull();
  });
  it("withholds correlated estimates, identifies shared teams, and ignores stale inputs", () => {
    for (const [league, team, warning] of [["en.1","3","Same league"], ["es.1","2","Shared team"], ["fr.1","3","Historically correlated leagues"]] as const) {
      const b = pick(game({ v4: v4(league, [team,"4"]) }));
      expect(run([a,b]).v4).toMatchObject({ chance: null, warnings: [warning] });
      expect(run([b,a]).v4).toMatchObject({ chance: null, warnings: [warning] });
    }
    const stale = { ...v4("en.1", ["1","2"]), issuedAt: "2026-11-30T00:00:00Z" };
    expect(run([pick(game({v4: stale}))]).v4).toBeNull();
  });
});

it("keeps only upcoming, available games at each kickoff", () => {
  const keys = ["a", "b", "c", "invalid", "missing"];
  const board = new Map(keys.slice(0, 4).map((id, i) => [id, { g: { id, kickoff: i === 3 ? "bad" : new Date(1000 * (i + 1)).toISOString() } }]));
  expect(engine.upcomingKeys(keys, board, new Set(), 0)).toEqual(["a", "b", "c"]);
  expect(engine.upcomingKeys(keys, board, new Set(["c"]), 1000)).toEqual(["b"]);
  expect(engine.upcomingKeys(keys, board, new Set(), 3000)).toEqual([]);
});
