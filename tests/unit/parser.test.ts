import { describe, expect, it } from "vitest";

import { fixtureHash } from "../../src/ingest/pipeline.js";
import { parseOpenfootball, parsePath, seasonWindow } from "../../src/sources/openfootball/parser.js";

const PUBLISHED = new Date("2026-09-22T09:33:49Z");
const encode = (matches: unknown[]) => new TextEncoder().encode(JSON.stringify({ name: "Test", matches }));
const parse = (matches: unknown[], path = "2025-26/en.1.json") => parseOpenfootball(encode(matches), path, PUBLISHED);
const base = { round: "Matchday 1", date: "2025-08-15", time: "20:00", team1: "Liverpool FC", team2: "AFC Bournemouth" };

describe("parseOpenfootball", () => {
  it("reads a full score with half-time", () => {
    const [row] = parse([{ ...base, score: { ft: [4, 2], ht: [1, 0] } }]).fixtures;
    expect(row).toMatchObject({ status: "finished", ftHome: 4, ftAway: 2, htHome: 1, htAway: 0, qualityFlags: [] });
  });

  it("never invents a UTC kickoff from a local time", () => {
    const [row] = parse([{ ...base, score: { ft: [1, 0], ht: [0, 0] } }]).fixtures;
    expect(row).toMatchObject({ kickoffLocalDate: "2025-08-15", kickoffLocalTime: "20:00", kickoffUtc: null });
  });

  it("treats a bare list as full time and flags it, with no half-time", () => {
    const [row] = parse([{ ...base, score: [0, 0] }]).fixtures;
    expect(row).toMatchObject({ status: "finished", ftHome: 0, ftAway: 0, htHome: null });
    expect(row?.qualityFlags).toEqual(expect.arrayContaining(["score_list_form", "no_halftime"]));
  });

  it("does not turn an empty score into a result", () => {
    const [row] = parse([{ ...base, score: {}, status: "cancelled" }]).fixtures;
    expect(row).toMatchObject({ status: "cancelled", ftHome: null, ftAway: null });
  });

  it("normalizes the misspelt cancelled status and records that it did", () => {
    const [row] = parse([{ ...base, status: "canceled" }]).fixtures;
    expect(row).toMatchObject({ status: "cancelled", sourceStatus: "canceled" });
    expect(row?.qualityFlags).toContain("status_spelling_normalized");
  });

  it("keeps an awarded score apart from a played result", () => {
    const [row] = parse([{ ...base, score: { ft: [3, 0] }, status: "awarded" }]).fixtures;
    expect(row?.status).toBe("awarded");
  });

  it("marks a past match with no score as missing, not scheduled", () => {
    expect(parse([base]).fixtures[0]?.status).toBe("result_missing");
    expect(parse([{ ...base, date: "2026-12-01" }], "2026-27/en.1.json").fixtures[0]?.status).toBe("scheduled");
  });

  it("flags a date in the wrong year", () => {
    const [row] = parse([{ ...base, date: "2025-01-01", score: [1, 1] }]).fixtures;
    expect(row?.qualityFlags).toContain("date_outside_season");
  });

  it("accepts the 2020 Brasileirão finishing in February 2021", () => {
    const [row] = parse([{ ...base, date: "2021-02-25", score: { ft: [2, 1], ht: [1, 0] } }], "2020/br.1.json").fixtures;
    expect(row?.qualityFlags).not.toContain("date_outside_season");
  });

  it("pads a short kickoff time", () => {
    expect(parse([{ ...base, time: "9:30" }]).fixtures[0]?.kickoffLocalTime).toBe("09:30");
  });

  it("keeps a playoff row that has a stage and no round", () => {
    const { round: _round, ...playoff } = base;
    const [row] = parse([{ ...playoff, stage: "Playoffs", score: { ft: [2, 1] } }]).fixtures;
    expect(row).toMatchObject({ stage: "Playoffs", round: null });
  });

  it("collapses an exact duplicate row and flags it", () => {
    const result = parse([base, base]);
    expect(result.fixtures).toHaveLength(1);
    expect(result.fixtures[0]?.qualityFlags).toContain("exact_duplicate_row");
    expect(result.quarantined).toHaveLength(0);
  });

  it("quarantines a conflicting duplicate rather than choosing a winner", () => {
    const result = parse([{ ...base, score: { ft: [1, 0] } }, { ...base, score: { ft: [2, 0] } }]);
    expect(result.fixtures[0]?.qualityFlags).toContain("conflicting_duplicate");
    expect(result.quarantined).toHaveLength(1);
  });

  it.each([
    ["an unknown score key", { ...base, score: { ft: [1, 0], aet: [2, 0] } }],
    ["an unknown row key", { ...base, referee: "A" }],
    ["a negative score", { ...base, score: { ft: [-1, 0] } }],
    ["an impossible date", { ...base, date: "2025-02-31" }],
    ["a team playing itself", { ...base, team2: base.team1 }],
  ])("quarantines %s", (_name, row) => {
    const result = parse([row]);
    expect(result.fixtures).toHaveLength(0);
    expect(result.quarantined).toHaveLength(1);
  });

  it("gives identical hashes for identical bytes", () => {
    const first = parse([{ ...base, score: [1, 1] }]).fixtures.map(fixtureHash);
    const second = parse([{ ...base, score: [1, 1] }]).fixtures.map(fixtureHash);
    expect(first).toEqual(second);
  });
});

describe("paths and seasons", () => {
  it("reads season and code, and rejects the -full variants", () => {
    expect(parsePath("2025-26/uefa.cl.json")).toEqual({ seasonLabel: "2025-26", code: "uefa.cl" });
    expect(parsePath("2026/br.1.json")).toEqual({ seasonLabel: "2026", code: "br.1" });
    expect(parsePath("package.json")).toBeNull();
    expect(parsePath("2025-26/en.1-full.json")).toBeNull();
  });

  it("allows for the Covid season running into August", () => {
    expect(seasonWindow("2019-20").to > "2020-08-23").toBe(true);
  });
});
