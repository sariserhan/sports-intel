import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Sql } from "postgres";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { decidePaperBets, ProtocolChangedError, registerStudy, settlePaperBets } from "../../src/paper/run.js";
import { PROTOCOL_V1 } from "../../src/paper/protocol.js";
import { applyOperationalPause } from "../../src/paper/status.js";
import { computeLedger, probePause } from "../../src/audit/ledger.js";
import { loadBenchmark } from "../../src/benchmark/market.js";
import { MARKET_INFO_V1, StudyChangedError, registerMarketInfo } from "../../src/benchmark/protocol.js";
import { loadDashboard } from "../../src/dashboard/data.js";
import { renderDashboard } from "../../src/dashboard/page.js";
import { pageOf, prepareForecasts, publishDashboard } from "../../src/dashboard/publish.js";
import { gunzipSync } from "node:zlib";
import { activateViewer } from "../../src/dashboard/viewer.js";
import { exportPlacedBets } from "../../src/dashboard/bets.js";
import { exportBettorSettings, loadBettorSettings } from "../../src/dashboard/bettors.js";
import { recordForward } from "../../src/forward/record.js";
import { meterDatabase, meteredBytes } from "../../src/db/meter.js";
import { budgetBreaches, monthlyBudget, recordWire, renderTransfer, transferBreakdown } from "../../src/reports/budget.js";
import { paperReport, renderPaper } from "../../src/paper/report.js";
import { disputedPairs, recordResolutions } from "../../src/reports/crosscheck.js";
import { ReadOnlyNotEnforcedError, assertReadOnly, connect } from "../../src/db/client.js";
import { createIntelDatabase, databaseUrl, seedArtifact } from "./harness.js";

let database: Awaited<ReturnType<typeof createIntelDatabase>>;
let sql: Sql;

beforeEach(async () => {
  database = await createIntelDatabase();
  sql = database.sql;
});
afterEach(() => database.drop());

const NOW = new Date(Date.now() + 86_400_000);
const KICKOFF = new Date(Date.now() + 2 * 86_400_000);
const KEY = "txt|en.1|2026-27|Matchday 9|Arsenal FC|Chelsea FC";

