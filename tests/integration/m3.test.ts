import { readFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Sql } from "postgres";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { HoldoutSealedError, exportDevelopment, unsealHoldout } from "../../src/export/modeling.js";
import { runIngest, verifyReplay } from "../../src/ingest/pipeline.js";
import { COUNTRY_FILES, FootballTxtAdapter } from "../../src/sources/footballtxt/adapter.js";
import { createIntelDatabase, seedArtifact } from "./harness.js";

let database: Awaited<ReturnType<typeof createIntelDatabase>>;
let sql: Sql;

beforeEach(async () => {
  database = await createIntelDatabase();
  sql = database.sql;
});
afterEach(() => database.drop());

const HASH = "a".repeat(64);
let counter = 0;

async function match(date: string, overrides: Record<string, unknown> = {}) {
  counter += 1;
  const seeded = await seedArtifact(sql);
  await sql`insert into fixture_snapshots ${sql({
    source_id: "openfootball-football-json", rights_source_id: "openfootball-football-json", artifact_id: seeded.artifactId, observation_id: seeded.observationId,
    parser_version: "t", natural_key: `k${counter}`, content_hash: `h${counter}`, competition_code: "en.1", season_label: "2024-25", home_raw: "A", away_raw: "B",
    status: "finished", ft_home: 1, ft_away: 0, raw: sql.json({}), kickoff_local_date: date, known_at: new Date("2026-09-22T00:00:00Z"), ...overrides,
  } as never)}`;
  return `k${counter}`;
}

describe("the sealed holdout", () => {
  it("keeps holdout matches out of the development export", async () => {
    await match("2025-06-01");
    await match("2025-07-01");
    const directory = await mkdtemp(join(tmpdir(), "intel-model-"));
    const result = await exportDevelopment(sql, directory);
    expect(result.rows).toBe(1);
    expect(await readFile(result.path, "utf8")).not.toContain("2025-07-01");
  });

  it("keeps restricted rows out of the development export", async () => {
    await match("2025-06-01", { rights_source_id: "football-data-uk" });
    const directory = await mkdtemp(join(tmpdir(), "intel-model-"));
    expect((await exportDevelopment(sql, directory)).rows).toBe(0);
  });

  it("opens once per frozen config, and logs before it writes", async () => {
    await match("2025-08-01");
    const directory = await mkdtemp(join(tmpdir(), "intel-model-"));
    const first = await unsealHoldout(sql, { configHash: HASH, codeRef: "abc", purpose: "final", directory });
    expect(first).toMatchObject({ rows: 1, totalOpenings: 1 });
    await expect(unsealHoldout(sql, { configHash: HASH, codeRef: "abc", purpose: "peek", directory })).rejects.toThrow(HoldoutSealedError);
    expect(await sql`select 1 from holdout_access`).toHaveLength(1);
  });

  it("refuses without a real config hash", async () => {
    await expect(unsealHoldout(sql, { configHash: "latest", codeRef: "abc", purpose: "x", directory: "." })).rejects.toThrow(/frozen config hash/);
  });

  it("makes a second look visible, because a changed config is a new row", async () => {
    await match("2025-08-01");
    const directory = await mkdtemp(join(tmpdir(), "intel-model-"));
    await unsealHoldout(sql, { configHash: HASH, codeRef: "abc", purpose: "final", directory });
    const second = await unsealHoldout(sql, { configHash: "b".repeat(64), codeRef: "def", purpose: "retry", directory });
    expect(second.totalOpenings).toBe(2);
  });
});

