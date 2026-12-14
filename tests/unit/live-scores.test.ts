import { describe, expect, it, vi } from "vitest";

import { settleLeg, type Ticket } from "../../src/dashboard/bettors.js";
import { renderBettors } from "../../src/dashboard/bettors-page.js";
import { emptyLedger } from "../../src/dashboard/bettors.js";
import { ESPN_CODE, LIVE_SCORES_SCRIPT, legAttrs, liveAttrs } from "../../src/dashboard/live-scores.js";

/** The page's own settle function, lifted out of the script. */
function pageSettle() {
  const body = /\/\*settle\*\/(function settleLeg[\s\S]*?)\/\*end\*\//.exec(LIVE_SCORES_SCRIPT)![1]!;
  return new Function(`${body}; return settleLeg;`)() as (m: string, s: string, l: number | null, hs: number, as: number, finish: string | null, sport: string) => 1 | 0 | null | undefined;
}

describe("live scores on the page", () => {
  it("is a script that parses", () => {
    expect(() => new Function(LIVE_SCORES_SCRIPT)).not.toThrow();
  });

  it("settles a leg exactly as the daily run does", () => {
    const page = pageSettle();
    const legs: Array<[string, string, number | null]> = [
      ["winner", "home", null], ["winner", "draw", null], ["winner", "away", null],
      ["double_chance", "home", null], ["double_chance", "away", null],
      ["handicap", "home", -1.5], ["handicap", "away", 1.5], ["handicap", "home", -1], ["handicap", "away", 0],
      ["total", "over", 2.5], ["total", "under", 2.5], ["total", "over", 3], ["total", "under", 45.5],
    ];
    const scores: Array<[number, number]> = [[0, 0], [1, 0], [0, 1], [2, 1], [1, 2], [3, 3], [4, 0], [24, 21], [21, 24], [20, 20]];
    let n = 0;
    for (const [m, s, l] of legs) for (const [hs, as] of scores) for (const finish of ["FT", "AET", "FT-Pens", "Final/OT"]) for (const sport of ["soccer", "football", "basketball"]) {
      expect(page(m, s, l, hs, as, finish, sport), `${m} ${s} ${l} ${hs}-${as} ${finish} ${sport}`).toBe(settleLeg({ m, s, l }, hs, as, finish, sport));
      n += 1;
    }
    expect(n).toBeGreaterThan(1000);
    // Both teams to score, which only saved bets have; a market it does not know is left alone.
    expect(page("btts", "yes", null, 1, 1, "FT", "soccer")).toBe(1);
    expect(page("btts", "no", null, 1, 0, "FT", "soccer")).toBe(1);
    expect(page("corners", "over", 9.5, 1, 0, "FT", "soccer")).toBeUndefined();
  });

  it("checks every minute while a game is in play, else every 15 minutes", () => {
    expect(LIVE_SCORES_SCRIPT).toContain("EVERY=15*60e3,FAST=60e3");
    expect(LIVE_SCORES_SCRIPT).toContain("Date.now()-last>=(inPlay?FAST:EVERY)-1e3");
    expect(LIVE_SCORES_SCRIPT).toContain('ev.state==="in")live=true');
  });

  it("shows GOAL on the scorer's side for 8 seconds, and a struck-through NO GOAL when a score is taken back", () => {
    vi.useFakeTimers();
    const body = /\/\*scored\*\/(function scored[\s\S]*?)\/\*end\*\//.exec(LIVE_SCORES_SCRIPT)![1]!;
    type El = { className: string; textContent: string; innerHTML: string; removed: boolean; at: string; classList: { list: Set<string>; add(c: string): void; remove(c: string): void }; setAttribute(): void; remove(): void; after(e: El): void; before(e: El): void; querySelector(): El | null };
    const make = (): El => {
      const list = new Set<string>();
      return { className: "", textContent: "", innerHTML: "", removed: false, at: "", classList: { list, add: (c) => list.add(c), remove: (c) => list.delete(c) }, setAttribute() {}, remove() { this.removed = true; }, after(e) { e.at = "after"; }, before(e) { e.at = "before"; }, querySelector: () => null };
    };
    const made: El[] = [];
    const document = { createElement: () => { const el = make(); made.push(el); return el; } };
    const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (m) => "&#" + m.charCodeAt(0) + ";");
    const scored = new Function("document", "esc", `${body};return scored;`)(document, esc) as (box: El, before: string | undefined, ev: object, sport: string) => void;
    const bold = make();
    const box = { ...make(), querySelector: () => bold };
    const ev = (hs: number, as: number) => ({ hs, as, home: "Arsenal", away: "Chelsea" });

    scored(box, undefined, ev(1, 0), "soccer"); // the first score seen: nothing to celebrate
    scored(box, "1-0", ev(1, 0), "soccer"); // unchanged
    expect(made).toHaveLength(0);
    scored(box, "1-0", ev(1, 1), "soccer");
    expect(made[0]!.textContent).toBe("GOAL! Chelsea");
    expect(made[0]!.at).toBe("after"); // the away side is right of the score
    expect(bold.classList.list.has("lv-pop")).toBe(true);
    vi.advanceTimersByTime(7999);
    expect(made[0]!.removed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(made[0]!.removed).toBe(true);
    expect(bold.classList.list.has("lv-pop")).toBe(false);
    scored(box, "1-1", ev(2, 1), "soccer");
    expect(made[1]!.at).toBe("before"); // the home side is left of it
    scored(box, "2-1", ev(1, 1), "soccer"); // VAR took it back
    expect(made[2]!.className).toBe("lv-goal off");
    expect(made[2]!.innerHTML).toBe("NO <s>GOAL</s> Arsenal");
    expect(made[2]!.at).toBe("before");
    expect(bold.classList.list.has("lv-drop")).toBe(true);
    scored(box, "1-1", ev(2, 2), "hockey"); // both went up between checks: one banner each side
    expect(made.slice(3).map((m) => m.textContent)).toEqual(["GOAL! Arsenal", "GOAL! Chelsea"]);
    scored(box, "7-3", ev(14, 3), "football");
    expect(made[5]!.textContent).toBe("SCORE! Arsenal");
    scored(box, "88-80", ev(90, 80), "basketball"); // pops only
    scored(box, "90-80", ev(88, 80), "basketball");
    expect(made).toHaveLength(6);
    vi.useRealTimers();
  });

  it("rotates through the scoreboards when there are more than 30", () => {
    const body = /\/\*rotate\*\/(function rotate[\s\S]*?)\/\*end\*\//.exec(LIVE_SCORES_SCRIPT)![1]!;
    const rotate = new Function(`let turn=0;const MAX_BOARDS=30;${body};return rotate;`)() as (all: number[]) => number[];
    const few = [1, 2, 3];
    expect(rotate(few)).toEqual(few);
    const many = Array.from({ length: 45 }, (_, i) => i);
    const first = rotate(many), second = rotate(many), third = rotate(many);
    expect(first).toEqual(many.slice(0, 30));
    expect(second).toEqual([...many.slice(30), ...many.slice(0, 15)]);
    expect(third).toEqual([...many.slice(15, 45)]);
    expect(new Set([...first, ...second]).size).toBe(45);
  });

  it("marks a game to look up, and only one it can find", () => {
    expect(liveAttrs("soccer", "eng.1", "740123", "2026-12-11T15:00:00Z")).toBe(' data-live="soccer|eng.1|740123|2026-12-11T15:00:00.000Z"');
    expect(liveAttrs("soccer", ESPN_CODE["de.1"]!, null, new Date("2026-12-12T14:30:00Z"), ["1. FC Köln", "SC Freiburg"])).toBe(' data-live="soccer|ger.1||2026-12-12T14:30:00.000Z" data-teams="1. FC Köln|SC Freiburg"');
    for (const missing of [liveAttrs("", "nba", "1", "2026-12-11T00:00Z"), liveAttrs("soccer", "", "1", "2026-12-11T00:00Z"), liveAttrs("soccer", "eng.1", "1", null), liveAttrs("soccer", "eng.1", null, "2026-12-11T00:00Z"), liveAttrs("soccer", "eng.1", "1", "soon")])
      expect(missing).toBe("");
    expect(legAttrs("handicap", "away", 1.5)).toBe(' data-leg="handicap|away|1.5"');
    expect(legAttrs("winner", "home", null, "won")).toBe(' data-leg="winner|home|" data-state="won"');
  });

  it("marks the bettors' open slips and their legs still to play, and nothing settled", () => {
    const ledger = emptyLedger();
    ledger.started = "2026-12-10T05:30:00Z";
    const leg = (id: string, result?: "won" | "lost") => ({ id, sport: "soccer", competition: "eng.1", kickoff: "2026-12-11T15:00Z", home: "Arsenal", away: "Everton", m: "winner", s: "home", l: null, t: "Arsenal to win", price: 1.5, chance: 0.6, ...(result ? { result, score: "2-0" } : {}) });
    const ticket = (id: string, status: Ticket["status"], legs: Ticket["legs"]): Ticket => ({ id, bettor: "soccer-medium", placed: "2026-12-10T05:30:00Z", legs, stake: 10, price: 2.25, chance: 0.36, status, payout: status === "won" ? 22.5 : status === "lost" ? 0 : null, settled: null, why: "test" });
    ledger.tickets = [ticket("a", "open", [leg("1", "won"), leg("2")]), ticket("b", "won", [leg("3", "won"), leg("4", "won")])];
    const html = renderBettors(ledger);
    // Once on the bettor's card and once under All bets.
    expect(html.match(/data-ticket(?!-)/g)).toHaveLength(2);
    expect(html.match(/data-ticket-out/g)).toHaveLength(2);
    expect(html.match(/data-live="/g)).toHaveLength(2);
    expect(html).toContain('data-live="soccer|eng.1|2|2026-12-11T15:00:00.000Z"');
    expect(html).toContain('data-leg="winner|home|" data-state="won"');
  });
});
