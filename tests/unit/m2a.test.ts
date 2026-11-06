import { describe, expect, it } from "vitest";

import { FINAL_HOLDOUT_FROM, assertNoHoldout, walkForwardWindows } from "../../src/evaluation/splits.js";
import { parseOpenLigaDb, seasonLabel } from "../../src/sources/openligadb/adapter.js";
import { SOURCES, assertUse, getSource } from "../../src/registry/sources.js";

const match = (overrides: object = {}) => ({
  matchID: 1, matchDateTimeUTC: "2024-08-23T18:30:00Z", matchIsFinished: true, lastUpdateDateTime: null,
  group: { groupName: "1. Spieltag" }, team1: { teamName: "A" }, team2: { teamName: "B" },
  matchResults: [
    { resultTypeID: 1, pointsTeam1: 0, pointsTeam2: 1 },
    { resultTypeID: 2, pointsTeam1: 2, pointsTeam2: 3 },
  ], ...overrides,
});
const parse = (rows: unknown[]) => parseOpenLigaDb(new TextEncoder().encode(JSON.stringify(rows)), 2024);

describe("parseOpenLigaDb", () => {
  it("reads the half-time and full-time results by type, not position", () => {
    const reversed = match({ matchResults: [...match().matchResults].reverse() });
    expect(parse([reversed]).fixtures[0]).toMatchObject({ htHome: 0, htAway: 1, ftHome: 2, ftAway: 3, status: "finished" });
  });

  it("keeps the stated UTC kickoff and invents no local one", () => {
    expect(parse([match()]).fixtures[0]).toMatchObject({ kickoffUtc: "2024-08-23T18:30:00.000Z", kickoffLocalDate: null });
  });

  it("does not treat a future fixture's zero placeholders as a result", () => {
    expect(parse([match({ matchIsFinished: false, matchResults: [{ resultTypeID: 2, pointsTeam1: 0, pointsTeam2: 0 }] })]).fixtures[0]).toMatchObject({ status: "scheduled", ftHome: null });
  });

  it("marks a finished match with no final score as missing", () => {
    expect(parse([match({ matchResults: [] })]).fixtures[0]).toMatchObject({ status: "result_missing", ftHome: null });
  });

  it("quarantines an unreadable row", () => {
    expect(parse([{ nonsense: true }]).quarantined).toHaveLength(1);
  });

  it("labels seasons the way openfootball does", () => {
    expect(seasonLabel(2024)).toBe("2024-25");
  });
});

describe("OpenLigaDB permissions", () => {
  it("is a cross-check only, so no match can train twice", () => {
    expect(getSource("openligadb").resultsRole).toBe("cross_check");
    expect(() => assertUse("openligadb", "ml_training")).toThrow();
  });

  it("has exactly one primary results source", () => {
    expect(SOURCES.filter((source) => source.resultsRole === "primary").map((source) => source.sourceId)).toEqual(["openfootball-football-json"]);
  });

  it("blocks redistribution for every source today", () => {
    for (const source of SOURCES) expect(() => assertUse(source.sourceId, "redistribution"), source.sourceId).toThrow();
  });
});

describe("walkForwardWindows", () => {
  const windows = walkForwardWindows({ firstTestDate: "2024-01-01", lastTestDate: "2024-01-31", stepDays: 7 });

  it("always trains strictly before it tests", () => {
    for (const window of windows) expect(Date.parse(window.trainThrough)).toBeLessThan(Date.parse(`${window.testFrom}T00:00:00Z`));
  });

  it("covers every day exactly once", () => {
    for (let index = 1; index < windows.length; index += 1) expect(windows[index]!.testFrom).toBe(windows[index - 1]!.testUntil);
    expect(windows.at(-1)!.testUntil).toBe("2024-02-01");
  });

  it("refuses a gap shorter than the result availability rule", () => {
    expect(() => walkForwardWindows({ firstTestDate: "2024-01-01", lastTestDate: "2024-01-31", stepDays: 7, gapDays: 1 })).toThrow(/two-day/);
  });

  it("stops selection work reaching the final holdout", () => {
    expect(() => assertNoHoldout({ trainThrough: "2025-06-01T00:00:00Z", testFrom: "2025-06-10", testUntil: "2025-08-01" })).toThrow(/holdout/);
    expect(() => assertNoHoldout({ trainThrough: "2024-06-01T00:00:00Z", testFrom: "2024-06-10", testUntil: FINAL_HOLDOUT_FROM })).not.toThrow();
  });
});
