import type { Sql } from "postgres";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkLicenses } from "../../src/compliance/licenses.js";
import { settleForward } from "../../src/forward/settle.js";
import { buildForwardData } from "../../src/forward/dataset.js";
import { verifyBackup } from "../../src/reports/backup.js";
import { getSource } from "../../src/registry/sources.js";
import { syncRegistry } from "../../src/registry/sync.js";
import { runIngest } from "../../src/ingest/pipeline.js";
import { pruneStorage } from "../../src/db/prune.js";
import { MONTHLY_CREDIT_CEILING, OddsApiAdapter, creditBudget, recordCredits, creditsUsedThisMonth } from "../../src/sources/odds/theoddsapi.js";
import { createIntelDatabase, databaseUrl, seedArtifact } from "./harness.js";

let database: Awaited<ReturnType<typeof createIntelDatabase>>;
let sql: Sql;

beforeEach(async () => {
  database = await createIntelDatabase();
  sql = database.sql;
});
afterEach(() => database.drop());

async function version() {
  const [row] = await sql<{ id: string }[]>`insert into model_versions (model_id, model_version, code_ref, config, config_hash) values ('lightgbm', 'm3-1', 'abc', '{}', 'h') returning id`;
  return row!.id;
}

async function fixture(key: string, date: string) {
  const seeded = await seedArtifact(sql, "openfootball-country");
  await sql`insert into fixture_snapshots ${sql({
    source_id: "openfootball-country", rights_source_id: "openfootball-country", artifact_id: seeded.artifactId, observation_id: seeded.observationId, parser_version: "t",
    natural_key: key, content_hash: key, competition_code: "en.1", season_label: "2026-27", home_raw: "Arsenal FC", away_raw: "Chelsea FC", status: "scheduled", raw: sql.json({}),
    kickoff_local_date: date, known_at: new Date("2026-10-01T00:00:00Z"),
  } as never)}`;
}

async function secondResult(home: number, away: number) {
  const seeded = await seedArtifact(sql, "openligadb");
  await sql`insert into fixture_snapshots ${sql({
    source_id: "openligadb", rights_source_id: "openligadb", artifact_id: seeded.artifactId, observation_id: seeded.observationId, parser_version: "t",
    natural_key: "second", content_hash: "second", competition_code: "pl", season_label: "2026-27", home_raw: "Arsenal FC", away_raw: "Chelsea FC", status: "finished", ft_home: home, ft_away: away,
    raw: sql.json({}), known_at: new Date("2026-11-03T00:00:00Z"),
  } as never)}`;
}

async function wikiResult(home: number, away: number, second: number[] | null = [home, away]) {
  if (second) await secondResult(second[0]!, second[1]!);
  const seeded = await seedArtifact(sql, "wikipedia-results");
  await sql`insert into fixture_snapshots ${sql({
    source_id: "wikipedia-results", rights_source_id: "wikipedia-results", artifact_id: seeded.artifactId, observation_id: seeded.observationId, parser_version: "t",
    natural_key: "wiki", content_hash: "wiki", competition_code: "en.1", season_label: "2026-27", home_raw: "Arsenal F.C.", away_raw: "Chelsea F.C.", status: "finished", ft_home: home, ft_away: away,
    raw: sql.json({}), known_at: new Date("2026-11-03T00:00:00Z"),
  } as never)}`;
}

async function forward(ref: string, key: string, date: string, predictedAt = new Date("2026-10-30T00:00:00Z")) {
  const [row] = await sql<{ id: string; predicted_at: Date; probabilities: unknown }[]>`insert into prediction_records ${sql({
    fixture_source_id: "openfootball-country", fixture_natural_key: key, model_id: "lightgbm", model_version: "m3-1", code_ref: "abc", evaluation_kind: "forward_shadow", market: "1x2",
    probabilities: sql.json({ home: 0.5, draw: 0.3, away: 0.2 }), feature_cutoff_at: new Date("2026-10-29T00:00:00Z"), input_snapshot_ids: sql.array([], 2950),
    predicted_at: predictedAt, model_version_ref: ref, target_date: date,
  } as never)} returning id, predicted_at, probabilities`;
  return row!;
}

