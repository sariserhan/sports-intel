import { zipSync, strToU8 } from "fflate";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Sql } from "postgres";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CollectorBusyError, collect } from "../../src/collector/collect.js";
import { currentSeasons } from "../../src/collector/steps.js";
import { exportDataset } from "../../src/export/dataset.js";
import type { HttpDeps } from "../../src/ingest/http.js";
import { extractNews } from "../../src/news/run.js";
import { loadNews } from "../../src/dashboard/news.js";
import { runIngest, verifyReplay } from "../../src/ingest/pipeline.js";
import { StorageLimitError, assertStorageHeadroom, recordUsage } from "../../src/reports/usage.js";
import { getSource } from "../../src/registry/sources.js";
import { syncRegistry } from "../../src/registry/sync.js";
import { GdeltGkgAdapter } from "../../src/sources/gdelt/adapter.js";
import { LeagueCredExportAdapter, parseContractSnapshot } from "../../src/sources/leaguecred/contract.js";
import { readExport, writeExport } from "../../src/sources/leaguecred/export.js";
import { OpenfootballCatchUpAdapter } from "../../src/sources/openfootball/adapter.js";
import { createIntelDatabase, createLeagueCredDatabase, seedArtifact } from "./harness.js";

let database: Awaited<ReturnType<typeof createIntelDatabase>>;
let sql: Sql;

beforeEach(async () => {
  database = await createIntelDatabase();
  sql = database.sql;
});
afterEach(() => database.drop());

const count = async (table: string) => Number((await sql.unsafe<{ count: string }[]>(`select count(*) from ${table}`))[0]!.count);

describe("collect", () => {
  it("runs later steps after one fails, and reports the failure", async () => {
    const ran: string[] = [];
    const outcome = await collect(sql, [
      { name: "bad", run: async () => { throw new Error("boom"); } },
      { name: "good", run: async () => { ran.push("good"); } },
    ]);
    expect(ran).toEqual(["good"]);
    expect(outcome.ok).toBe(false);
    expect(outcome.results[0]).toMatchObject({ name: "bad", status: "failed", detail: "boom" });
  });

  it("treats a failed ingest run as a failed step", async () => {
    const outcome = await collect(sql, [{ name: "ingest", run: async () => ({ status: "failed" }) }]);
    expect(outcome.ok).toBe(false);
  });

  it("refuses to run twice at once", async () => {
    const holder = await sql.reserve();
    await holder`select pg_advisory_lock(7316204)`;
    await expect(collect(sql, [])).rejects.toThrow(CollectorBusyError);
    await holder`select pg_advisory_unlock(7316204)`;
    holder.release();
  });

  it("stops before any step when storage is over the limit", async () => {
    let ran = false;
    await expect(collect(sql, [{ name: "x", run: async () => { ran = true; } }], { storageLimitMb: 1 })).rejects.toThrow(StorageLimitError);
    expect(ran).toBe(false);
  });

  it("records usage on every run, at zero cost", async () => {
    await collect(sql, []);
    const [row] = await sql<{ database_bytes: string; cost_usd_total: string }[]>`select database_bytes, cost_usd_total from usage_snapshots`;
    expect(Number(row!.database_bytes)).toBeGreaterThan(0);
    expect(Number(row!.cost_usd_total)).toBe(0);
    await expect(assertStorageHeadroom(sql, 100_000)).resolves.toBeGreaterThan(0);
    await expect(recordUsage(sql)).resolves.toBeDefined();
  });
});

describe("currentSeasons", () => {
  it("rolls over in July", () => {
    expect(currentSeasons(new Date("2026-08-01T00:00:00Z"))).toEqual([2026]);
    expect(currentSeasons(new Date("2026-05-01T00:00:00Z"))).toEqual([2025]);
  });
});

type Commit = { sha: string; date: string; matches: unknown[] };
const fixture = (extra: object = {}) => ({ round: "Matchday 1", date: "2025-12-01", time: "15:00", team1: "A FC", team2: "B FC", ...extra });