async function world(options: { probabilities?: Record<string, number>; prices?: boolean; kickoff?: Date; oddsHome?: string } = {}) {
  const { probabilities = { home: 0.6, draw: 0.2, away: 0.2 }, prices = true, kickoff = KICKOFF, oddsHome = "Arsenal" } = options;
  await registerStudy(sql, "test");
  const seeded = await seedArtifact(sql, "openfootball-country");
  await sql`insert into fixture_snapshots ${sql({
    source_id: "openfootball-country", rights_source_id: "openfootball-country", artifact_id: seeded.artifactId, observation_id: seeded.observationId, parser_version: "t",
    natural_key: KEY, content_hash: "h", competition_code: "en.1", season_label: "2026-27", home_raw: "Arsenal FC", away_raw: "Chelsea FC", status: "scheduled", raw: sql.json({}),
    kickoff_local_date: kickoff.toISOString().slice(0, 10), known_at: new Date("2026-10-01T00:00:00Z"),
  } as never)}`;
  const [version] = await sql<{ id: string }[]>`insert into model_versions (model_id, model_version, code_ref, config, config_hash) values ('lightgbm', 'm3-1', 'abc', '{}', 'h') returning id`;
  const [prediction] = await sql<{ id: string }[]>`insert into prediction_records ${sql({
    fixture_source_id: "openfootball-country", fixture_natural_key: KEY, model_id: "lightgbm", model_version: "m3-1", code_ref: "abc", evaluation_kind: "forward_shadow", market: "1x2",
    probabilities: sql.json(probabilities), feature_cutoff_at: new Date(Date.now() - 3_600_000), input_snapshot_ids: sql.array([], 2950), model_version_ref: version!.id, target_date: kickoff.toISOString().slice(0, 10),
  } as never)} returning id`;
  if (!prices) return prediction!.id;
  const odds = await seedArtifact(sql, "the-odds-api-free");
  for (const bookmaker of ["betmgm", "pinnacle", "unibet"]) {
    for (const [selection, price] of [["home", 2], ["draw", 3.5], ["away", 4]] as const) {
      await sql`insert into odds_snapshots ${sql({
        source_id: "the-odds-api-free", rights_source_id: "the-odds-api-free", artifact_id: odds.artifactId, fixture_natural_key: "oddsapi|e", provider_event_id: "e", bookmaker, market: "1x2", selection,
        decimal_odds: price, quoted_at: new Date(Date.now() - 60_000), known_at: new Date(), content_hash: `${bookmaker}${selection}`, home_raw: oddsHome, away_raw: "Chelsea", commence_time: kickoff, competition_code: "en.1",
      } as never)}`;
    }
  }
  // Which books quoted the game at that run (migration 0023), written by the pipeline with every answer.
  await sql`insert into odds_event_runs ${sql({
    source_id: "the-odds-api-free", observation_id: odds.observationId, fixture_natural_key: "oddsapi|e", provider_event_id: "e", market: "1x2",
    bookmakers: sql.array(["betmgm", "pinnacle", "unibet"]), known_at: new Date(),
  } as never)}`;
  return prediction!.id;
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
    natural_key: "wiki", content_hash: "w", competition_code: "en.1", season_label: "2026-27", home_raw: "Arsenal F.C.", away_raw: "Chelsea F.C.", status: "finished", ft_home: home, ft_away: away, raw: sql.json({}), known_at: new Date(),
  } as never)}`;
}

describe("recording forecasts", () => {
  // Friday's result plus two nominal days lands on Sunday, the day being forecast on Saturday.
  async function saturdayForecast() {
    const seeded = await seedArtifact(sql, "openfootball-country");
    const sunday = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await sql`insert into fixture_snapshots ${sql({
      source_id: "openfootball-country", rights_source_id: "openfootball-country", artifact_id: seeded.artifactId, observation_id: seeded.observationId, parser_version: "t",
      natural_key: KEY, content_hash: "h", competition_code: "en.1", season_label: "2026-27", home_raw: "Arsenal FC", away_raw: "Chelsea FC", status: "scheduled", raw: sql.json({}),
      kickoff_local_date: sunday, known_at: new Date("2026-10-01T00:00:00Z"),
    } as never)}`;
    const directory = await mkdtemp(join(tmpdir(), "forward-"));
    const asOf = new Date().toISOString();
    await writeFile(join(directory, "forward-context.json"), JSON.stringify({ asOf, configHash: "h", freshness: [], skips: [] }));
    const nominal = `${sunday}T00:00:00Z`;
    await writeFile(join(directory, "forward-predictions.jsonl"), `${JSON.stringify({
      key: KEY, code: "en.1", model: "elo", market: "1x2", date: sunday, training_cutoff: nominal, data_cutoff: nominal, probabilities: { home: 0.5, draw: 0.3, away: 0.2 }, features: {},
    })}\n`);
    return { directory, asOf };
  }

  it("never claims a cutoff later than the export it came from", async () => {
    const { directory, asOf } = await saturdayForecast();
    expect(await recordForward(sql, directory)).toMatchObject({ added: 1 });
    const [row] = await sql<{ feature_cutoff_at: Date; training_cutoff_at: Date; predicted_at: Date }[]>`select feature_cutoff_at, training_cutoff_at, predicted_at from prediction_records`;
    expect(row!.feature_cutoff_at.toISOString()).toBe(asOf);
    expect(row!.training_cutoff_at.toISOString()).toBe(asOf);
    expect(row!.feature_cutoff_at.getTime()).toBeLessThanOrEqual(row!.predicted_at.getTime());
    await rm(directory, { recursive: true });
  });

  it("leaves the first forecast standing when a rerun repeats it", async () => {
    const { directory } = await saturdayForecast();
    await recordForward(sql, directory);
    expect(await recordForward(sql, directory)).toMatchObject({ added: 0, unchanged: 1 });
    expect((await sql`select id from prediction_records`).length).toBe(1);
    await rm(directory, { recursive: true });
  });
});

describe("recording forecasts after the schedule's date", () => {
  it("skips a stored forecast whose match the bookmaker moved to tomorrow", async () => {
    const seeded = await seedArtifact(sql, "openfootball-country");
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    await sql`insert into fixture_snapshots ${sql({
      source_id: "openfootball-country", rights_source_id: "openfootball-country", artifact_id: seeded.artifactId, observation_id: seeded.observationId, parser_version: "t",
      natural_key: KEY, content_hash: "h", competition_code: "en.1", season_label: "2026-27", home_raw: "Arsenal FC", away_raw: "Chelsea FC", status: "scheduled", raw: sql.json({}),
      kickoff_local_date: day(0), known_at: new Date("2026-10-01T00:00:00Z"),
    } as never)}`;
    const [version] = await sql<{ id: string }[]>`insert into model_versions (model_id, model_version, code_ref, config, config_hash) values ('elo', 'm3-1', 'abc', '{}', 'h') returning id`;
    await sql`insert into prediction_records ${sql({
      fixture_source_id: "openfootball-country", fixture_natural_key: KEY, model_id: "elo", model_version: "m3-1", code_ref: "abc", evaluation_kind: "forward_shadow", market: "1x2",
      probabilities: sql.json({ home: 0.4, draw: 0.3, away: 0.3 }), feature_cutoff_at: new Date(Date.now() - 3 * 86_400_000), input_snapshot_ids: sql.array([], 2950), model_version_ref: version!.id,
      target_date: day(0), predicted_at: new Date(Date.now() - 2 * 86_400_000),
    } as never)}`;
    const directory = await mkdtemp(join(tmpdir(), "forward-"));
    await writeFile(join(directory, "forward-context.json"), JSON.stringify({ asOf: new Date().toISOString(), configHash: "h", freshness: [], skips: [] }));
    await writeFile(join(directory, "forward-predictions.jsonl"), `${JSON.stringify({
      key: KEY, code: "en.1", model: "elo", market: "1x2", date: day(1), training_cutoff: `${day(-1)}T00:00:00Z`, data_cutoff: `${day(-1)}T00:00:00Z`, probabilities: { home: 0.5, draw: 0.3, away: 0.2 }, features: {},
    })}\n`);
    expect(await recordForward(sql, directory)).toMatchObject({ added: 0, unchanged: 1 });
    const [row] = await sql<{ probabilities: Record<string, number> }[]>`select probabilities from prediction_records`;
    expect(row!.probabilities.home).toBe(0.4);
    await rm(directory, { recursive: true });
  });
});

describe("the dashboard", () => {
  it("loads through a read-only session, and says when the sealed records do not match", async () => {
    await world();
    // A fixed later moment, as elsewhere: odds stamped by the database a microsecond after the test clock read would look unseen.
    await decidePaperBets(sql, NOW);
    const reader = connect(databaseUrl(database.name), { readOnly: true });
    await assertReadOnly(reader);
    const data = await loadDashboard(reader, "research/baselines/m5-ledger.json", () => Promise.resolve(null));
    await reader.end();
    expect(data.bets).toHaveLength(1);
    expect(data.bets[0]).toMatchObject({ home: "Arsenal FC", state: "waiting", profit: null });
    expect(data.ledger.verified).toBe(false);
    expect(data.predictions.length).toBeGreaterThan(0);
    expect(data.leagues.map((entry) => entry.code)).toContain("nl.1");
    expect(data.predictions.find((match) => match.home === "Arsenal FC")).toMatchObject({ lightgbm: expect.any(Object), decision: { bet: true } });
    expect(renderDashboard(data)).toContain("CHANGED");
  });
});

describe("the public site's parts", () => {
  it("reuses the forecast snapshot only within its own publish attempt", async () => {
    const dir = await mkdtemp(join(tmpdir(), "publish-test-"));
    try {
      vi.stubEnv("INTEL_CACHE_KEY", "test");
      vi.stubEnv("INTEL_CACHE_DIR", dir);
      vi.stubEnv("RUNNER_TEMP", dir);
      vi.stubEnv("GITHUB_RUN_ID", "1234");
      vi.stubEnv("GITHUB_RUN_ATTEMPT", "1");
      await prepareForecasts(sql, join(dir, "v3-input.json"));
      await world();
      const publish = async () => {
        const result = await publishDashboard(sql, "research/baselines/m5-ledger.json", async () => null);
        expect("error" in result.site).toBe(false);
        const [part] = await sql`select body_gz from site_sections where kind = 'tab:predictions' order by built_at desc limit 1`;
        return gunzipSync(part!.body_gz).toString("utf8");
      };
      expect(await publish()).not.toContain("Arsenal FC");
      vi.stubEnv("GITHUB_RUN_ATTEMPT", "2");
      expect(await publish()).toContain("Arsenal");
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("publishes a whole run beside the dashboard, readable as one set by its built_at", async () => {
    await world();
    const published = await publishDashboard(sql, "research/baselines/m5-ledger.json", () => Promise.resolve(null));
    expect("error" in published.site).toBe(false);
    const [meta] = await sql<{ body_gz: Buffer; built_at: Date }[]>`select body_gz, built_at from site_sections where kind = 'meta' order by built_at desc limit 1`;
    const parts = await sql<{ kind: string; body_gz: Buffer }[]>`select kind, body_gz from site_sections where built_at = ${meta!.built_at}`;
    expect(parts.map((p) => p.kind)).toContain("tab:predictions");
    const publishedMeta = JSON.parse(gunzipSync(meta!.body_gz).toString("utf8"));
    const optional = [publishedMeta.dailySlip?.kind, publishedMeta.outlook?.kind, publishedMeta.forecastsV5?.kind, publishedMeta.valueV2?.kind].filter(Boolean);
    expect(parts.map(p => p.kind).sort()).toEqual([
      ...publishedMeta.tabs.map((tab: string) => "tab:" + tab), "meta", "style", "script:main", "script:builder", "data:v4", ...optional,
    ].sort());
    expect(parts.map(r => r.kind)).toContain("tab:performance");
    if (publishedMeta.valueV2) {
      expect(publishedMeta.valueV2).toEqual({ kind: "data:value-v2", version: 1, status: "experimental" });
      const body = gunzipSync(parts.find(p => p.kind === "data:value-v2")!.body_gz).toString("utf8");
      expect(JSON.parse(body)).toMatchObject({ builtAt: publishedMeta.builtAt, version: 1, signals: expect.any(Array), history: expect.any(Array) });
      expect(body).not.toMatch(/"(ask|bid|price|offers|playerImpact|lay)":/);
    }
    const payload = JSON.parse(gunzipSync(parts.find(p => p.kind === "data:v4")!.body_gz).toString("utf8"));
    expect(payload).toMatchObject({ version: 1, games: [], sources: { V4: "experimental", LightGBM: "production" } });
    const predictions = gunzipSync(parts.find((p) => p.kind === "tab:predictions")!.body_gz).toString("utf8");
    expect(predictions).toContain("Arsenal");
    expect(predictions).not.toMatch(/<img\b/i);
    expect(JSON.parse(gunzipSync(meta!.body_gz).toString("utf8"))).toMatchObject({ tabs: expect.arrayContaining(["predictions", "build"]) });
  });

  it("deletes parts older than 2 days, keeps the rest append-only, and lets only scorevane_viewer read", async () => {
    await world();
    await sql`insert into site_sections (kind, body_gz, bytes, built_at) values ('meta', ${Buffer.from("x")}, 1, now() - interval '3 days'), ('meta', ${Buffer.from("y")}, 1, now() - interval '1 day')`;
    const published = await publishDashboard(sql, "research/baselines/m5-ledger.json", () => Promise.resolve(null));
    expect(published.site).toMatchObject({ pruned: 1 });
    await expect(sql`delete from site_sections where bytes = 1`).rejects.toThrow(/append-only: DELETE rejected/);
    await expect(sql`update site_sections set bytes = 2 where bytes = 1`).rejects.toThrow(/append-only: UPDATE rejected/);
    const grants = await sql<{ table_name: string }[]>`select table_name from information_schema.role_table_grants where grantee = 'scorevane_viewer'`;
    expect(grants.map((g) => g.table_name)).toEqual(["site_sections"]);
  });
});

describe("the published dashboard", () => {
  it("adds a copy each time, without a Refresh button nobody can press", async () => {
    await world();
    const first = await publishDashboard(sql, "research/baselines/m5-ledger.json", () => Promise.resolve(null));
    await publishDashboard(sql, "research/baselines/m5-ledger.json", () => Promise.resolve(null));
    const rows = await sql<{ html: string | null; html_gz: Buffer | null; built_at: Date }[]>`select html, html_gz, built_at from dashboard_snapshots order by built_at desc`;
    expect(rows).toHaveLength(2);
    expect(rows[0]!.built_at.getTime()).toBeGreaterThanOrEqual(first.builtAt.getTime());
    expect(rows[0]!.html).toBeNull();
    expect(first.stored).toBeLessThan(first.bytes / 2);
    expect(pageOf(rows[0]!)).toContain("Arsenal");
    expect(pageOf(rows[0]!)).not.toContain('action="/refresh"');
    expect(pageOf({ html: "<p>old</p>", html_gz: null })).toBe("<p>old</p>");
    await expect(sql`insert into dashboard_snapshots (html, html_gz) values ('x', ${Buffer.from("y")})`).rejects.toThrow(/one_page/);
  });

  it("deletes copies older than 2 days when it publishes, and nothing newer", async () => {
    await world();
    await sql`insert into dashboard_snapshots (html, built_at) values ('<p>old</p>', now() - interval '3 days'), ('<p>recent</p>', now() - interval '1 day')`;
    const published = await publishDashboard(sql, "research/baselines/m5-ledger.json", () => Promise.resolve(null));
    expect(published.pruned).toBe(1);
    const left = await sql<{ html: string | null }[]>`select html from dashboard_snapshots order by built_at`;
    expect(left.map((row) => row.html)).toEqual(["<p>recent</p>", null]);
    // Still append-only otherwise: no recent copy deleted, none edited, the table never truncated.
    await expect(sql`delete from dashboard_snapshots where html = '<p>recent</p>'`).rejects.toThrow(/append-only: DELETE rejected/);
    await expect(sql`update dashboard_snapshots set html = 'x' where html = '<p>recent</p>'`).rejects.toThrow(/append-only: UPDATE rejected/);
    await expect(sql`truncate dashboard_snapshots`).rejects.toThrow(/append-only/);
  });

  it("activates that login without printing its password, and proves what it can read", async () => {
    const directory = await mkdtemp(join(tmpdir(), "viewer-"));
    try {
      const file = join(directory, "viewer-url");
      const result = await activateViewer(sql, databaseUrl(database.name), file);
      expect(result).toMatchObject({ snapshots: 0, otherTablesBlocked: true });
      expect(JSON.stringify(result)).not.toContain(new URL((await readFile(file, "utf8")).trim()).password);
      expect(new URL((await readFile(file, "utf8")).trim()).username).toBe("leaguecred_viewer");
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("lets LeagueCred's login add a placed bet and never read, change or delete one", async () => {
    const directory = await mkdtemp(join(tmpdir(), "viewer-"));
    const file = join(directory, "viewer.url");
    try {
      await activateViewer(sql, databaseUrl(database.name), file);
      const viewer = connect((await readFile(file, "utf8")).trim());
      try {
        const leg = { id: "401", sport: "basketball", league: "nba", market: "winner", side: "home", line: null, shown: "-450", price: 1.2222, net: 1.2222 };
        await viewer`insert into placed_bets (book, slip_american, slip_price, legs) values ('betmgm', '-450', 1.2222, ${viewer.json([leg])})`;
        await expect(viewer`select * from placed_bets`).rejects.toThrow(/permission denied/);
        // Returning a column reads it, so LeagueCred's insert must not ask for the new row back.
        await expect(viewer`insert into placed_bets (book, legs) values ('betmgm', ${viewer.json([leg])}) returning id`).rejects.toThrow(/permission denied/);
        await expect(viewer`update placed_bets set book = 'other'`).rejects.toThrow(/permission denied/);
        await expect(viewer`insert into placed_bets (book, slip_american, legs) values ('betmgm', '1.4', ${viewer.json([leg])})`).rejects.toThrow(/check constraint/);
        // An exchange trade has no slip price.
        await expect(viewer`insert into placed_bets (book, slip_american, legs) values ('kalshi', '+950', ${viewer.json([leg])})`).rejects.toThrow(/check constraint/);
      } finally {
        await viewer.end();
      }
      const [row] = await sql<{ book: string; legs: Array<{ shown: string }> }[]>`select book, legs from placed_bets`;
      expect(row).toMatchObject({ book: "betmgm", legs: [{ shown: "-450" }] });
      await expect(sql`update placed_bets set stake = 5`).rejects.toThrow();
      const out = join(directory, "placed.json");
      expect(await exportPlacedBets(sql, out)).toBe(`1 placed bet written to ${out}`);
      expect(JSON.parse(await readFile(out, "utf8"))).toMatchObject([{ book: "betmgm", slip_american: "-450", slip_price: 1.2222, stake: null, legs: [{ id: "401", shown: "-450" }] }]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("lets LeagueCred's login set the paper bettors' rules, never read or change them, and the daily run takes the newest", async () => {
    const directory = await mkdtemp(join(tmpdir(), "viewer-"));
    const file = join(directory, "viewer.url");
    const out = join(directory, "settings.json");
    try {
      expect(await exportBettorSettings(sql, out)).toContain("(the defaults)");
      expect(JSON.parse(await readFile(out, "utf8"))).toEqual({ minStake: 10, minPayout: 1.8, setAt: null });
      await activateViewer(sql, databaseUrl(database.name), file);
      const viewer = connect((await readFile(file, "utf8")).trim());
      try {
        await viewer`insert into bettor_settings (min_stake, min_payout) values (20, 2)`;
        await viewer`insert into bettor_settings (min_stake, min_payout) values (15, 2.25)`;
        await expect(viewer`select * from bettor_settings`).rejects.toThrow(/permission denied/);
        await expect(viewer`insert into bettor_settings (min_stake, min_payout) values (10, 2) returning id`).rejects.toThrow(/permission denied/);
        await expect(viewer`update bettor_settings set min_stake = 1`).rejects.toThrow(/permission denied/);
        await expect(viewer`insert into bettor_settings (min_stake, min_payout) values (0.5, 2)`).rejects.toThrow(/check constraint/);
        await expect(viewer`insert into bettor_settings (min_stake, min_payout) values (10, 1)`).rejects.toThrow(/check constraint/);
      } finally {
        await viewer.end();
      }
      await expect(sql`update bettor_settings set min_stake = 5`).rejects.toThrow();
      expect(await exportBettorSettings(sql, out)).toMatch(/at least \$15 a bet, paying at least 2\.25 \(set /);
      expect(loadBettorSettings(out)).toMatchObject({ minStake: 15, minPayout: 2.25 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("gives LeagueCred's login that table and nothing else", async () => {
    const tables = await sql<{ name: string; allowed: boolean }[]>`
      select c.relname as name, has_table_privilege('leaguecred_viewer', c.oid, 'select, insert, update, delete') as allowed
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p')`;
    expect(tables.length).toBeGreaterThan(20);
    expect(tables.filter((table) => table.allowed).map((table) => table.name).sort()).toEqual(["bettor_settings", "dashboard_snapshots", "placed_bets"]);
    expect((await sql`select has_table_privilege('leaguecred_viewer', 'dashboard_snapshots', 'insert, update, delete') as allowed`)[0]!.allowed).toBe(false);
    // A placed bet may be added from the admin page, and never read, changed or deleted from there.
    expect((await sql`select has_table_privilege('leaguecred_viewer', 'placed_bets', 'insert') as allowed`)[0]!.allowed).toBe(true);
    expect((await sql`select has_table_privilege('leaguecred_viewer', 'placed_bets', 'select, update, delete') as allowed`)[0]!.allowed).toBe(false);
    expect((await sql`select has_table_privilege('leaguecred_viewer', 'bettor_settings', 'insert') as allowed`)[0]!.allowed).toBe(true);
    expect((await sql`select has_table_privilege('leaguecred_viewer', 'bettor_settings', 'select, update, delete') as allowed`)[0]!.allowed).toBe(false);
    // A security definer function runs with its owner's rights, so one left open would read past the grants.
    const open = await sql<{ name: string }[]>`
      select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef and has_function_privilege('leaguecred_viewer', p.oid, 'execute')`;
    expect(open).toEqual([]);
  });
});

