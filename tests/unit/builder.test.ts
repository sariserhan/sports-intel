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
  key: (g: BoardGame, l: BoardLeg) => string;
  passes: (g: BoardGame, l: BoardLeg, rules: Weekly["rules"]) => boolean;
  distribution: (chances: number[]) => number[];
  band: (history: Board["history"], sport: string, market: string, chance: number) => { from: number } | null;
  bestOf: (cands: Pick[], n: number, target: number, cap?: number) => Pick[] | null;
  reasons: (g: BoardGame, l: BoardLeg, history: Board["history"]) => string[];
  evaluate: (picks: Pick[], ctx: Record<string, unknown>) => Report;
};

// The tests run the same text the page runs.
const engine = new Function(`${BUILDER_SCRIPT}\nreturn SLIP_ENGINE;`)() as Engine;

const rules = { min_leg: 0.6, min_price: 1.05, cap_mix: 4, cap_sport: 8, max_legs: 25, long_share: 0.8 };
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

  it("plays a slip of legs from its own list", () => {
    const legs = [game(), game(), game(), game()].map((g) => pick(g));
    const r = engine.evaluate(legs, ctx(legs));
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

  it("sits next to Picks and carries its script, which never closes its own element", () => {
    const page = renderPicksPage(weekly({ games: [game()], history }));
    expect(page).toContain('data-panel="build"');
    expect(page).toContain('id="bs-eval"');
    expect(BUILDER_SCRIPT).not.toMatch(/<\/script/i);
  });
});
