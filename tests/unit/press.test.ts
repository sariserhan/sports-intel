import { describe, expect, it } from "vitest";

import type { Board } from "../../src/dashboard/builder.js";
import { attachPress, type Press } from "../../src/dashboard/press.js";

const board = () => ({
  history: {},
  games: [
    { id: "g1", sport: "soccer", competition: "ita.1", kickoff: "2026-12-06T17:00Z", home: "Juventus", away: "Udinese", hold: { home: [], away: [], total: [] }, legs: [] },
    { id: "g2", sport: "soccer", competition: "ita.1", kickoff: "2026-12-06T19:45Z", home: "AC Milan", away: "Parma", hold: { home: [], away: [], total: [] }, legs: [] },
  ],
}) as unknown as Board;
const item = (u: string, t = "Juve, nuovo infortunio") => ({ t, u, p: "ANSA", lang: "it", at: "2026-12-04T17:46Z", tags: ["injury"] });

describe("local press on the board", () => {
  it("puts each game's headlines on it and says when they were read", () => {
    const b = board();
    const press: Press = { built: "2026-12-05T05:06Z", feeds: 37, failed: [], games: { g1: { home: [item("https://ansa.it/a")] } } };
    expect(attachPress(b, press)).toEqual({ built: "2026-12-05T05:06Z", feeds: 37, failed: [], games: 1 });
    expect(b.games[0]!.press).toEqual({ home: [item("https://ansa.it/a")], away: [] });
    expect(b.games[1]!.press).toBeUndefined();
  });

  it("drops any link that is not a web address, and a game left with none", () => {
    const b = board();
    const press: Press = { built: "x", feeds: 1, failed: [], games: { g1: { home: [item("javascript:alert(1)")], away: [item("https://x.it/b")] }, g2: { home: [item("data:text/html,x")] } } };
    expect(attachPress(b, press)!.games).toBe(1);
    expect(b.games[0]!.press).toEqual({ home: [], away: [item("https://x.it/b")] });
    expect(b.games[1]!.press).toBeUndefined();
  });

  it("is absent without a press file", () => {
    expect(attachPress(board(), null)).toBeNull();
  });
});
