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
  nba: [
    Array.from({ length: 15 }, (_, i) => "E" + i).join(" "),
    Array.from({ length: 15 }, (_, i) => "W" + i).join(" "),
  ],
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
    expect(result.teams.reduce((n,t)=> n+(t.relegation ?? 0),0)).toBeCloseTo(code === "eng.2" ? 3 : 0);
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

const added = [
  ["eng.1", 20, 1, 4],
  ["esp.1", 20, 1, 4],
  ["ita.1", 20, 1, 4],
  ["ger.1", 18, 1, 4],
  ["fra.1", 18, 1, 4],
  ["ned.1", 18, 1, 4],
  ["por.1", 18, 1, 4],
  ["tur.1", 18, 1, 4],
  ["sco.1", 12, 1, 4],
  ["uefa.champions", 36, 1, 24],
  ["uefa.europa", 36, 1, 24],
  ["usa.1", 15, 2, 16],
  ["usa.1", 6, 5, 16],
  ["mlb", 15, 2, 12],
] as const;
const clubs =
  "BAL BOS NYY TB TOR CHW CLE DET KC MIN HOU LAA ATH SEA TEX ATL MIA NYM PHI WSH CHC CIN MIL PIT STL ARI COL LAD SD SF".split(
    " ",
  );
for (const [code, size, count, spots] of added)
  it(code + " (" + count + " groups) conserves spots and a single title", () => {
    const year = code === "usa.1" ? 2027 : 2026;
    const now = new Date(year + (count === 2 ? "-04-25" : "-10-20"));
    const input = {
      season: { year },
      children: Array.from({ length: count }, (_, g) => ({
        standings: {
          entries: Array.from({ length: size }, (_, i) => ({
            team: { displayName: "Club " + (g * size + i), abbreviation: clubs[g * size + i] ?? String(i) },
            stats: ["wins", "losses", "points", "ties"].map((name, k) => ({ name, value: [3, 2, 10, code === "mlb" ? 0 : 1][k] })),
          })),
        },
      })),
    };
    const result = simulate(code, input, now)!;
    const sum = (key: "title" | "qualify" | "first" | "division") => result.teams.reduce((a, t) => a + t[key], 0);
    const direct = spots !== 4 ? 0 : size === 12 ? 1 : size === 20 || code === "tur.1" ? 3 : 2;
    expect(result.teams.reduce((n,t)=> n+(t.relegation ?? 0),0)).toBeCloseTo(direct);
    expect(result.teams.reduce((n,t)=> n+(t.dropPlayoff ?? 0),0)).toBeCloseTo(direct && direct < 3 ? 1 : 0);
    expect(sum("title")).toBeCloseTo(1);
    expect(sum("qualify")).toBeCloseTo(spots);
    if (spots === 24) expect(sum("first")).toBeCloseTo(8);
    if (code === "mlb") expect(sum("division")).toBeCloseTo(6);
    expect(result.teams.every((t) => t.win !== null && t.loss !== null)).toBe(true);
    input.children[0]!.standings.entries.pop();
    expect(simulate(code, input, now)).toBeNull();
  });
