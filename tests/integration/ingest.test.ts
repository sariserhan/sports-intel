import type { Sql } from "postgres";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import type { HttpDeps } from "../../src/ingest/http.js";
import { runIngest, verifyReplay } from "../../src/ingest/pipeline.js";
import { OpenfootballAdapter, OpenfootballNewCompetitionsAdapter } from "../../src/sources/openfootball/adapter.js";
import { createIntelDatabase } from "./harness.js";

let database: Awaited<ReturnType<typeof createIntelDatabase>>;
let sql: Sql;

beforeEach(async () => {
  database = await createIntelDatabase();
  sql = database.sql;
});
afterEach(() => database.drop());
afterAll(() => undefined);

type Commit = { sha: string; date: string; files: Record<string, unknown[]> };
const match = (team1: string, team2: string, extra: object = {}) => ({ round: "Matchday 1", date: "2025-08-16", time: "15:00", team1, team2, ...extra });

/** A fake GitHub: commits, trees and pinned raw files, with blob ids that follow content. */
function github(commits: Commit[]): { deps: Partial<HttpDeps>; downloads: string[] } {
  const downloads: string[] = [];
  const blob = (matches: unknown[]) => `blob-${Buffer.from(JSON.stringify(matches)).toString("base64url").slice(-24)}-${JSON.stringify(matches).length}`;
  const fake = (async (input: string | URL | Request) => {
    const url = String(input);
    const commit = commits.find((candidate) => url.includes(candidate.sha)) ?? commits.at(-1)!;
    if (url.includes("/git/trees/")) {
      return Response.json({ truncated: false, tree: Object.entries(commit.files).map(([path, matches]) => ({ path, type: "blob", sha: blob(matches) })) });
    }
    if (url.includes("/commits/")) return Response.json({ sha: commit.sha, commit: { committer: { date: commit.date } } });
    downloads.push(url);
    const path = url.split(`${commit.sha}/`)[1]!;
    return Response.json({ name: "Test", matches: commit.files[path] });
  }) as typeof fetch;
  return { deps: { fetch: fake, sleep: async () => {} }, downloads };
}

const FIRST: Commit = { sha: "aaa111", date: "2025-09-01T00:00:00Z", files: {
  "2025-26/en.1.json": [match("A FC", "B FC", { score: { ft: [1, 0], ht: [0, 0] } }), match("C FC", "D FC", { date: "2025-12-01" })],
  "2025-26/en.4.json": [match("Ignored", "Unmapped")],
} };
const SECOND: Commit = { sha: "bbb222", date: "2025-12-10T00:00:00Z", files: {
  "2025-26/en.1.json": [match("A FC", "B FC", { score: { ft: [1, 0], ht: [0, 0] } }), match("C FC", "D FC", { date: "2025-12-01", score: [2, 2] })],
} };

const snapshotCount = async () => Number((await sql<{ count: string }[]>`select count(*) from fixture_snapshots`)[0]!.count);