function repository(commits: Commit[]): Partial<HttpDeps> {
  const fake = (async (input: string | URL | Request) => {
    const url = String(input);
    const list = /\/commits\?since=([^&]+)/.exec(url);
    if (list) {
      const since = Date.parse(decodeURIComponent(list[1]!));
      return Response.json(commits.filter((commit) => Date.parse(commit.date) >= since).reverse().map((commit) => ({ sha: commit.sha })));
    }
    const named = /\/commits\/(.+)$/.exec(url)?.[1];
    if (named) {
      const commit = named === "master" ? commits.at(-1)! : commits.find((candidate) => candidate.sha === named)!;
      return Response.json({ sha: commit.sha, commit: { committer: { date: commit.date } } });
    }
    const tree = /\/git\/trees\/([^?]+)/.exec(url)?.[1];
    if (tree) return Response.json({ truncated: false, tree: [{ path: "2025-26/en.1.json", type: "blob", sha: `blob-${tree}` }] });
    const commit = commits.find((candidate) => url.includes(`/${candidate.sha}/`))!;
    return Response.json({ name: "t", matches: commit.matches });
  }) as typeof fetch;
  return { fetch: fake, sleep: async () => {} };
}

describe("openfootball catch-up", () => {
  const first = { sha: "c1", date: "2025-11-01T00:00:00Z", matches: [fixture()] };
  const second = { sha: "c2", date: "2025-11-20T00:00:00Z", matches: [fixture({ time: "17:30" })] };
  const third = { sha: "c3", date: "2025-12-05T00:00:00Z", matches: [fixture({ time: "17:30", score: { ft: [1, 1], ht: [0, 0] } })] };

  it("recovers every missed commit in order, each with its real date", async () => {
    await runIngest(sql, new OpenfootballCatchUpAdapter(), repository([first]));
    const result = await runIngest(sql, new OpenfootballCatchUpAdapter(), repository([first, second, third]));
    expect(result.status).toBe("succeeded");
    const history = await sql<{ time: string | null; status: string }[]>`select kickoff_local_time::text as time, status from fixture_snapshots order by known_at`;
    expect(history).toEqual([{ time: "15:00:00", status: "scheduled" }, { time: "17:30:00", status: "scheduled" }, { time: "17:30:00", status: "finished" }]);
    const dates = await sql<{ known_at: Date }[]>`select known_at from fixture_snapshots order by known_at`;
    expect(dates.map((row) => row.known_at.toISOString().slice(0, 10))).toEqual(["2025-11-01", "2025-11-20", "2025-12-05"]);
  });

  it("does nothing when already current", async () => {
    await runIngest(sql, new OpenfootballCatchUpAdapter(), repository([first]));
    const again = await runIngest(sql, new OpenfootballCatchUpAdapter(), repository([first]));
    expect(again.counts).toMatchObject({ planned: 0, fixtureSnapshotsAdded: 0 });
    expect(again.status).toBe("succeeded");
  });
});

function gdeltFiles(titles: Record<string, string[]>): Partial<HttpDeps> {
  const fake = (async (input: string | URL | Request) => {
    const code = /(\d{14})\.gkg/.exec(String(input))?.[1] ?? "";
    const rows = titles[code];
    if (!rows) return new Response(null, { status: 404 });
    const text = rows.map((title, index) => {
      const columns = Array.from({ length: 27 }, () => "");
      columns[2] = "1";
      columns[3] = "metro.co.uk";
      columns[4] = `https://metro.co.uk/sport/${title.replaceAll(" ", "-")}/${index}`;
      columns[26] = `<PAGE_TITLE>${title}</PAGE_TITLE>`;
      return columns.join("\t");
    }).join("\n");
    return new Response(zipSync({ [`${code}.gkg.csv`]: strToU8(text) }));
  }) as typeof fetch;
  return { fetch: fake, sleep: async () => {} };
}

