import { describe, expect, it } from "vitest";

import { matchTeam, normalizeTeamName } from "../../src/resolve/teams.js";

const team = (teamId: string, ...names: string[]) => ({ teamId, names: new Set(names.map(normalizeTeamName)) });

describe("normalizeTeamName", () => {
  it("strips accents and legal forms, and nothing that identifies a club", () => {
    expect(normalizeTeamName("Grêmio FBPA")).toBe("gremio");
    expect(normalizeTeamName("Manchester United FC")).toBe("manchester united");
    expect(normalizeTeamName("Manchester City FC")).toBe("manchester city");
    expect(normalizeTeamName("Bayer 04 Leverkusen")).toBe("bayer leverkusen");
    expect(normalizeTeamName("Arsenal FC (ENG)")).toBe("arsenal");
    expect(normalizeTeamName("Arsenal F.C.")).toBe("arsenal");
    expect(normalizeTeamName("Real Madrid Club de Fútbol")).toBe("real madrid");
    expect(normalizeTeamName("A.F.C. Bournemouth")).toBe("bournemouth");
  });
});

describe("matchTeam", () => {
  const liverpool = team("1", "Liverpool");
  const united = team("2", "Manchester United");

  it("resolves one exact match", () => {
    expect(matchTeam("Liverpool FC", [liverpool], [])).toEqual({ state: "resolved", candidates: ["1"] });
  });

  it("prefers the league's own clubs over the wider catalogue", () => {
    const elsewhere = team("9", "Liverpool");
    expect(matchTeam("Liverpool FC", [liverpool], [liverpool, elsewhere]).candidates).toEqual(["1"]);
  });

  it("refuses to choose between two clubs", () => {
    const twin = team("3", "Liverpool");
    expect(matchTeam("Liverpool", [liverpool, twin], [])).toEqual({ state: "ambiguous", candidates: ["1", "3"] });
  });

  it("does not fuzzy-match a near miss", () => {
    expect(matchTeam("Manchester City", [united], [united]).state).toBe("unresolved");
  });

  it("will not resolve a name two clubs share", () => {
    const nacional = team("7", "Nacional");
    expect(matchTeam("Club Nacional (PAR)", [nacional], [nacional]).state).toBe("ambiguous");
    expect(matchTeam("Club Nacional de Football (URU)", [nacional], [nacional]).state).toBe("ambiguous");
  });

  it("keeps two clubs apart when only the word football differs", () => {
    expect(normalizeTeamName("Club Nacional de Football")).not.toBe(normalizeTeamName("Club Nacional"));
  });

  it("leaves a name that normalizes to nothing unresolved", () => {
    expect(matchTeam("FC", [liverpool], [liverpool]).state).toBe("unresolved");
  });
});