describe("wire transfer", () => {
  it("counts bytes on the database socket", async () => {
    const url = databaseUrl(database.name);
    meterDatabase(url);
    const reader = connect(url);
    await reader`select repeat('x', 100000)`;
    expect(meteredBytes().received).toBeGreaterThan(100_000);
    expect(meteredBytes().sent).toBeGreaterThan(0);
    await reader.end();
  });

  it("charges the budget for what the database sends, not what it receives", async () => {
    const before = (await monthlyBudget(sql)).transferMb;
    await recordWire(sql, "collect", { received: 4_194_304, sent: 900 * 1_048_576 });
    const budget = await monthlyBudget(sql);
    expect(budget.transferMb - before).toBe(4);
    expect(await transferBreakdown(sql)).toContain("| wire-out:collect | 1 | 4.00 | 4.00 |");
  });

  it("keeps the transfer stop at 4 GB", () => {
    const budget = { storageMb: 1, computeCuHours: 0, oddsCredits: 0 };
    expect(budgetBreaches({ ...budget, transferMb: 4000 })).toEqual([]);
    expect(budgetBreaches({ ...budget, transferMb: 4001 })[0]).toMatch(/transfer 4001 MB over 4000/);
  });

  it("shows a breakdown even with nothing logged", () => {
    expect(renderTransfer([])).toContain("| Operation |");
  });
});