describe("GDELT collection", () => {
  const at = (iso: string) => () => new Date(iso);
  const first = { maxWindows: 4 };

  it("is idempotent, resumes from its cursor, and survives a missing window", async () => {
    const files = { "20261105103000": ["Premier League news one"], "20261105110000": ["Premier League news two"], "20261105111500": ["Premier League news two"] };
    const adapter = () => new GdeltGkgAdapter({ ...first, now: at("2026-11-05T11:50:00Z") });
    await runIngest(sql, adapter(), gdeltFiles({}));
    const start = await count("artifact_observations");

    const later = new GdeltGkgAdapter({ ...first, now: at("2026-11-05T12:30:00Z") });
    const result = await runIngest(sql, later, gdeltFiles(files));
    expect(result.status).toBe("succeeded");
    expect(await count("artifact_observations")).toBeGreaterThan(start);
    await runIngest(sql, new GdeltGkgAdapter({ ...first, now: at("2026-11-05T12:30:00Z") }), gdeltFiles(files));
  });

  it("keeps the first sighting of a re-crawled URL", async () => {
    const adapter = new GdeltGkgAdapter({ from: new Date("2026-11-01T00:00:00Z"), until: new Date("2026-11-01T00:15:00Z") });
    await runIngest(sql, adapter, gdeltFiles({ "20261101000000": ["Premier League story"], "20261101001500": ["Premier League story"] }));
    const rows = await sql<{ known_at: Date }[]>`select known_at from news_evidence`;
    expect(rows.map((row) => row.known_at.toISOString())).toEqual(["2026-11-01T00:00:00.000Z"]);
    expect(await verifyReplay(sql, adapter)).toEqual({ observations: 2, rows: 1, mismatched: 0, emptied: 0 });
  });
});

describe("extraction progress", () => {
  it("reads each article once, and still sees a backfill of older windows", async () => {
    const seeded = await seedArtifact(sql, "gdelt");
    const add = (url: string, knownAt: string) => sql`insert into news_evidence (source_id, rights_source_id, artifact_id, url, content_hash, known_at)
      values ('gdelt', 'gdelt', ${seeded.artifactId}, ${url}, ${url}, ${knownAt})`;
    await add("https://a.example/1", "2026-11-05");
    expect(await extractNews(sql)).toMatchObject({ articles: 1 });
    expect(await extractNews(sql)).toMatchObject({ articles: 0 });
    await add("https://a.example/older", "2026-01-01");
    expect(await extractNews(sql)).toMatchObject({ articles: 1 });
  });
});

describe("a changed headline", () => {
  it("is a new fact with its own first-seen time", async () => {
    const url = "https://metro.co.uk/sport/same/0";
    const fake = (async (input: string | URL | Request) => {
      const code = /(\d{14})\.gkg/.exec(String(input))?.[1] ?? "";
      const title = code.endsWith("000000") ? "Premier League old title" : "Premier League new title";
      const columns = Array.from({ length: 27 }, () => "");
      columns[2] = "1";
      columns[3] = "metro.co.uk";
      columns[4] = url;
      columns[26] = `<PAGE_TITLE>${title}</PAGE_TITLE>`;
      return new Response(zipSync({ [`${code}.gkg.csv`]: strToU8(columns.join("\t")) }));
    }) as typeof fetch;
    const adapter = new GdeltGkgAdapter({ from: new Date("2026-11-01T00:00:00Z"), until: new Date("2026-11-01T00:15:00Z") });
    await runIngest(sql, adapter, { fetch: fake, sleep: async () => {} });
    const rows = await sql<{ headline: string }[]>`select headline from news_evidence order by known_at`;
    expect(rows.map((row) => row.headline)).toEqual(["Premier League old title", "Premier League new title"]);
  });
});

