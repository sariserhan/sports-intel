import { describe, expect, it } from "vitest";

import { judgeFreshness } from "../../src/forward/dataset.js";
import { matchKey } from "../../src/forward/names.js";

describe("team names across results and history", () => {
  it("matches the Eredivisie's short spellings to the history's names", () => {
    // These three left 14 of 126 due matches without a result on 3 Dec 2026.
    expect(matchKey("nl.1", "Excelsior")).toBe(matchKey("nl.1", "SBV Excelsior"));
    expect(matchKey("nl.1", "Willem II")).toBe(matchKey("nl.1", "Willem II Tilburg"));
    expect(matchKey("nl.1", "Ajax Amsterdam")).toBe(matchKey("nl.1", "AFC Ajax"));
    expect(matchKey("nl.1", "Ajax")).toBe(matchKey("nl.1", "AFC Ajax"));
    // The earlier spellings still hold.
    expect(matchKey("nl.1", "Excelsior Rotterdam")).toBe(matchKey("nl.1", "SBV Excelsior"));
    expect(matchKey("nl.1", "Willem II (football club)")).toBe(matchKey("nl.1", "Willem II Tilburg"));
  });

  it("calls a league behind when under its share of due matches have a result", () => {
    const played = (n: number, have: number) => Array.from({ length: n }, (_, i) => ({ date: "2026-11-29", hasResult: i < have }));
    expect(judgeFreshness("nl.1", "2026-12-03", played(126, 112)).status).toBe("stale");
    expect(judgeFreshness("nl.1", "2026-12-03", played(126, 126)).status).toBe("fresh");
  });
});
