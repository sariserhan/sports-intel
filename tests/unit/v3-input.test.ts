import { describe, expect, it } from "vitest";
import type { Analyst, AnalystGame } from "../../src/dashboard/analyst.js";
import type { NewsItem } from "../../src/dashboard/news.js";
import { v3Input } from "../../src/dashboard/v3-input.js";

const now = new Date("2027-01-15T14:00Z");
const kickoff = new Date("2027-01-15T15:00Z");
const probabilities = { home: .5, away: .2, draw: .3 };
const market = { books: 3, observedAt: now, probabilities };
const match = { key: "m", dixonColes: probabilities, score: null, over25: .55, btts: .48, code: "en.1", home: "Arsenal FC", away: "Chelsea FC", kickoff, market, outcome: null, lightgbm: probabilities, news: null };
const game = {
  id: "espn-1", league: "eng.1", home: "Arsenal", away: "Chelsea", kickoff: kickoff.toISOString(),
  early: { p: [.6, .2, .2] }, confirmed: { over25: .62, btts: .52, p: [.4, .3, .3] },
  xi: { home: { key: [{ missing: "suspended", impact: .19 }] }, away: {} },
  style: { home: { xg_for: [1.5], xg_against: [1] }, away: { xg_for: [1], xg_against: [1] } },
} as unknown as AnalystGame;
const analyst: Analyst = { built: now.toISOString(), games: { one: game }, record: {}, tested: null };

describe("V3 snapshot", () => {
  it("aligns outcomes, uses the confirmed eleven and counts only confirmed availability news", () => {
    const injury = { category: "injury", certainty: "confirmed", player: "A", seenAt: new Date(+now - 3600_000) } as NewsItem;
    const news = { linked: { home: true, away: true }, home: [injury, { ...injury, category: "recovery" as const, seenAt: now }],
      away: [injury, injury, { ...injury, player: "B", certainty: "rumored" as const }, { ...injury, player: "C", seenAt: kickoff }] };
    expect(v3Input([{ ...match, news }], analyst, now).upcoming[0]).toMatchObject({
      espn: "espn-1", dixon: [.5, .3, .2], blocked: [false, false, true],
      market: [.5, .3, .2], model: [.5, .3, .2], analyst: game.confirmed!.p, early: game.early.p,
      goals: { over25: [.55, .62], btts: [.48, .52] }, confirmed: true, news: 1, absence: -.19, chances: .5,
    });
  });

  it("refuses future or stale sources, missing consensus, ambiguous matches and kickoff", () => {
    for (const a of [null, { ...analyst, built: kickoff.toISOString() }, { ...analyst, built: "2027-01-13T12:00Z" },
      { ...analyst, games: { one: game, two: game } }, { ...analyst, games: { one: { ...game, home: "Chelsea", away: "Arsenal" } } }])
      expect(v3Input([match], a, now).upcoming).toEqual([]);
    for (const m of [null, { ...market, books: 2 }, { ...market, observedAt: kickoff }])
      expect(v3Input([{ ...match, market: m }], analyst, now).upcoming).toEqual([]);
    expect(v3Input([match], analyst, kickoff).upcoming).toEqual([]);
  });

  it("can settle prior predictions even without today's Analyst", () => {
    expect(v3Input([{ ...match, score: "1-1", outcome: "draw" }], null, kickoff).results).toEqual([{ key: "m", kickoff: kickoff.toISOString(), result: 1, goals: { over25: 0, btts: 1 } }]);
  });
});