describe("the export boundary", () => {
  async function seed(rightsSource: string, key: string) {
    const seeded = await seedArtifact(sql);
    await sql`insert into fixture_snapshots ${sql({
      source_id: "openfootball-football-json", rights_source_id: rightsSource, artifact_id: seeded.artifactId, observation_id: seeded.observationId,
      parser_version: "t", natural_key: key, content_hash: key, competition_code: "en.1", season_label: "2024-25", home_raw: "A", away_raw: "B",
      status: "finished", ft_home: 1, ft_away: 0, raw: sql.json({}), kickoff_local_date: "2024-09-01", known_at: new Date("2024-09-03T00:00:00Z"),
    } as never)}`;
  }

  it("exports nothing commercial today, and says why", async () => {
    await seed("openfootball-football-json", "a");
    const result = await exportDataset(sql, { dataset: "results", purpose: "commercial", asOf: new Date(), mode: "historical_replay" });
    expect(result.rows).toEqual([]);
    expect(result.manifest.excludedSources).toEqual([{ source: "openfootball-football-json", rows: 1 }]);
  });

  it("lets only cleared rows through when a source is cleared", async () => {
    await syncRegistry(sql, [{ ...getSource("wikidata"), sourceId: "cleared", commercialUse: "permitted", redistributionUse: "permitted", thirdPartyRights: "cleared" }]);
    await seed("cleared", "good");
    await seed("football-data-uk", "restricted");
    await seed("openfootball-football-json", "unreviewed");
    const result = await exportDataset(sql, { dataset: "results", purpose: "commercial", asOf: new Date(), mode: "historical_replay" });
    expect(result.rows.map((row) => row.rights_source_id)).toEqual(["cleared"]);
  });

  it("carries required citations", async () => {
    await sql`insert into extractor_versions (version) values ('t')`;
    const seeded = await seedArtifact(sql, "gdelt");
    const [news] = await sql<{ id: string }[]>`insert into news_evidence (source_id, rights_source_id, artifact_id, url, content_hash, known_at)
      values ('gdelt', 'gdelt', ${seeded.artifactId}, 'https://a.example', 'h', '2026-11-01') returning id`;
    await sql`insert into news_events ${sql({
      source_id: "gdelt", rights_source_id: "gdelt", news_evidence_id: news!.id, extractor_version: "t", category: "injury", certainty: "reported", confidence: "low",
      url: "https://a.example", evidence: sql.json({ rule: "r", matched: "m" }), first_observed_at: new Date("2026-11-01"), known_at: new Date("2026-11-01"), content_hash: "h",
    } as never)}`;
    const result = await exportDataset(sql, { dataset: "news_events", purpose: "research", asOf: new Date(), mode: "historical_replay" });
    expect(result.manifest.attribution[0]).toMatch(/GDELT/);
    expect(await exportDataset(sql, { dataset: "news_events", purpose: "redistribution", asOf: new Date(), mode: "historical_replay" })).toMatchObject({ rows: [] });
  });

  it("still refuses a restricted row if the database filter is broken", async () => {
    await seed("football-data-uk", "leak");
    await sql.unsafe(`create or replace function training_results(as_of timestamptz, purpose text, mode text) returns setof fixture_snapshots
      language sql stable as $$ select * from fixture_snapshots $$`);
    await expect(exportDataset(sql, { dataset: "results", purpose: "research", asOf: new Date(), mode: "historical_replay" })).rejects.toThrow(/reached a research export/);
  });

  it("refuses a purpose that is not outbound", async () => {
    await expect(exportDataset(sql, { dataset: "results", purpose: "identity_join", asOf: new Date(), mode: "prospective" })).rejects.toThrow(/not an outbound/);
  });
});