describe("registration", () => {
  it("keeps the first registration, and its time", async () => {
    const first = await registerStudy(sql, "abc");
    const second = await registerStudy(sql, "later");
    expect(second.registered_at).toEqual(first.registered_at);
    expect(await sql`select code_ref from paper_studies`).toEqual([{ code_ref: "abc" }]);
  });

  it("refuses to run if the rules no longer match", async () => {
    await sql`insert into paper_studies (id, protocol, protocol_hash, code_ref) values (${PROTOCOL_V1.study}, '{}', 'different', 'x')`;
    await expect(registerStudy(sql, "abc")).rejects.toThrow(ProtocolChangedError);
    await expect(decidePaperBets(sql)).rejects.toThrow(/different rules/);
  });

  it("cannot be edited", async () => {
    await registerStudy(sql, "abc");
    await expect(sql`update paper_studies set protocol_hash = 'x'`).rejects.toThrow(/append-only/);
  });
});

describe("paper decisions", () => {
  it("places a bet on a qualifying match, at the recorded price", async () => {
    await world();
    expect(await decidePaperBets(sql, NOW)).toMatchObject({ considered: 1, bets: 1 });
    const [bet] = await sql<{ selection: string; decimal_odds: string; stake: string }[]>`select selection, decimal_odds, stake from paper_decisions`;
    expect(bet).toMatchObject({ selection: "home", decimal_odds: "2.0000", stake: "10" });
  });

  it("treats a forecast with no price as no bet, and no decision", async () => {
    await world({ prices: false });
    await decidePaperBets(sql, NOW);
    expect(await sql`select 1 from paper_decisions`).toHaveLength(0);
  });

  it("records no_edge as a decision, with no stake", async () => {
    await world({ probabilities: { home: 0.48, draw: 0.28, away: 0.24 } });
    await decidePaperBets(sql, NOW);
    expect(await sql`select decision, stake from paper_decisions`).toEqual([{ decision: "no_edge", stake: null }]);
  });

  it("decides each match once, even if it runs again", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    expect(await decidePaperBets(sql, NOW)).toMatchObject({ considered: 0 });
    expect(await sql`select 1 from paper_decisions`).toHaveLength(1);
  });

  it("makes no decision once a match has kicked off", async () => {
    await world();
    expect(await decidePaperBets(sql, new Date(KICKOFF.getTime() + 60_000))).toMatchObject({ considered: 0 });
  });

  it("excludes an event it cannot match to a fixture", async () => {
    await world({ oddsHome: "Some Other Club" });
    expect(await decidePaperBets(sql, NOW)).toMatchObject({ considered: 0 });
    const [link] = await sql<{ state: string }[]>`select state from current_odds_links`;
    expect(link?.state).toBe("unmatched");
    expect(renderPaper(await paperReport(sql))).toContain("| en.1 | 1 | 0 | 0 | 1 |");
  });

  it("has a database that refuses a late bet, whatever the code does", async () => {
    const prediction = await world();
    await expect(sql`insert into paper_decisions ${sql({
      study_id: PROTOCOL_V1.study, fixture_source_id: "openfootball-country", fixture_natural_key: KEY, competition_code: "en.1", prediction_id: prediction, decision: "bet", selection: "home",
      decimal_odds: 2, stake: 10, commence_time: new Date(Date.now() - 3_600_000), odds_observed_at: new Date(Date.now() - 7_200_000), detail: sql.json({}),
    } as never)}`).rejects.toThrow(/before the study was registered/);
  });

  it("has a database that refuses any stake but the registered one", async () => {
    const prediction = await world();
    await expect(sql`insert into paper_decisions ${sql({
      study_id: PROTOCOL_V1.study, fixture_source_id: "openfootball-country", fixture_natural_key: KEY, competition_code: "en.1", prediction_id: prediction, decision: "bet", selection: "home",
      decimal_odds: 2, stake: 20, commence_time: KICKOFF, odds_observed_at: new Date(), detail: sql.json({}),
    } as never)}`).rejects.toThrow(/bet_is_complete/);
  });
});

