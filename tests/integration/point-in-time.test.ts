import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { auditSeasons, crossCheckBundesliga } from "../../src/reports/history.js";
import { createIntelDatabase, seedArtifact } from "./harness.js";

let database: Awaited<ReturnType<typeof createIntelDatabase>>;
let sql: Sql;

beforeAll(async () => {
  database = await createIntelDatabase();
  sql = database.sql;
});
afterAll(() => database.drop());

let counter = 0;
async function snapshot(overrides: Record<string, unknown> = {}) {
  counter += 1;
  const sourceId = (overrides.source_id as string) ?? "openfootball-football-json";
  const seeded = await seedArtifact(sql, sourceId);
  const row = {
    source_id: sourceId, rights_source_id: sourceId,
    artifact_id: seeded.artifactId, observation_id: seeded.observationId, parser_version: "t",
    natural_key: `key-${counter}`, content_hash: `h${counter}`, competition_code: "en.1", season_label: "2015-16",
    home_raw: "A", away_raw: "B", status: "finished", ft_home: 1, ft_away: 0, raw: sql.json({}),
    kickoff_local_date: "2015-09-10", known_at: new Date("2026-09-22T00:00:00Z"), ...overrides,
  };
  const [inserted] = await sql<{ id: string }[]>`insert into fixture_snapshots ${sql(row as never)} returning id`;
  return { id: inserted!.id, key: row.natural_key };
}

const prediction = (overrides: Record<string, unknown>) => ({
  fixture_source_id: "openfootball-football-json", fixture_natural_key: "none", model_id: "m", model_version: "1", code_ref: "c",
  evaluation_kind: "backtest", market: "1x2", probabilities: sql.json({ home: 0.5, draw: 0.3, away: 0.2 }),
  feature_cutoff_at: new Date("2015-09-20T00:00:00Z"), input_snapshot_ids: sql.array([], 2950),
  predicted_at: new Date("2026-11-07T00:00:00Z"), ...overrides,
});
const record = (overrides: Record<string, unknown>) => sql`insert into prediction_records ${sql(prediction(overrides) as never)}`;

describe("result availability", () => {
  it("is two full days after a local match date", async () => {
    const { id } = await snapshot({ kickoff_local_date: "2015-09-10" });
    const [row] = await sql<{ at: Date }[]>`select result_available_at(f) as at from fixture_snapshots f where id = ${id}`;
    expect(row!.at.toISOString()).toBe("2015-09-12T00:00:00.000Z");
  });

  it("uses the UTC date when a source states an instant", async () => {
    const { id } = await snapshot({ kickoff_local_date: null, kickoff_utc: new Date("2015-09-10T23:30:00Z") });
    const [row] = await sql<{ at: Date }[]>`select result_available_at(f) as at from fixture_snapshots f where id = ${id}`;
    expect(row!.at.toISOString()).toBe("2015-09-12T00:00:00.000Z");
  });
});

describe("training_results", () => {
  it("keeps the two modes apart for a backfilled result", async () => {
    const { key } = await snapshot({ kickoff_local_date: "2015-10-01" });
    const at = new Date("2015-10-05T00:00:00Z");
    const historical = await sql`select 1 from training_results(${at}, 'ml_training', 'historical_replay') where natural_key = ${key}`;
    const prospective = await sql`select 1 from training_results(${at}, 'ml_training', 'prospective') where natural_key = ${key}`;
    expect(historical).toHaveLength(1);
    expect(prospective).toHaveLength(0);
  });

  it("does not offer a result before it was available", async () => {
    const { key } = await snapshot({ kickoff_local_date: "2015-11-01" });
    const early = await sql`select 1 from training_results(${new Date("2015-11-02T23:59:59Z")}, 'ml_training', 'historical_replay') where natural_key = ${key}`;
    expect(early).toHaveLength(0);
  });

  it("refuses an unknown mode", async () => {
    await expect(sql`select * from training_results(now(), 'ml_training', 'whenever')`).rejects.toThrow(/unknown evaluation mode/);
  });

  it("excludes a cross-check source, so one match cannot train twice", async () => {
    const { key } = await snapshot({ source_id: "openligadb", natural_key: "bl1|1", competition_code: "bl1" });
    expect(await sql`select 1 from usable_results('infinity', 'research') where natural_key = ${key}`).toHaveLength(0);
  });

  it("returns nothing for commercial or redistribution use", async () => {
    await snapshot();
    for (const purpose of ["commercial", "redistribution"]) {
      expect(await sql`select 1 from training_results('infinity', ${purpose}, 'historical_replay')`).toHaveLength(0);
    }
  });
});

