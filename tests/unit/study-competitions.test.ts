import { describe, expect, it } from "vitest";

import { FORWARD_COMPETITIONS } from "../../src/forward/dataset.js";
import { getSource } from "../../src/registry/sources.js";
import { COMPETITION_TO_LEAGUE, STUDY_COMPETITIONS } from "../../src/sources/openfootball/catalog.js";

describe("second divisions collected for their own study", () => {
  it("are mapped to LeagueCred's leagues and listed by the source", () => {
    for (const code of STUDY_COMPETITIONS) {
      expect(COMPETITION_TO_LEAGUE[code]).toBeTruthy();
      expect(getSource("openfootball-football-json").supportedLeagues).toContain(code);
    }
  });
  it("are none of the Model's ten leagues", () => {
    expect(STUDY_COMPETITIONS.filter((code) => (FORWARD_COMPETITIONS as readonly string[]).includes(code))).toEqual([]);
  });
});