describe("corroborated settlement", () => {
  it("waits while one source stands alone", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    await wikiResult(2, 0, null);
    expect(await settlePaperBets(sql)).toMatchObject({ settled: 0, unverified: 1 });
  });

  it("holds a result the second source contradicts", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    await wikiResult(2, 0, [2, 1]);
    expect(await settlePaperBets(sql)).toMatchObject({ settled: 0, disputed: 1 });
  });

  it("records which source agreed", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    await wikiResult(2, 0);
    await settlePaperBets(sql);
    expect(await sql`select corroborated_by from paper_settlements`).toEqual([{ corroborated_by: "openligadb" }]);
  });

  it("accepts the scores source through the odds link", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    await wikiResult(2, 0, null);
    const seeded = await seedArtifact(sql, "the-odds-api-scores");
    await sql`insert into fixture_snapshots ${sql({
      source_id: "the-odds-api-scores", rights_source_id: "the-odds-api-scores", artifact_id: seeded.artifactId, observation_id: seeded.observationId, parser_version: "t",
      natural_key: "oddsapi|e", content_hash: "s", competition_code: "en.1", season_label: "2026-27", home_raw: "Arsenal", away_raw: "Chelsea", status: "finished", ft_home: 2, ft_away: 0,
      raw: sql.json({}), known_at: new Date("2026-11-03T00:00:00Z"),
    } as never)}`;
    expect(await settlePaperBets(sql)).toMatchObject({ settled: 1 });
    expect(await sql`select corroborated_by from paper_settlements`).toEqual([{ corroborated_by: "the-odds-api-scores" }]);
  });

  it("cannot be stored without a second source", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    const [decision] = await sql<{ id: string }[]>`select id from paper_decisions`;
    await expect(sql`insert into paper_settlements (decision_id, ft_home, ft_away, outcome, won, profit, result_source_id) values (${decision!.id}, 1, 0, 'home', true, 10, 'wikipedia-results')`).rejects.toThrow(/corroborated_by/);
  });
});