describe("the prediction gate", () => {
  it("accepts a backtest using earlier backfilled results", async () => {
    const input = await snapshot({ kickoff_local_date: "2015-09-01" });
    const target = await snapshot({ kickoff_local_date: "2015-09-25", status: "scheduled", ft_home: null, ft_away: null });
    await expect(record({ fixture_natural_key: target.key, input_snapshot_ids: sql.array([input.id], 2950) })).resolves.toBeDefined();
  });

  it("rejects a backtest using a result not yet available", async () => {
    const input = await snapshot({ kickoff_local_date: "2015-09-19" });
    await expect(record({ input_snapshot_ids: sql.array([input.id], 2950) })).rejects.toThrow(/known after its feature cutoff/);
  });

  it("rejects a backtest fed its own result", async () => {
    const target = await snapshot({ kickoff_local_date: "2015-09-25" });
    await expect(record({ fixture_natural_key: target.key, input_snapshot_ids: sql.array([target.id], 2950) })).rejects.toThrow(/own match|known after its feature cutoff/);
  });

  it("rejects a cutoff on or after match day", async () => {
    const target = await snapshot({ kickoff_local_date: "2015-09-15" });
    await expect(record({ fixture_natural_key: target.key })).rejects.toThrow(/must precede/);
  });

  it("holds a forward prediction to what was really recorded", async () => {
    const input = await snapshot({ kickoff_local_date: "2015-09-01" });
    await expect(record({ evaluation_kind: "forward_shadow", input_snapshot_ids: sql.array([input.id], 2950) })).rejects.toThrow(/known after its feature cutoff/);
  });

  it("rejects a forward prediction made on or after match day", async () => {
    const target = await snapshot({ kickoff_local_date: "2026-01-10", status: "scheduled", ft_home: null, ft_away: null });
    await expect(record({ evaluation_kind: "forward_shadow", fixture_natural_key: target.key, feature_cutoff_at: new Date("2026-01-01T00:00:00Z"), predicted_at: new Date("2026-01-10T12:00:00Z") })).rejects.toThrow(/before match day/);
  });
});

describe("the query boundary", () => {
  const asConsumer = <T>(work: (tx: Sql) => Promise<T>) => sql.begin(async (tx) => {
    await tx`set local role intel_consumer`;
    return work(tx as unknown as Sql);
  });

  it("gives the consumer role rights-filtered functions", async () => {
    await expect(asConsumer((tx) => tx`select count(*) from usable_results('infinity', 'research')`)).resolves.toBeDefined();
  });

  it.each(["fixture_snapshots", "source_artifacts", "canonical_snapshots", "news_evidence", "odds_snapshots"])("denies the consumer role direct reads of %s", async (table) => {
    await expect(asConsumer((tx) => tx.unsafe(`select * from ${table}`))).rejects.toThrow(/permission denied/);
  });
});

describe("history audits", () => {
  it("merges renamed clubs, counts a duplicate pairing once and retains playoff-only seasons", async () => {
    const base = { competition_code: "tr.1", season_label: "2018-19", away_raw: "B" };
    for (const home_raw of ["Gaziantep FK", "Gazişehir Gaziantep FK", "Gaziantep FK"]) {
      await snapshot({ ...base, home_raw });
    }
    await snapshot({ ...base, season_label: "2019-20", stage: "Final" });
    const rows = (await auditSeasons(sql)).filter(row => row.code === "tr.1");
    expect(rows).toMatchObject([
      { teams: 2, matches: 3, regularMatches: 3, duplicatePairs: 1, expected: 2, finished: 3 },
      { teams: 0, matches: 1, regularMatches: 0, duplicatePairs: 0, expected: -0, finished: 1 },
    ]);
  });

  it("counts a league season against its format and ignores playoffs", async () => {
    const rows = [["A", "B"], ["B", "A"], ["A", "C"], ["C", "A"], ["B", "C"], ["C", "B"]];
    for (const [home, away] of rows) await snapshot({ competition_code: "fr.1", season_label: "2011-12", home_raw: home, away_raw: away, round: "Matchday 1", natural_key: `fr-${home}-${away}` });
    await snapshot({ competition_code: "fr.1", season_label: "2011-12", home_raw: "A", away_raw: "B", round: "Play-off Final", natural_key: "fr-po" });
    const audit = (await auditSeasons(sql)).find((row) => row.code === "fr.1");
    expect(audit).toMatchObject({ teams: 3, matches: 7, regularMatches: 6, expected: 6, duplicatePairs: 0 });
  });

  it("reports a score disagreement, and pairs on clubs alone", async () => {
    await snapshot({ competition_code: "de.1", season_label: "2012-13", home_raw: "Bor. Mönchengladbach", away_raw: "FC Bayern München", ft_home: 2, ft_away: 1 });
    await snapshot({ source_id: "openligadb", competition_code: "bl1", season_label: "2012-13", home_raw: "Borussia Mönchengladbach", away_raw: "FC Bayern München", ft_home: 2, ft_away: 2, kickoff_local_date: null, kickoff_utc: new Date("2012-09-10T18:00:00Z") });
    const check = await crossCheckBundesliga(sql);
    expect(check.seasons[0]).toMatchObject({ compared: 1, disagree: 1 });
    expect(check.disagreements[0]).toMatchObject({ openfootball: "2-1", openligadb: "2-2" });
  });
});
