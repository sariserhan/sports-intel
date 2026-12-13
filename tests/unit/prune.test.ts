import { describe, expect, it } from "vitest";
import { worthCompacting } from "../../src/db/prune.js";

const MB = 1_048_576;

describe("when the prune rewrites a table", () => {
  it("goes by spare room, as measured on 12 Dec", () => {
    // odds_snapshots: 49.4 MB holding 28.6 MB of rows; source_artifacts: 51.7 MB holding 25.8 MB.
    expect(worthCompacting(49.4 * MB, 28.6 * MB)).toBe(true);
    expect(worthCompacting(51.7 * MB, 25.8 * MB)).toBe(true);
    // dashboard_snapshots: 18.5 MB holding 15.1 MB, about 1 MB spare once page overhead is allowed.
    expect(worthCompacting(18.5 * MB, 15.1 * MB)).toBe(false);
  });

  it("needs both 8 MB and a fifth of the table spare", () => {
    // Half spare but small: not worth a rewrite.
    expect(worthCompacting(10 * MB, 4 * MB)).toBe(false);
    // 10 MB spare in a 400 MB table: under a fifth.
    expect(worthCompacting(400 * MB, (390 / 1.15) * MB)).toBe(false);
    expect(worthCompacting(0, 0)).toBe(false);
  });
});
