import { describe, expect, it } from "vitest";

import { moveKickoff } from "../../src/forward/dataset.js";

describe("moveKickoff", () => {
  it("takes the date a bookmaker observed over the schedule's", () => {
    expect(moveKickoff({ date: "2026-11-07" }, new Date("2026-11-06T20:00:00Z"))).toEqual({ date: "2026-11-06", moved: true, source: "provider", scheduleDate: "2026-11-07" });
  });

  it("notes when the two agree", () => {
    expect(moveKickoff({ date: "2026-11-07" }, new Date("2026-11-07T15:00:00Z")).moved).toBe(false);
  });
});
