import { it, expect } from "vitest";
import { simulate } from "../../src/dashboard/outlook.js";
const groups = {
  nfl: [
    "BUF MIA NE NYJ BAL CIN CLE PIT HOU IND JAX TEN DEN KC LV LAC",
    "DAL NYG PHI WSH CHI DET GB MIN ATL CAR NO TB ARI LAR SEA SF",
  ],
  nhl: [
    "BOS BUF DET FLA MTL OTT TB TOR CAR CBJ NJ NYI NYR PHI PIT WSH",
    "CHI COL DAL MIN NSH STL UTA WPG ANA CGY EDM LA SJ SEA VAN VGK",
  ],
  nba: [Array.from({ length: 15 }, (_, i) => "E" + i).join(" "), Array.from({ length: 15 }, (_, i) => "W" + i).join(" ")],
  "eng.2": [Array.from({ length: 24 }, (_, i) => String(i)).join(" ")],
};
for (const code of Object.keys(groups) as (keyof typeof groups)[])
  it(code + " preserves field size and one champion", () => {
    const input = {
      season: { year: code === "nba" || code === "nhl" ? 2027 : 2026 },
      children: groups[code].map((list) => ({
        standings: {
          entries: list.split(" ").map((a) => ({
            team: { displayName: a, abbreviation: a },
            stats: ["wins", "losses", "points"].map((name) => ({ name, value: 5 })),
          })),
        },
      })),
    };
    const result = simulate(code, input, new Date("2026-12-01"))!;
    const total = (k: "qualify" | "title" | "division" | "playIn") => result.teams.reduce((n, t) => n + t[k], 0);
    expect(total("qualify")).toBeCloseTo(code === "nfl" ? 14 : code === "eng.2" ? 3 : 16);
    expect(total("title")).toBeCloseTo(1);
    expect(total("division")).toBeCloseTo(code === "nfl" ? 8 : code === "nhl" ? 4 : 0);
    expect(total("playIn")).toBeCloseTo(code === "nba" ? 8 : 0);
    expect(simulate(code, input, new Date("2027-12-01"))).toBeNull();
  });
import { collegeField } from "../../src/dashboard/outlook.js";
it("validates the selection date and weights opening byes", () => {
  const input = {
    rankings: [
      {
        type: "tournament",
        date: "2026-12-06",
        ranks: Array.from({ length: 12 }, (_, i) => ({
          current: i + 1,
          team: { nickname: "Team " + i },
          recordSummary: "12-1",
        })),
      },
    ],
  };
  const field = collegeField(input, new Date("2026-12-10"))!;
  expect(field.teams.reduce((n, t) => n + t.title, 0)).toBeCloseTo(1);
  expect(field.teams[0]!.title).toBeGreaterThan(field.teams[11]!.title);
  expect(collegeField(input, new Date("2027-03-10"))).toBeUndefined();
});
