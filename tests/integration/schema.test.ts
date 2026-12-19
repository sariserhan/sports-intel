import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { syncRegistry } from "../../src/registry/sync.js";
import { getSource } from "../../src/registry/sources.js";
import { createIntelDatabase, seedArtifact } from "./harness.js";

let database: Awaited<ReturnType<typeof createIntelDatabase>>;
let sql: Sql;

beforeAll(async () => {
  database = await createIntelDatabase();
  sql = database.sql;
});
afterAll(() => database.drop());

const APPEND_ONLY = [
  "source_versions", "ingest_runs", "ingest_run_outcomes", "request_ledger", "source_artifacts", "artifact_observations",
  "ingest_quarantine", "fixture_snapshots", "canonical_snapshots", "provider_aliases", "players",
  "availability_events", "news_evidence", "odds_snapshots", "prediction_records",
  "usage_snapshots", "external_team_identities", "player_memberships", "news_events", "news_event_fixtures", "extractor_versions", "news_extraction_marks",
  "license_checks", "model_versions", "evaluation_runs", "holdout_access",
  "freshness_checks", "prediction_skips", "prediction_settlements", "market_gaps", "odds_quota_log", "backup_checks",
  "paper_studies", "odds_event_links", "paper_decisions", "paper_settlements", "result_resolutions", "transfer_log", "paper_study_status", "forecast_studies", "forecast_study_freezes",
  "dashboard_snapshots", "daily_slips", "site_sections", "placed_bets", "bettor_settings", "odds_event_runs",
];

async function insertSnapshot(overrides: Record<string, unknown> = {}) {
  const seeded = await seedArtifact(sql);
  const row = {
    source_id: "openfootball-football-json", rights_source_id: "openfootball-football-json",
    artifact_id: seeded.artifactId, observation_id: seeded.observationId, parser_version: "t",
    natural_key: `k-${seeded.runId}`, content_hash: "h", competition_code: "en.1", season_label: "2025-26",
    home_raw: "A", away_raw: "B", status: "finished", ft_home: 1, ft_away: 0, raw: sql.json({}),
    known_at: new Date("2026-01-01T00:00:00Z"), ...overrides,
  };
  const [inserted] = await sql<{ id: string }[]>`insert into fixture_snapshots ${sql(row as never)} returning id`;
  return inserted!.id;
}

describe("append-only tables", () => {
  it("covers every table except the migration log", async () => {
    const tables = await sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'`;
    expect(tables.map((row) => row.tablename).sort()).toEqual([...APPEND_ONLY].sort());
  });

  it.each(APPEND_ONLY)("%s has row guards and rejects truncate", async (table) => {
    const triggers = await sql`select tgname from pg_trigger where tgrelid = ${table}::regclass and tgname in ('append_only_row', 'append_only_truncate')`;
    expect(triggers).toHaveLength(2);
    await expect(sql.unsafe(`truncate ${table} cascade`)).rejects.toThrow(/append-only/);
  });

  it("really rejects a row edit and a delete", async () => {
    const id = await insertSnapshot();
    await expect(sql`update fixture_snapshots set ft_home = 9 where id = ${id}`).rejects.toThrow(/append-only: UPDATE rejected/);
    await expect(sql`delete from fixture_snapshots where id = ${id}`).rejects.toThrow(/append-only: DELETE rejected/);
  });
});