describe("the operational pause", () => {
  it("stops new decisions, without touching the rules", async () => {
    await world();
    const before = await sql`select protocol_hash, registered_at from paper_studies`;
    await applyOperationalPause(sql, "audit");
    expect(await decidePaperBets(sql, NOW)).toMatchObject({ paused: true, considered: 0 });
    expect(await sql`select 1 from paper_decisions`).toHaveLength(0);
    expect(await sql`select protocol_hash, registered_at from paper_studies`).toEqual(before);
  });

  it("is enforced by the database, whatever the code does", async () => {
    const prediction = await world();
    await applyOperationalPause(sql, "audit");
    await expect(sql`insert into paper_decisions ${sql({
      study_id: PROTOCOL_V1.study, fixture_source_id: "openfootball-country", fixture_natural_key: KEY, competition_code: "en.1", prediction_id: prediction, decision: "bet", selection: "home",
      decimal_odds: 2, stake: 10, commence_time: KICKOFF, odds_observed_at: new Date(), detail: sql.json({}),
    } as never)}`).rejects.toThrow(/is paused/);
  });

  it("still settles a bet made before the pause", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    await applyOperationalPause(sql, "audit");
    await wikiResult(2, 0);
    expect(await settlePaperBets(sql)).toMatchObject({ settled: 1 });
  });

  it("is recorded once, however often the job runs", async () => {
    await registerStudy(sql, "t");
    await applyOperationalPause(sql, "audit");
    await applyOperationalPause(sql, "audit");
    expect(await sql`select 1 from paper_study_status`).toHaveLength(1);
  });

  it("shows in the report", async () => {
    await registerStudy(sql, "t");
    await applyOperationalPause(sql, "audit reason");
    expect(renderPaper(await paperReport(sql))).toContain("New decisions are paused");
  });
});

