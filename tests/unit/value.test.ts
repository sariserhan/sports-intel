import { describe, expect, it } from "vitest";

import type { Board } from "../../src/dashboard/builder.js";
import { logValue, type ValueEntry } from "../../src/dashboard/value.js";
import type { Weekly } from "../../src/dashboard/weekly.js";

const NOW = new Date("2026-12-01T05:20:00Z");
const weekly = (p: number, kickoff = "2026-12-02T00:00Z") => ({
  board: {
    history: {},
    games: [{ id: "g1", sport: "basketball", competition: "nba", kickoff, home: "H", away: "A", hold: { home: [], away: [], total: [] },
      legs: [{ m: "winner", s: "home", l: null, t: "H to win", p, f: 0.5, c: 0.5, u: true, pf: 0.5 }] }],
  } as unknown as Board,
}) as unknown as Weekly & { board: Board };

describe("the value bets' log", () => {
  it("logs a value bet at its first price and only marks it seen again later", () => {
    const first = logValue({}, weekly(2.1), null, null, NOW);
    expect(first.added).toBe(1);
    const entry = Object.values(first.log)[0] as ValueEntry;
    expect(entry).toMatchObject({ id: "g1", book: "draftkings", price: 2.1, fair: 0.5, edge: 0.05, found: "2026-12-01T05:20Z" });
    const again = logValue(first.log, weekly(2.2), null, null, new Date("2026-12-01T10:45:00Z"));
    expect(again.added).toBe(0);
    expect((Object.values(again.log)[0] as ValueEntry).price).toBe(2.1);
    expect((Object.values(again.log)[0] as ValueEntry).last).toBe("2026-12-01T10:45Z");
  });

  it("logs nothing without a board, without value, or after kickoff", () => {
    expect(logValue({}, null, null, null, NOW).added).toBe(0);
    expect(logValue({}, weekly(2.0), null, null, NOW).added).toBe(0);
    expect(logValue({}, weekly(2.1, "2026-12-01T05:00Z"), null, null, NOW).added).toBe(0);
  });
});