describe("openfootball ingestion", () => {
  it("stores raw bytes, provenance and timestamps, and skips unmapped competitions", async () => {
    const { deps } = github([FIRST]);
    const result = await runIngest(sql, new OpenfootballAdapter(FIRST.sha), deps);
    expect(result).toMatchObject({ status: "succeeded", counts: { planned: 1, downloaded: 1, fixtureSnapshotsAdded: 2 } });

    const [row] = await sql`
      select f.source_id, f.rights_source_id, f.known_at, f.source_published_at, f.observed_at, f.kickoff_utc, a.sha256, o.ref, length(a.body) as size
      from fixture_snapshots f join source_artifacts a on a.id = f.artifact_id join artifact_observations o on o.id = f.observation_id
      where f.home_raw = 'A FC'`;
    expect(row).toMatchObject({ source_id: "openfootball-football-json", rights_source_id: "openfootball-football-json", ref: FIRST.sha, kickoff_utc: null });
    expect(row!.known_at.toISOString()).toBe("2025-09-01T00:00:00.000Z");
    expect(row!.observed_at.getTime()).toBeGreaterThan(row!.known_at.getTime());
    expect(row!.size).toBeGreaterThan(0);
  });

  it("is idempotent: a rerun adds nothing and downloads nothing", async () => {
    const { deps, downloads } = github([FIRST]);
    await runIngest(sql, new OpenfootballAdapter(FIRST.sha), deps);
    const before = await snapshotCount();
    const again = await runIngest(sql, new OpenfootballAdapter(FIRST.sha), deps);
    expect(again.status).toBe("succeeded");
    expect(again.counts).toMatchObject({ alreadyObserved: 1, downloaded: 0, fixtureSnapshotsAdded: 0 });
    expect(await snapshotCount()).toBe(before);
    expect(downloads).toHaveLength(1);
  });

  it("appends only what changed between commits and keeps the earlier state", async () => {
    const { deps } = github([FIRST, SECOND]);
    await runIngest(sql, new OpenfootballAdapter(FIRST.sha), deps);
    const second = await runIngest(sql, new OpenfootballAdapter(SECOND.sha), deps);
    expect(second.counts.fixtureSnapshotsAdded).toBe(1);

    const history = await sql<{ status: string; ft_home: number | null }[]>`
      select status, ft_home from fixture_snapshots where home_raw = 'C FC' order by known_at`;
    expect(history).toEqual([{ status: "scheduled", ft_home: null }, { status: "finished", ft_home: 2 }]);
    const earlier = await sql<{ status: string }[]>`select status from fixtures_as_of('2025-10-01') where home_raw = 'C FC'`;
    expect(earlier[0]?.status).toBe("scheduled");
  });

  it("reuses unchanged content by blob id without another download", async () => {
    const unchanged: Commit = { ...FIRST, sha: "ccc333", date: "2025-09-05T00:00:00Z" };
    const { deps, downloads } = github([FIRST, unchanged]);
    await runIngest(sql, new OpenfootballAdapter(FIRST.sha), deps);
    const result = await runIngest(sql, new OpenfootballAdapter(unchanged.sha), deps);
    expect(result.counts).toMatchObject({ reusedContent: 1, downloaded: 0, fixtureSnapshotsAdded: 0 });
    expect(downloads).toHaveLength(1);
    expect(await sql`select 1 from artifact_observations`).toHaveLength(2);
  });

  it("refuses an older commit once a newer one is in", async () => {
    const { deps } = github([FIRST, SECOND]);
    await runIngest(sql, new OpenfootballAdapter(SECOND.sha), deps);
    const late = await runIngest(sql, new OpenfootballAdapter(FIRST.sha), deps);
    expect(late.status).toBe("partial");
    expect(late.counts.outOfOrder).toBe(1);
    expect(await snapshotCount()).toBe(2);
  });

  it("reproduces stored rows from stored bytes", async () => {
    const { deps } = github([FIRST, SECOND]);
    await runIngest(sql, new OpenfootballAdapter(FIRST.sha), deps);
    await runIngest(sql, new OpenfootballAdapter(SECOND.sha), deps);
    expect(await verifyReplay(sql, new OpenfootballAdapter(SECOND.sha))).toEqual({ observations: 2, rows: 3, mismatched: 0, emptied: 0 });
  });

  it("produces identical hashes in two independent databases", async () => {
    const hashes = async (target: Sql) => (await target<{ content_hash: string }[]>`select content_hash from fixture_snapshots order by content_hash`).map((row) => row.content_hash);
    const { deps } = github([FIRST]);
    await runIngest(sql, new OpenfootballAdapter(FIRST.sha), deps);
    const other = await createIntelDatabase();
    await runIngest(other.sql, new OpenfootballAdapter(FIRST.sha), github([FIRST]).deps);
    expect(await hashes(other.sql)).toEqual(await hashes(sql));
    await other.drop();
  });

  it("isolates one bad file and reports the run as partial", async () => {
    const broken: Commit = { sha: "ddd444", date: "2025-09-01T00:00:00Z", files: {
      "2025-26/en.1.json": [match("A FC", "B FC")],
      "2025-26/de.1.json": [{ nonsense: true }, { nonsense: true }, { nonsense: true }],
    } };
    const result = await runIngest(sql, new OpenfootballAdapter(broken.sha), github([broken]).deps);
    expect(result.status).toBe("partial");
    expect(result.counts.fixtureSnapshotsAdded).toBe(1);
    expect(result.counts.faults[0]).toMatch(/shape may have changed/);
  });

  it("quarantines a stray row and keeps the rest of the file", async () => {
    const rows = Array.from({ length: 40 }, (_, index) => match(`H${index}`, `A${index}`));
    const withStray: Commit = { sha: "eee555", date: "2025-09-01T00:00:00Z", files: { "2025-26/en.1.json": [...rows, { bad: 1 }] } };
    const result = await runIngest(sql, new OpenfootballAdapter(withStray.sha), github([withStray]).deps);
    expect(result.status).toBe("succeeded");
    expect(await sql`select row_index from ingest_quarantine`).toEqual([{ row_index: 40 }]);
  });

  it("stops the whole run on a 403 and records it", async () => {
    const denied = (async () => new Response(null, { status: 403 })) as unknown as typeof fetch;
    const result = await runIngest(sql, new OpenfootballAdapter("master"), { fetch: denied, sleep: async () => {} });
    expect(result.status).toBe("failed");
    expect(await sql`select outcome from request_ledger`).toEqual([{ outcome: "access_denied" }]);
    expect(await snapshotCount()).toBe(0);
  });

  it("writes a ledger entry for every attempt at zero cost", async () => {
    const { deps } = github([FIRST]);
    await runIngest(sql, new OpenfootballAdapter(FIRST.sha), deps);
    const [ledger] = await sql<{ count: string; cost: string }[]>`select count(*), sum(cost_usd) as cost from request_ledger`;
    expect(Number(ledger!.count)).toBe(3);
    expect(Number(ledger!.cost)).toBe(0);
  });

  it("reads a newly mapped competition's files from the last commit once, then plans nothing", async () => {
    const commit: Commit = { sha: "ccc333", date: "2025-09-01T00:00:00Z", files: { "2025-26/en.1.json": [match("A FC", "B FC", { score: { ft: [1, 0], ht: [0, 0] } })] } };
    const { deps } = github([commit]);
    await runIngest(sql, new OpenfootballAdapter(commit.sha), deps);
    // The same commit held 2. Bundesliga all along; it was not mapped when the commit was read.
    commit.files["2024-25/de.2.json"] = [match("Hertha BSC", "Schalke 04", { date: "2024-08-02", score: { ft: [2, 1], ht: [1, 0] } })];
    const first = await runIngest(sql, new OpenfootballNewCompetitionsAdapter(), deps);
    expect(first).toMatchObject({ status: "succeeded", counts: { planned: 1, fixtureSnapshotsAdded: 1 } });
    const [row] = await sql<{ competition_code: string; season_label: string }[]>`select competition_code, season_label from fixture_snapshots where home_raw = 'Hertha BSC'`;
    expect(row).toEqual({ competition_code: "de.2", season_label: "2024-25" });
    const again = await runIngest(sql, new OpenfootballNewCompetitionsAdapter(), deps);
    expect(again.counts).toMatchObject({ planned: 0, fixtureSnapshotsAdded: 0 });
  });
});