describe("paper settlement", () => {
  it("settles a winner once, and the decision is untouched", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    await wikiResult(2, 0);
    expect(await settlePaperBets(sql)).toMatchObject({ settled: 1 });
    expect(await settlePaperBets(sql)).toMatchObject({ open: 0 });
    expect(await sql`select won, profit from paper_settlements`).toEqual([{ won: true, profit: "10" }]);
  });

  it("waits for a result", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    expect(await settlePaperBets(sql)).toMatchObject({ waiting: 1, settled: 0 });
  });

  it("reports a small sample without claiming an edge", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    await wikiResult(2, 0);
    await settlePaperBets(sql);
    const text = renderPaper(await paperReport(sql));
    expect(text).toContain("does not show an edge");
    expect(text).toContain("13,800");
  });
});

describe("resolving a dispute", () => {
  it("records the evidence, and a repeat changes nothing", async () => {
    expect(await recordResolutions(sql)).toMatchObject({ added: 1 });
    expect(await recordResolutions(sql)).toMatchObject({ added: 0 });
    const [row] = await sql<{ ft_home: number; ft_away: number; rejected_source: string }[]>`select ft_home, ft_away, rejected_source from result_resolutions`;
    expect(row).toEqual({ ft_home: 2, ft_away: 2, rejected_source: "openligadb" });
  });

  it("leaves nothing disputed on an empty record", async () => {
    await recordResolutions(sql);
    expect((await disputedPairs(sql)).size).toBe(0);
  });
});