describe("source guards in the database", () => {
  it("refuses an artifact from a blocked source", async () => {
    await expect(seedArtifact(sql, "football-data-uk")).rejects.toThrow(/not enabled for collection/);
  });

  it("refuses evidence from an unregistered source", async () => {
    await expect(seedArtifact(sql, "invented-source")).rejects.toThrow(/unregistered/);
  });

  it("refuses a rights owner nobody registered", async () => {
    await expect(insertSnapshot({ rights_source_id: "invented" })).rejects.toThrow(/not registered/);
  });

  it("refuses any recorded spend", async () => {
    const { runId } = await seedArtifact(sql);
    await expect(sql`insert into request_ledger (run_id, source_id, url, host, attempt, outcome, cost_usd)
      values (${runId}, 'openfootball-football-json', 'u', 'h', 1, 'ok', 0.01)`).rejects.toThrow(/check/);
  });

  it("refuses to enable a paid source", async () => {
    await expect(syncRegistry(sql, [{ ...getSource("the-odds-api"), collection: "enabled", requiresApiKey: false }])).rejects.toThrow(/collection_is_free/);
  });

  it("refuses to enable a keyed third-party source", async () => {
    await expect(syncRegistry(sql, [{ ...getSource("football-data-org"), collection: "enabled" }])).rejects.toThrow(/open_collection_is_keyless/);
  });

  it("cannot record commercial permission without clearance", async () => {
    await expect(syncRegistry(sql, [{ ...getSource("openfootball-football-json"), commercialUse: "permitted" }])).rejects.toThrow(/commercial_requires_clearance/);
  });

  it("cannot record ML permission on unverified terms", async () => {
    await expect(syncRegistry(sql, [{ ...getSource("football-data-uk"), mlUse: "permitted" }])).rejects.toThrow(/ml_requires_verified_terms/);
  });

  it("never lets an owner's acceptance permit commercial use or redistribution", async () => {
    const espn = getSource("espn-web");
    await expect(syncRegistry(sql, [{ ...espn, commercialUse: "permitted", thirdPartyRights: "cleared" }])).rejects.toThrow(/commercial_requires_clearance/);
    await expect(syncRegistry(sql, [{ ...espn, redistributionUse: "permitted", thirdPartyRights: "cleared" }])).rejects.toThrow(/check constraint/);
  });

  it("versions a definition change and keeps the old one", async () => {
    const source = getSource("wikidata");
    const { added } = await syncRegistry(sql, [{ ...source, notes: "changed" }]);
    expect(added).toBe(1);
    const versions = await sql`select version from source_versions where source_id = 'wikidata' order by version`;
    expect(versions).toHaveLength(2);
    expect((await syncRegistry(sql, [{ ...source, notes: "changed" }])).added).toBe(0);
  });
});

describe("rights-aware reads", () => {
  it("only returns rows the rights owner permits for the purpose", async () => {
    const at = new Date("2026-02-01T00:00:00Z");
    const open = await insertSnapshot({ natural_key: "open" });
    const blocked = await insertSnapshot({ natural_key: "blocked", rights_source_id: "football-data-uk" });
    const flagged = await insertSnapshot({ natural_key: "flagged", quality_flags: sql.array(["date_outside_season"], 25) });

    const ml = (await sql<{ id: string }[]>`select id from usable_results(${at}, 'ml_training')`).map((row) => row.id);
    expect(ml).toContain(open);
    expect(ml).not.toContain(blocked);
    expect(ml).not.toContain(flagged);
    expect(await sql`select id from usable_results(${at}, 'commercial')`).toHaveLength(0);
  });

  it("answers what was known at a point in time", async () => {
    const [first, second] = [new Date("2026-03-01T00:00:00Z"), new Date("2026-03-10T00:00:00Z")];
    await insertSnapshot({ natural_key: "changing", content_hash: "one", ft_home: 1, known_at: first });
    await insertSnapshot({ natural_key: "changing", content_hash: "two", ft_home: 2, known_at: second });
    const at = async (when: string) => (await sql<{ ft_home: number }[]>`
      select ft_home from fixtures_as_of(${new Date(when)}) where natural_key = 'changing'`).map((row) => row.ft_home);
    expect(await at("2026-02-28T00:00:00Z")).toEqual([]);
    expect(await at("2026-03-05T00:00:00Z")).toEqual([1]);
    expect(await at("2026-03-20T00:00:00Z")).toEqual([2]);
  });
});