describe("availability is kept apart from rumour", () => {
  async function claim(category: string, certainty: string, url: string) {
    const seeded = await seedArtifact(sql, "gdelt");
    const [news] = await sql<{ id: string }[]>`insert into news_evidence (source_id, rights_source_id, artifact_id, url, content_hash, known_at)
      values ('gdelt', 'gdelt', ${seeded.artifactId}, ${url}, ${url}, '2026-11-01') returning id`;
    await sql`insert into news_events ${sql({
      source_id: "gdelt", rights_source_id: "gdelt", news_evidence_id: news!.id, extractor_version: "t", category, certainty, confidence: "low", url,
      evidence: sql.json({ rule: "r", matched: "m", official_publisher: false }), first_observed_at: new Date("2026-11-01"), known_at: new Date("2026-11-01"), content_hash: url,
    } as never)}`;
  }

  it("excludes rumoured, disputed and transfer claims", async () => {
    await sql`insert into extractor_versions (version) values ('t')`;
    await claim("injury", "reported", "https://a.example/1");
    await claim("injury", "rumored", "https://a.example/2");
    await claim("suspension", "disputed", "https://a.example/3");
    await claim("transfer_rumor", "reported", "https://a.example/4");
    const rows = await sql<{ url: string }[]>`select url from usable_availability_claims('infinity', 'research', 'historical_replay')`;
    expect(rows.map((row) => row.url)).toEqual(["https://a.example/1"]);
  });
});

describe("registered models", () => {
  async function version() {
    const [row] = await sql<{ id: string }[]>`insert into model_versions (model_id, model_version, code_ref, config, config_hash)
      values ('m', '1', 'abc', '{}', 'h') returning id`;
    return row!.id;
  }
  const prediction = (ref: string, key: string, overrides: Record<string, unknown> = {}) => ({
    fixture_source_id: "openfootball-football-json", fixture_natural_key: key, model_id: "m", model_version: "1", code_ref: "abc", evaluation_kind: "forward_shadow", market: "1x2",
    probabilities: sql.json({ home: 0.5, draw: 0.3, away: 0.2 }), feature_cutoff_at: new Date("2026-01-01T00:00:00Z"), input_snapshot_ids: sql.array([], 2950),
    predicted_at: new Date("2026-01-02T00:00:00Z"), model_version_ref: ref, ...overrides,
  });

  it("cannot predict a fixture that does not exist", async () => {
    await expect(sql`insert into prediction_records ${sql(prediction(await version(), "invented") as never)}`).rejects.toThrow(/unknown fixture/);
  });

  it("gets one live prediction per match and market, and the first stands", async () => {
    const ref = await version();
    const key = await match("2026-02-01", { status: "scheduled", ft_home: null, ft_away: null });
    await sql`insert into prediction_records ${sql(prediction(ref, key) as never)}`;
    await expect(sql`insert into prediction_records ${sql(prediction(ref, key, { probabilities: sql.json({ home: 0.9, away: 0.1 }) }) as never)}`).rejects.toThrow(/unique/);
  });

  it("cannot be edited after the fact", async () => {
    await expect(sql`update model_versions set code_ref = 'x'`.then(() => version()).then(() => sql`update model_versions set code_ref = 'x'`)).rejects.toThrow(/append-only/);
  });
});

describe("the Football.TXT feed", () => {
  const text = `= Test\n\n▪ Matchday 1\n  Sat Aug 22 2026\n    15:00  Ipswich Town FC  v Sunderland AFC  2-1 (1-1)\n    17:30  Everton FC  v Leeds United FC\n`;
  const deps = (body: string) => ({ fetch: (async () => new Response(body)) as unknown as typeof fetch, sleep: async () => {} });

  it("is idempotent, and records an upstream change as a new version", async () => {
    await runIngest(sql, new FootballTxtAdapter(["2026-27"]), deps(text));
    const first = Number((await sql<{ count: string }[]>`select count(*) from fixture_snapshots`)[0]!.count);
    const again = await runIngest(sql, new FootballTxtAdapter(["2026-27"]), deps(text));
    expect(again.counts.fixtureSnapshotsAdded).toBe(0);

    const updated = text.replace("v Leeds United FC", "v Leeds United FC  1-1 (0-0)");
    const changed = await runIngest(sql, new FootballTxtAdapter(["2026-27"]), deps(updated));
    // Every country file is served the same two matches, one of which then gets a score.
    expect(changed.counts.fixtureSnapshotsAdded).toBe(COUNTRY_FILES.length);
    expect(first).toBe(2 * COUNTRY_FILES.length);
  });

  it("replays from stored bytes", async () => {
    await runIngest(sql, new FootballTxtAdapter(["2026-27"]), deps(text));
    expect(await verifyReplay(sql, new FootballTxtAdapter(["2026-27"]))).toMatchObject({ mismatched: 0 });
  });
});