describe("forward predictions", () => {
  it("cannot be made on match day", async () => {
    const ref = await version();
    await fixture("k", "2026-11-01");
    await expect(forward(ref, "k", "2026-11-01", new Date("2026-11-01T09:00:00Z"))).rejects.toThrow(/before match day/);
  });

  it("are settled by a new row, and the prediction is unchanged", async () => {
    const ref = await version();
    await fixture("k", "2026-11-01");
    const before = await forward(ref, "k", "2026-11-01");
    await wikiResult(2, 1);
    expect(await settleForward(sql, new Date("2026-11-04T00:00:00Z"))).toMatchObject({ settled: 1 });
    const [after] = await sql<{ predicted_at: Date; probabilities: unknown }[]>`select predicted_at, probabilities from prediction_records where id = ${before.id}`;
    expect(after).toEqual({ predicted_at: before.predicted_at, probabilities: before.probabilities });
    const [settlement] = await sql<{ outcome: string; correct: boolean; log_loss: string }[]>`select outcome, correct, log_loss from prediction_settlements`;
    expect(settlement).toMatchObject({ outcome: "home", correct: true });
    expect(Number(settlement!.log_loss)).toBeCloseTo(Math.log(2));
  });

  it("settle once, however often the job runs", async () => {
    const ref = await version();
    await fixture("k", "2026-11-01");
    await forward(ref, "k", "2026-11-01");
    await wikiResult(0, 0);
    await settleForward(sql, new Date("2026-11-04T00:00:00Z"));
    expect(await settleForward(sql, new Date("2026-11-05T00:00:00Z"))).toMatchObject({ open: 0 });
    expect(await sql`select 1 from prediction_settlements`).toHaveLength(1);
  });

  it("wait for a result that does not exist yet", async () => {
    const ref = await version();
    await fixture("k", "2026-11-01");
    await forward(ref, "k", "2026-11-01");
    expect(await settleForward(sql, new Date("2026-11-04T00:00:00Z"))).toMatchObject({ settled: 0, waiting: 1 });
  });

  it("cannot have a settlement edited", async () => {
    const ref = await version();
    await fixture("k", "2026-11-01");
    await forward(ref, "k", "2026-11-01");
    await wikiResult(1, 0);
    await settleForward(sql, new Date("2026-11-04T00:00:00Z"));
    await expect(sql`update prediction_settlements set correct = false`).rejects.toThrow(/append-only/);
  });
});

async function leaguecredResult(rights: string, home: number, away: number, knownAt = new Date("2026-11-02T00:00:00Z")) {
  const seeded = await seedArtifact(sql, "leaguecred-contract");
  await sql`insert into fixture_snapshots ${sql({
    source_id: "leaguecred-contract", rights_source_id: rights, artifact_id: seeded.artifactId, observation_id: seeded.observationId, parser_version: "t",
    natural_key: `lc-${rights}`, content_hash: `lc-${rights}`, competition_code: "premier-league", season_label: "2026", home_raw: "Arsenal", away_raw: "Chelsea",
    status: "finished", ft_home: home, ft_away: away, kickoff_utc: new Date("2026-11-01T15:00:00Z"), raw: sql.json({}), known_at: knownAt,
  } as never)}`;
}

describe("LeagueCred's results in forward data", () => {
  it("fill a played match, dated by its own kickoff, under the owner's decision", async () => {
    await fixture("k", "2026-11-01");
    await leaguecredResult("espn-web", 2, 1);
    const data = await buildForwardData(sql, new Date("2026-11-04T00:00:00Z"));
    expect(data.join).toMatchObject({ leaguecredRows: 1, leaguecredAdded: 1 });
    expect(data.history.find((row) => row.origin === "leaguecred")).toMatchObject({ code: "en.1", season: "2026-27", date: "2026-11-01", ft_home: 2, ft_away: 1 });
    expect(data.upcoming).toHaveLength(0);
  });

  it("leave out a row whose upstream is still blocked", async () => {
    await fixture("k", "2026-11-01");
    await leaguecredResult("football-data-uk", 2, 1);
    expect((await buildForwardData(sql, new Date("2026-11-04T00:00:00Z"))).join).toMatchObject({ leaguecredRows: 0, leaguecredAdded: 0 });
  });

  it("never use a result recorded after the moment being forecast", async () => {
    await fixture("k", "2026-11-01");
    await leaguecredResult("espn-web", 2, 1, new Date("2026-11-05T00:00:00Z"));
    expect((await buildForwardData(sql, new Date("2026-11-04T00:00:00Z"))).join.leaguecredAdded).toBe(0);
  });
});

