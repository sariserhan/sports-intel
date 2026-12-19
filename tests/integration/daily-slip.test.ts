import { expect, it } from "vitest";
import { gunzipSync } from "node:zlib";
import { createIntelDatabase } from "./harness.js";
import { fixture } from "../unit/v4-site-fixture.js";
import { candidates, choose } from "../../src/dashboard/daily-slip.js";
import { publishSite } from "../../src/dashboard/site.js";

function setup() {
  const { data, input } = fixture();
  data.loadedAt = new Date("2027-01-12T12:00:00Z");
  input.weekly.built = data.loadedAt.toISOString();
  input.analyst.built = input.weekly.built;
  const first = data.predictions[0]!;
  first.lightgbm = { home: 0.65, draw: 0.21, away: 0.14 };
  first.dixonColes = { home: 0.63, draw: 0.22, away: 0.15 };
  const teams = { home: "South City", away: "West United" };
  data.predictions.push({ ...first, key: "fixture-2", code: "es.1", ...teams });
  const games = input.weekly.board!.games;
  games[0]!.legs[0]!.p = 1.75;
  games.push({ ...structuredClone(games[0]!), ...teams, id: "88", competition: "esp.1" });
  return { data, input: { ...input, v4: null } };
}

it("requires production agreement, an eligible quote, separate leagues and no injury veto", () => {
  const { data, input } = setup();
  const list = candidates(data, input);
  expect(list).toHaveLength(2);
  expect(choose(list, [["es.1", "en.1"]], "2027-01-12")).toEqual([]);
  expect(choose([list[0]!, { ...list[1]!, home: list[0]!.home }], [], "2027-01-12")).toEqual([]);
  input.weekly.board!.games[0]!.legs[0]!.p = 1.4;
  expect(candidates(data, input)).toHaveLength(1);
  input.weekly.board!.games[0]!.legs[0]!.p = 1.75;
  input.analyst.games["77"]!.early.p = [0.3, 0.2, 0.5];
  expect(candidates(data, input)).toHaveLength(1);
  input.analyst.games["77"]!.early.p = [0.61, 0.23, 0.16];
  input.weekly.board!.games[0]!.hold.home = ["Injury"];
  expect(candidates(data, input)).toHaveLength(1);
  input.weekly.board!.games[1]!.legs[0]!.e = 1;
  expect(candidates(data, input)).toHaveLength(0);
});

it("freezes one decision, withdraws changed picks, publishes skips and counts losses", async () => {
  const db = await createIntelDatabase();
  try {
    const { data, input } = setup();
    async function report() {
      await publishSite(db.sql, data, input);
      const rows =
        await db.sql`select kind,body_gz from site_sections where built_at=(select max(built_at) from site_sections) and kind in ('meta','data:daily-slip')`;
      const parts = Object.fromEntries(rows.map((r) => [r.kind, JSON.parse(gunzipSync(r.body_gz).toString())]));
      expect(parts.meta.dailySlip.kind).toBe("data:daily-slip");
      return parts["data:daily-slip"];
    }
    const first = await report();
    expect(first.active).toBe(true);
    expect(first.history[0].odds).toBeCloseTo(1.75 ** 2);
    expect(first.history[0].chance).toBeCloseTo(0.63 * 0.64);
    expect(first.history[0].legs.map((l: { key: string }) => l.key)).toContain("77|winner|home|null");
    input.weekly.board!.games[0]!.legs[0]!.p = 1.1;
    const changed = await report();
    expect(changed.active).toBe(false);
    expect(changed.history).toEqual(first.history);
    data.loadedAt = new Date("2027-01-13T12:00Z");
    data.predictions[0]!.outcome = "draw";
    const next = await report();
    expect(next.history.map((s: { result: string }) => s.result)).toEqual(["skipped", "lost"]);
    expect(next).toMatchObject({ settled: 1, wins: 0, roi: -1 });
    expect(await db.sql`select * from daily_slips`).toHaveLength(2);
  } finally {
    await db.drop();
  }
});