describe("a read-only session", () => {
  it("is refused if the server did not apply the setting", async () => {
    await expect(assertReadOnly(sql)).rejects.toThrow(ReadOnlyNotEnforcedError);
  });

  it("cannot write, even if a command tries", async () => {
    const reader = connect(databaseUrl(database.name), { readOnly: true });
    try {
      await expect(reader`insert into transfer_log (kind, bytes) values ('x', 1)`).rejects.toThrow(/read-only/);
      await expect(reader`select count(*) from transfer_log`).resolves.toBeDefined();
      await expect(assertReadOnly(reader)).resolves.toBeUndefined();
    } finally {
      await reader.end({ timeout: 1 });
    }
  });
});

describe("the sealed ledger", () => {
  it("proves a pause without leaving anything behind", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    const before = await sql`select count(*) from paper_decisions`;
    await applyOperationalPause(sql, "audit");
    expect(await probePause(sql)).toMatchObject({ refused: true });
    expect(await sql`select count(*) from paper_decisions`).toEqual(before);
  });

  it("notices a missing pause, and still rolls back", async () => {
    await world();
    await decidePaperBets(sql, NOW);
    const before = await sql`select count(*) from paper_decisions`;
    expect(await probePause(sql)).toMatchObject({ refused: false });
    expect(await sql`select count(*) from paper_decisions`).toEqual(before);
  });

  it("changes its hash when a record is added before the cutoff", async () => {
    await world();
    const first = await computeLedger(sql);
    await decidePaperBets(sql, NOW);
    expect((await computeLedger(sql)).decisionHash).not.toBe(first.decisionHash);
  });

  it("gives the same hash twice", async () => {
    await world();
    expect(await computeLedger(sql)).toEqual(await computeLedger(sql));
  });
});

describe("market-info-v1", () => {
  it("keeps the first registration", async () => {
    const first = await registerMarketInfo(sql, "a");
    expect((await registerMarketInfo(sql, "b")).registered_at).toEqual(first.registered_at);
  });

  it("refuses rules that differ", async () => {
    await sql`insert into forecast_studies (id, protocol, protocol_hash, code_ref) values (${MARKET_INFO_V1.study}, '{}', 'other', 'x')`;
    await expect(registerMarketInfo(sql, "a")).rejects.toThrow(StudyChangedError);
  });

  it("can be frozen once only, and never edited", async () => {
    await registerMarketInfo(sql, "a");
    const freeze = sql`insert into forecast_study_freezes (study_id, config, config_hash, fit_matches, validation_matches) values (${MARKET_INFO_V1.study}, '{}', 'h', 300, 100)`;
    await freeze;
    await expect(sql`insert into forecast_study_freezes (study_id, config, config_hash, fit_matches, validation_matches) values (${MARKET_INFO_V1.study}, '{}', 'h2', 300, 100)`).rejects.toThrow();
    await expect(sql`update forecast_study_freezes set config_hash = 'x'`).rejects.toThrow();
  });
});

describe("the market benchmark", () => {
  it("sets market and model side by side on a settled match, leaving out what is not eligible", async () => {
    await world();
    await sql`insert into prediction_settlements (prediction_id, ft_home, ft_away, outcome, log_loss, brier, correct, result_source_id, corroborated_by)
      select id, 2, 0, 'home', 0.5, 0.2, true, 'wikipedia-results', 'openligadb' from prediction_records where model_id = 'lightgbm' and market = '1x2'`;
    await decidePaperBets(sql, NOW);
    const { rows, counts } = await loadBenchmark(sql);
    const dir = await mkdtemp(join(tmpdir(), "prices-test-"));
    try {
      vi.stubEnv("INTEL_CACHE_KEY", "test");
      vi.stubEnv("INTEL_CACHE_DIR", dir);
      expect(await loadBenchmark(sql)).toEqual({ rows, counts });
      expect(await loadBenchmark(sql)).toEqual({ rows, counts });
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
    expect(counts.quotesAfterKickoff).toBe(0);
    expect(counts.fixtures).toBeGreaterThan(0);
    // A world without an Elo forecast is incomplete, and that is reported, not hidden.
    expect(counts.usable + counts.incomplete + counts.noMarket + counts.unlinked + counts.forecastAfterKickoff).toBe(counts.fixtures);
    expect(rows.length).toBe(counts.usable);
  });
});