describe("emptying old downloaded files (migration 0024)", () => {
  const EMPTY_JSON_SHA = "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";
  async function file(source: string, fetchedDaysAgo: number, observedDaysAgo: number) {
    const [run] = await sql<{ id: string }[]>`insert into ingest_runs (source_id, job, parser_version) values (${source}, 'test', 't') returning id`;
    const [artifact] = await sql<{ id: string }[]>`
      insert into source_artifacts (source_id, logical_path, sha256, byte_size, body, first_run_id, first_fetched_at)
      values (${source}, ${`t/${run!.id}`}, ${EMPTY_JSON_SHA}, 2, '\\x7b7d', ${run!.id}, now() - make_interval(days => ${fetchedDaysAgo})) returning id`;
    await sql`insert into artifact_observations (artifact_id, run_id, ref, url, observed_at) values (${artifact!.id}, ${run!.id}, 'r', 'u', now() - make_interval(days => ${observedDaysAgo}))`;
    return artifact!.id;
  }
  const body = async (id: string) => (await sql<{ body: Uint8Array | null }[]>`select body from source_artifacts where id = ${id}`)[0]!.body;

  it("empties only unaudited files nobody fetched for 14 days, keeps their records, and refills only the same bytes", async () => {
    const old = await file("gdelt", 20, 20);
    const reused = await file("openligadb", 20, 2);
    const recent = await file("leaguecred-contract", 3, 3);
    const odds = await file("the-odds-api-free", 30, 30);
    const result = await pruneStorage(sql);
    expect(result.emptied).toBe(1);
    expect(await body(old)).toBeNull();
    for (const id of [reused, recent, odds]) expect(await body(id)).not.toBeNull();
    const [record] = await sql<{ sha256: string; byte_size: number; body_emptied_at: Date | null }[]>`select sha256, byte_size, body_emptied_at from source_artifacts where id = ${old}`;
    expect(record).toMatchObject({ sha256: EMPTY_JSON_SHA, byte_size: 2 });
    expect(record!.body_emptied_at).not.toBeNull();

    // The rule holds in the database too, whoever asks.
    for (const id of [reused, recent, odds]) {
      await expect(sql`update source_artifacts set body = null, body_encoding = null, body_emptied_at = now() where id = ${id}`).rejects.toThrow(/append-only: UPDATE rejected/);
    }
    await expect(sql`update source_artifacts set body = '\\x5b5d', body_emptied_at = null where id = ${old}`).rejects.toThrow(/append-only/);
    await expect(sql`update source_artifacts set logical_path = 'x' where id = ${reused}`).rejects.toThrow(/append-only/);
    await expect(sql`delete from source_artifacts where id = ${old}`).rejects.toThrow(/append-only/);
    await sql`update source_artifacts set body = '\\x7b7d', body_emptied_at = null where id = ${old}`;
    expect(Buffer.from((await body(old))!).toString()).toBe("{}");
  });

  it("compacts by spare room even after autovacuum has cleared the dead rows (12 Dec)", async () => {
    // Two 12 MB files of random bytes, which do not compress: an old one, then one still in use after it,
    // so emptying the first leaves room in the middle of the table, as on the live database.
    const id = await file("gdelt", 20, 20);
    const random = sql`(select decode(string_agg(md5(random()::text), ''), 'hex') from generate_series(1, 800000))`;
    const [old] = await sql<{ id: string }[]>`
      insert into source_artifacts (source_id, logical_path, sha256, byte_size, body, first_run_id, first_fetched_at)
      select 'gdelt', 'old', sha256, byte_size, ${random}, first_run_id, first_fetched_at from source_artifacts where id = ${id} returning id`;
    const [kept] = await sql<{ id: string }[]>`
      insert into source_artifacts (source_id, logical_path, sha256, byte_size, body, first_run_id, first_fetched_at)
      select 'gdelt', 'kept', sha256, byte_size, ${random}, first_run_id, first_fetched_at from source_artifacts where id = ${id} returning id`;
    await sql`insert into artifact_observations (artifact_id, run_id, ref, url, observed_at) select ${kept!.id}, first_run_id, 'r', 'u', now() - interval '2 days' from source_artifacts where id = ${kept!.id}`;
    await sql`update source_artifacts set body = null, body_encoding = null, body_emptied_at = now() where id = ${old!.id}`;
    // Autovacuum's part: the dead rows are cleared (n_dead_tup reads 0 once the statistics catch up), the room is still counted.
    await sql.unsafe("vacuum source_artifacts");
    const [stats] = await sql<{ size: string }[]>`select pg_table_size('source_artifacts') as size`;
    expect(Number(stats!.size)).toBeGreaterThan(24 * 1_048_576);
    const result = await pruneStorage(sql);
    expect(result.compacted).toContain("source_artifacts");
    expect(await body(kept!.id)).not.toBeNull();
    const [after] = await sql<{ size: string }[]>`select pg_table_size('source_artifacts') as size`;
    expect(Number(stats!.size) - Number(after!.size)).toBeGreaterThan(10 * 1_048_576);
  });
});