describe("the news event record", () => {
  async function event(overrides: Record<string, unknown>) {
    const seeded = await seedArtifact(sql, "gdelt");
    const [news] = await sql<{ id: string }[]>`insert into news_evidence (source_id, rights_source_id, artifact_id, url, content_hash, known_at)
      values ('gdelt', 'gdelt', ${seeded.artifactId}, ${`https://a.example/${seeded.runId}`}, ${seeded.runId}, '2026-11-01') returning id`;
    return sql`insert into news_events ${sql({
      source_id: "gdelt", rights_source_id: "gdelt", news_evidence_id: news!.id, extractor_version: "t", category: "injury", certainty: "reported", confidence: "low",
      url: "https://a.example", evidence: sql.json({ rule: "r", matched: "m", official_publisher: false }), first_observed_at: new Date("2026-11-02"), known_at: new Date("2026-11-01"), content_hash: "h", ...overrides,
    } as never)}`;
  }

  it("cannot be confirmed without an official publisher", async () => {
    await expect(event({ certainty: "confirmed" })).rejects.toThrow(/confirmed_requires_official/);
    await expect(event({ certainty: "confirmed", evidence: sql.json({ rule: "r", matched: "m", official_publisher: true }) })).resolves.toBeDefined();
  });

  it("must state its evidence", async () => {
    await expect(event({ evidence: sql.json({}) })).rejects.toThrow(/evidence_names_rule/);
  });

  it("rejects an unknown certainty", async () => {
    await expect(event({ certainty: "certain" })).rejects.toThrow(/check/);
  });

  it("has no column that could hold an injury's impact", async () => {
    const columns = await sql<{ column_name: string }[]>`select column_name from information_schema.columns where table_name = 'news_events'`;
    expect(columns.map((row) => row.column_name).filter((name) => /impact|weight|severity|score/.test(name))).toEqual([]);
  });

  it("keeps the two evaluation modes apart", async () => {
    await sql`insert into extractor_versions (version) values ('t')`;
    await event({});
    const between = new Date("2026-11-01T12:00:00Z");
    expect(await sql`select 1 from usable_news_events(${between}, 'research', 'historical_replay')`).toHaveLength(1);
    expect(await sql`select 1 from usable_news_events(${between}, 'research', 'prospective')`).toHaveLength(0);
  });

  it("reaches the dashboard's pre-match check through the team mapping, within the week before kickoff", async () => {
    await sql`insert into extractor_versions (version) values ('t')`;
    const arsenal = "8f2b3c1e-0000-4000-8000-000000000001";
    await sql`insert into provider_aliases (entity_type, source_id, scope, raw_value, state, canonical_ref, method)
      values ('team', 'openfootball-football-json', 'premier-league', 'Arsenal FC', 'resolved', ${arsenal}, 'test')`;
    const story = async (headline: string, seen: string, player: string | null = null) => {
      const seeded = await seedArtifact(sql, "gdelt");
      const [news] = await sql<{ id: string }[]>`insert into news_evidence (source_id, rights_source_id, artifact_id, url, headline, content_hash, known_at)
        values ('gdelt', 'gdelt', ${seeded.artifactId}, ${`https://a.example/${seeded.runId}`}, ${headline}, ${seeded.runId}, ${seen}) returning id`;
      await event({ news_evidence_id: news!.id, team_ref: arsenal, first_observed_at: new Date(seen), known_at: new Date(seen), url: `https://a.example/${seeded.runId}`, content_hash: seeded.runId, evidence: sql.json({ rule: "r", matched: "m", official_publisher: false, player }) });
    };
    await story("Saka ruled out of derby", "2026-11-26T09:00:00Z");
    await story("Old knock", "2026-11-01T09:00:00Z");
    const kickoff = new Date("2026-11-28T15:00:00Z");
    const news = await loadNews(sql, [{ key: "k", code: "en.1", home: "Arsenal FC", away: "Chelsea FC", kickoff }], new Date("2026-11-27T00:00:00Z"));
    expect(news.get("k")).toMatchObject({ linked: { home: true, away: false }, away: [] });
    expect(news.get("k")!.home.map((item) => item.headline)).toEqual(["Saka ruled out of derby"]);
  });

  it("shows only the live extractor's events", async () => {
    await sql`insert into extractor_versions (version) values ('old')`;
    await event({ extractor_version: "old" });
    await sql`insert into extractor_versions (version) values ('new')`;
    expect(await sql`select 1 from usable_news_events('infinity', 'research', 'historical_replay')`).toHaveLength(0);
  });
});

describe("the one-way export", () => {
  it("round-trips through verified files, gives the same rows as a direct read, and refuses tampering", async () => {
    const leaguecred = await createLeagueCredDatabase();
    try {
      const directory = await mkdtemp(join(tmpdir(), "intel-export-"));
      const { path, manifest } = await writeExport(leaguecred.readerUrl, directory);
      expect(manifest.rows.fixtures).toBe(2);

      const snapshot = await readExport(path);
      const result = await runIngest(sql, new LeagueCredExportAdapter(snapshot));
      expect(result.counts).toMatchObject({ fixtureSnapshotsAdded: 2 });
      expect(parseContractSnapshot(new TextEncoder().encode(await readFile(path, "utf8"))).fixtures).toHaveLength(2);

      const original = await readFile(path, "utf8");
      await writeFile(path, original.replace("Liverpool", "Livercool"));
      await expect(readExport(path)).rejects.toThrow(/does not match its manifest/);

      const extra = JSON.parse(original) as { teams: Array<Record<string, unknown>> };
      extra.teams[0]!.email = "private@example.com";
      await expect(Promise.resolve().then(() => parseContractSnapshot(new TextEncoder().encode(JSON.stringify(extra))))).rejects.toThrow(/Unrecognized key/);
    } finally {
      await leaguecred.drop();
    }
  });
});