describe("odds snapshots", () => {
  const quote = (seeded: { artifactId: string }, overrides: Record<string, unknown> = {}) => ({
    source_id: "openfootball-football-json", rights_source_id: "the-odds-api", artifact_id: seeded.artifactId, fixture_natural_key: "k", bookmaker: "b",
    market: "1x2", selection: "home", decimal_odds: 2.1, quoted_at: new Date("2026-01-01T00:00:00Z"), known_at: new Date("2026-01-01T00:00:01Z"), content_hash: `q${Math.random()}`, ...overrides,
  });

  it("refuses a paid or unpermitted source outright", async () => {
    await expect(seedArtifact(sql, "the-odds-api")).rejects.toThrow(/not enabled for collection/);
    await expect(seedArtifact(sql, "football-data-uk")).rejects.toThrow(/not enabled for collection/);
  });

  it("rejects a quote stamped after it was observed", async () => {
    const seeded = await seedArtifact(sql);
    await expect(sql`insert into odds_snapshots ${sql(quote(seeded, { quoted_at: new Date("2099-01-01T00:00:00Z") }) as never)}`).rejects.toThrow(/quote_precedes_observation/);
  });

  it("rejects an impossible price", async () => {
    const seeded = await seedArtifact(sql);
    await expect(sql`insert into odds_snapshots ${sql(quote(seeded, { decimal_odds: 1 }) as never)}`).rejects.toThrow(/check/);
  });

  it("returns only quotes the rights owner permits, and only those seen by the date", async () => {
    const seeded = await seedArtifact(sql);
    await sql`insert into odds_snapshots ${sql(quote(seeded) as never)}`;
    expect(await sql`select 1 from usable_odds('infinity', 'commercial')`).toHaveLength(0);
    expect(await sql`select 1 from usable_odds('infinity', 'research')`).toHaveLength(1);
    expect(await sql`select 1 from usable_odds('2020-01-01', 'research')`).toHaveLength(0);
  });

  it("has no opening or closing column to fill in early", async () => {
    const columns = await sql<{ column_name: string }[]>`select column_name from information_schema.columns where table_name = 'odds_snapshots'`;
    expect(columns.map((row) => row.column_name).filter((name) => /open|clos/.test(name))).toEqual([]);
  });
});

describe("prediction records", () => {
  const record = (overrides: Record<string, unknown>) => ({
    fixture_source_id: "openfootball-football-json", fixture_natural_key: "k", model_id: "m", model_version: "1", code_ref: "c",
    evaluation_kind: "backtest", market: "1x2", probabilities: sql.json({ home: 0.5, draw: 0.3, away: 0.2 }),
    feature_cutoff_at: new Date("2026-01-01T00:00:00Z"), input_snapshot_ids: sql.array([], 2950),
    predicted_at: new Date("2026-01-02T00:00:00Z"), ...overrides,
  });

  it("accepts a clean prediction", async () => {
    await expect(sql`insert into prediction_records ${sql(record({}) as never)}`).resolves.toBeDefined();
  });

  it("rejects probabilities that do not sum to one", async () => {
    await expect(sql`insert into prediction_records ${sql(record({ probabilities: sql.json({ home: 0.9, away: 0.9 }) }) as never)}`).rejects.toThrow(/sum to 1/);
  });

  it("rejects a cutoff after the prediction", async () => {
    await expect(sql`insert into prediction_records ${sql(record({ feature_cutoff_at: new Date("2026-02-01T00:00:00Z") }) as never)}`).rejects.toThrow(/cutoff_precedes_prediction/);
  });

  it("rejects an input known after the cutoff", async () => {
    const future = await insertSnapshot({ natural_key: "future", known_at: new Date("2026-06-01T00:00:00Z") });
    await expect(sql`insert into prediction_records ${sql(record({ input_snapshot_ids: sql.array([future], 2950) }) as never)}`).rejects.toThrow(/known after its feature cutoff/);
  });

  it("has no column that could assert accuracy or profit", async () => {
    const columns = await sql<{ column_name: string }[]>`select column_name from information_schema.columns where table_name = 'prediction_records'`;
    expect(columns.map((row) => row.column_name).filter((name) => /accura|profit|roi|yield/.test(name))).toEqual([]);
  });
});