describe("the odds credit ceiling", () => {
  it("shares the daily allowance across reruns and resets at UTC month boundaries", async () => {
    await sql`insert into odds_quota_log (source_id, used, recorded_at) values
      ('the-odds-api-free', 500, '2026-11-30T23:59Z'),
      ('the-odds-api-free', 450, '2026-12-29T23:59Z'),
      ('the-odds-api-free', 460, '2026-12-30T00:00Z')`;
    expect(await creditBudget(sql, new Date("2026-12-30T08:00Z"))).toEqual({ used: 460, left: 15 });
    expect(await creditBudget(sql, new Date("2026-12-31T00:00Z"))).toEqual({ used: 460, left: 40 });
    expect(await creditBudget(sql, new Date("2027-01-01T00:00Z"))).toEqual({ used: 0, left: 16 });
  });

  it("does not spend two credits when only one remains, even with missing headers", async () => {
    await recordCredits(sql, {}, 497, 2);
    expect(await creditsUsedThisMonth(sql, new Date())).toBe(499);
    let requests = 0;
    const fake = (async () => { requests++; return new Response("[]"); }) as typeof fetch;
    await runIngest(sql, new OddsApiAdapter("KEY"), { fetch: fake, sleep: async () => {} });
    expect(requests).toBe(0);
  });

  it.each(["OUT_OF_USAGE_CREDITS", "INVALID_KEY"])("handles %s without concealing authentication failures", async (code) => {
    let calls = 0;
    const fake = (async () => { calls++; return Response.json({ error_code: code }, { status: 401 }); }) as typeof fetch;
    const result = await runIngest(sql, new OddsApiAdapter("KEY"), { fetch: fake, sleep: async () => {} });
    expect(calls).toBe(1);
    expect(result.status).toBe(code === "INVALID_KEY" ? "failed" : "succeeded");
    expect(await creditsUsedThisMonth(sql, new Date())).toBe(code === "INVALID_KEY" ? 0 : 500);
  });

  it("does not let soccer spend the four US credits", async () => {
    await sql`insert into odds_quota_log (source_id, used, recorded_at) values ('the-odds-api-free', 496, '2026-12-30T22:00Z')`;
    let requests = 0;
    const fake = (async () => { requests++; return new Response("[]"); }) as unknown as typeof fetch;
    await runIngest(sql, new OddsApiAdapter("KEY", () => new Date("2026-12-31T05:00Z")), { fetch: fake });
    expect(requests).toBe(0);
  });

  it("stops the run at the ceiling, before any request", async () => {
    await sql`insert into odds_quota_log (source_id, used, remaining, last_call) values ('the-odds-api-free', ${MONTHLY_CREDIT_CEILING}, 0, 2)`;
    let requests = 0;
    const fake = (async () => { requests += 1; return new Response("[]"); }) as unknown as typeof fetch;
    const result = await runIngest(sql, new OddsApiAdapter("KEY"), { fetch: fake, sleep: async () => {} });
    expect(result.status).toBe("succeeded");
    expect(requests).toBe(0);
  });

  it("uses the provider's own count, stores prices, and keeps the key out of the ledger", async () => {
    const body = JSON.stringify([{ id: "e", commence_time: "2026-11-07T15:00:00Z", home_team: "A", away_team: "B", bookmakers: [{ key: "betmgm", last_update: "2026-11-06T10:00:00Z", markets: [{ key: "h2h", outcomes: [{ name: "A", price: 2 }, { name: "B", price: 3 }, { name: "Draw", price: 3.2 }] }] }] }]);
    let used = 0;
    const fake = (async () => { used += 2; return new Response(body, { headers: { "x-requests-used": String(used), "x-requests-remaining": String(500 - used), "x-requests-last": "2" } }); }) as unknown as typeof fetch;
    const result = await runIngest(sql, new OddsApiAdapter("TOPSECRET"), { fetch: fake, sleep: async () => {} });
    expect(result.status).toBe("succeeded");
    expect(await creditsUsedThisMonth(sql, new Date())).toBe(10);
    // Five competitions answer with the same game: its three prices are stored once, and each answer is listed as a run.
    expect(result.counts.oddsAdded).toBe(3);
    expect(await sql`select 1 from odds_event_runs`).toHaveLength(5);
    expect(JSON.stringify(await sql`select url from request_ledger`)).not.toContain("TOPSECRET");
    expect(JSON.stringify(await sql`select url, ref from artifact_observations`)).not.toContain("TOPSECRET");
  });

  it("stores a price only when it changes, and lists which books quoted each game at each run (migration 0023)", async () => {
    const answer = (books: Array<[string, number, number, number]>) => JSON.stringify([{ id: "e", commence_time: "2026-11-07T15:00:00Z", home_team: "A", away_team: "B",
      bookmakers: books.map(([key, home, away, draw]) => ({ key, last_update: "2026-11-06T10:00:00Z", markets: [{ key: "h2h", outcomes: [{ name: "A", price: home }, { name: "B", price: away }, { name: "Draw", price: draw }] }] })) }]);
    let body = answer([["betmgm", 2, 3, 3.2], ["draftkings", 2.1, 3, 3.1]]);
    let used = 0;
    const fake = (async () => { used += 2; return new Response(body, { headers: { "x-requests-used": String(used), "x-requests-remaining": String(500 - used), "x-requests-last": "2" } }); }) as unknown as typeof fetch;
    expect((await runIngest(sql, new OddsApiAdapter("KEY"), { fetch: fake, sleep: async () => {} })).counts.oddsAdded).toBe(6);
    // Next run: BetMGM moves the home price only, DraftKings stops quoting.
    body = answer([["betmgm", 2.05, 3, 3.2]]);
    expect((await runIngest(sql, new OddsApiAdapter("KEY"), { fetch: fake, sleep: async () => {} })).counts.oddsAdded).toBe(1);
    const runs = await sql<{ bookmakers: string[] }[]>`select bookmakers from odds_event_runs order by observed_at, id`;
    expect(runs.at(0)!.bookmakers).toEqual(["betmgm", "draftkings"]);
    expect(runs.at(-1)!.bookmakers).toEqual(["betmgm"]);
  });

  it("cannot enable a keyed source that is not on a free plan", async () => {
    await expect(syncRegistry(sql, [{ ...getSource("the-odds-api-free"), costUsdPerRequest: 0.01 }])).rejects.toThrow(/collection_is_free/);
  });
});

