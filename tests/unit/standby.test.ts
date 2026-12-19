import { test, expect } from "vitest";
import { distinct, pressure } from "../../src/db/standby.js";

test("storage actions start precisely at their thresholds", () => {
  for (const [percent, stage] of [
    [0, "normal"],
    [60, "warning"],
    [70, "cleanup"],
    [80, "archive"],
    [90, "essential only"],
    [95, "handover"],
  ] as const)
    expect(pressure(percent * 1048576, 100).stage).toBe(stage);
  expect(() => distinct("project/primary/db/1", "project/other/db/2")).toThrow(/separate/);
});