describe("the licence watch on a real database", () => {
  const pages = (text: string) => (async () => new Response(text)) as unknown as typeof fetch;

  it("records a missing sentence and reports it, instead of crashing", async () => {
    const result = await checkLicenses(sql, pages("Our terms have changed."));
    expect(result.status).toBe("failed");
    const rows = await sql<{ passed: boolean; missing: string[] }[]>`select passed, missing from license_checks where source_id = 'gdelt'`;
    expect(rows[0]?.passed).toBe(false);
    expect(rows[0]?.missing.length).toBeGreaterThan(0);
  });

  it("records an outage without calling it a change", async () => {
    const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect((await checkLicenses(sql, down)).status).toBe("succeeded");
    expect(await sql`select 1 from license_checks where error is not null`).not.toHaveLength(0);
  });
});

describe("backup verification", () => {
  it("passes for a matching copy, and catches a lost row", async () => {
    await seedArtifact(sql);
    const copy = await createIntelDatabase();
    try {
      await seedArtifact(copy.sql);
      await copy.sql`select 1`;
      const outcome = await verifyBackup(sql, databaseUrl(copy.name), "test");
      expect(outcome.matched).toBe(false);
      await seedArtifact(copy.sql);
      await seedArtifact(sql);
      expect((await verifyBackup(sql, databaseUrl(copy.name), "test")).differences).toEqual([]);
      // The run logs its own transfer after the dump; that must not fail the check.
      await sql`insert into transfer_log (kind, bytes) values ('dump', 1)`;
      expect((await verifyBackup(sql, databaseUrl(copy.name), "test")).differences).toEqual([]);
    } finally {
      await copy.drop();
    }
  });
});
