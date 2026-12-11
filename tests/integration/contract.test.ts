import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { artifactBody, runIngest, verifyReplay } from "../../src/ingest/pipeline.js";
import { reconcile } from "../../src/reports/reconcile.js";
import { resolveTeams } from "../../src/resolve/teams.js";
import { ContractSafetyError, LeagueCredContractAdapter, LeagueCredExportAdapter, parseContractSnapshot, readContract } from "../../src/sources/leaguecred/contract.js";
import { OpenfootballAdapter } from "../../src/sources/openfootball/adapter.js";
import { createIntelDatabase, createLeagueCredDatabase } from "./harness.js";

let leaguecred: Awaited<ReturnType<typeof createLeagueCredDatabase>>;
let intel: Awaited<ReturnType<typeof createIntelDatabase>>;
let reader: postgres.Sql;

beforeAll(async () => {
  leaguecred = await createLeagueCredDatabase();
  intel = await createIntelDatabase();
  reader = postgres(leaguecred.readerUrl, { max: 1, prepare: false, onnotice: () => {} });
});
afterAll(async () => {
  await reader.end({ timeout: 1 });
  await intel.drop();
  await leaguecred.drop();
});

describe("the reader role", () => {
  it("reads the contract", async () => {
    expect(await reader`select contract_version from intel_contract_v1.meta`).toEqual([{ contract_version: "1.1.0" }]);
  });

  it.each(["user", "picks", "fixtures", "teams"])("cannot read public.%s", async (table) => {
    await expect(reader.unsafe(`select * from public."${table}"`)).rejects.toThrow(/permission denied/);
  });

  it("cannot write through a view or anywhere else", async () => {
    await expect(reader`update intel_contract_v1.fixtures set home_score = 9`).rejects.toThrow(/read-only|permission denied/);
    await expect(reader.begin("read write", (tx) => tx`insert into intel_contract_v1.meta values ('9')`)).rejects.toThrow(/permission denied|cannot insert/);
  });

  it("cannot create objects", async () => {
    await expect(reader.begin("read write", (tx) => tx`create table public.stolen (id int)`)).rejects.toThrow(/permission denied/);
    await expect(reader.begin("read write", (tx) => tx`create table intel_contract_v1.stolen (id int)`)).rejects.toThrow(/permission denied/);
  });

  it("exposes no member data in any contract column", async () => {
    const columns = await reader<{ column_name: string }[]>`select column_name from information_schema.columns where table_schema = 'intel_contract_v1'`;
    expect(columns.map((row) => row.column_name).filter((name) => /email|user|pick|password|token|session/.test(name))).toEqual([]);
  });
});

describe("readContract", () => {
  it("refuses an owner credential instead of quietly using it", async () => {
    await expect(readContract(leaguecred.ownerUrl)).rejects.toThrow(ContractSafetyError);
  });

  it("returns stable bytes for unchanged data", async () => {
    expect(JSON.stringify(await readContract(leaguecred.readerUrl))).toBe(JSON.stringify(await readContract(leaguecred.readerUrl)));
  });

  it("leaves LeagueCred's rows exactly as they were", async () => {
    const count = async () => (await leaguecred.sql`select (select count(*) from fixtures) as f, (select count(*) from teams) as t, (select max(updated_at) from fixtures) as u`)[0];
    const before = await count();
    await readContract(leaguecred.readerUrl);
    expect(await count()).toEqual(before);
  });
});

describe("sanitizing a branch", () => {
  const script = () => readFile("contract/leaguecred/v1/sanitize.sql", "utf8");

  it("refuses to run without the wrapper's confirmation", async () => {
    const owner = postgres(leaguecred.ownerUrl, { max: 1, onnotice: () => {} });
    await expect(owner.unsafe(await script())).rejects.toThrow(/refusing to run/);
    await owner.end({ timeout: 1 });
  });

  it("removes member data and leaves everything the contract reads", async () => {
    const copy = await createLeagueCredDatabase();
    const owner = postgres(copy.ownerUrl, { max: 1, onnotice: () => {}, connection: { "intel.branch_confirmed": "yes" } as never });
    await owner.unsafe(await script());
    await owner.end({ timeout: 1 });
    const [state] = await copy.sql<{ users: string; picks: string; fixtures: string; teams: string }[]>`
      select (select count(*) from "user") as users, (select count(*) from picks) as picks,
        (select count(*) from fixtures) as fixtures, (select count(*) from teams) as teams`;
    expect(state).toEqual({ users: "0", picks: "0", fixtures: "2", teams: "2" });
    await expect(readContract(copy.readerUrl)).resolves.toBeDefined();
    await copy.drop();
  });
});

describe("approved fields", () => {
  it("match what the reader returns, field for field", async () => {
    const approved = JSON.parse(await readFile("contract/leaguecred/v1/approved-fields.json", "utf8")) as { fields: Record<string, string[]> };
    const snapshot = await readContract(leaguecred.readerUrl) as unknown as Record<string, Array<Record<string, unknown>>>;
    for (const [table, fields] of Object.entries(approved.fields)) {
      expect(Object.keys(snapshot[table]![0]!).sort(), table).toEqual([...fields].sort());
    }
  });
});

describe("contract ingestion", () => {
  it("tags rows with their real rights owner and is idempotent", async () => {
    const adapter = new LeagueCredContractAdapter(leaguecred.readerUrl);
    const first = await runIngest(intel.sql, adapter);
    expect(first).toMatchObject({ status: "succeeded", counts: { fixtureSnapshotsAdded: 2 } });
    expect((await runIngest(intel.sql, adapter)).counts).toMatchObject({ fixtureSnapshotsAdded: 0, canonicalSnapshotsAdded: 0, alreadyObserved: 1 });

    const rows = await intel.sql<{ rights_source_id: string }[]>`select rights_source_id from fixture_snapshots order by rights_source_id`;
    expect(rows.map((row) => row.rights_source_id)).toEqual(["espn-web", "leaguecred-seed"]);
  });

  it("stores the contract file gzipped, and reads and replays it as fetched (migration 0023)", async () => {
    const adapter = new LeagueCredContractAdapter(leaguecred.readerUrl);
    await runIngest(intel.sql, adapter);
    const [file] = await intel.sql<{ body: Uint8Array; body_encoding: string | null; byte_size: number; sha256: string }[]>`
      select body, body_encoding, byte_size, sha256 from source_artifacts where source_id = 'leaguecred-contract'`;
    expect(file!.body_encoding).toBe("gzip");
    const fetched = artifactBody(file!);
    expect(fetched.byteLength).toBe(file!.byte_size);
    expect(createHash("sha256").update(fetched).digest("hex")).toBe(file!.sha256);
    expect(file!.body.byteLength).toBeLessThan(file!.byte_size);
    expect(await verifyReplay(intel.sql, adapter)).toMatchObject({ mismatched: 0 });
  });

  it("keeps ESPN-origin and seed results out of research and ML", async () => {
    for (const purpose of ["research", "ml_training", "commercial"]) {
      expect(await intel.sql`select 1 from usable_results(now(), ${purpose}) where source_id = 'leaguecred-contract'`).toHaveLength(0);
    }
  });

  it("quarantines a fixture whose origin has no rights owner", () => {
    const body = new TextEncoder().encode(JSON.stringify({
      contractVersion: "1.0.0", leagues: [], seasons: [], teams: [], teamAliases: [], memberships: [],
      fixtures: [{ id: "x", upstream_provider: "mystery", upstream_id: "1", league_id: "l", season_id: "s", home_team_id: "h", away_team_id: "a", kickoff_at: "2026-01-01T00:00:00Z", status: "finished", home_score: 1, away_score: 0, winner_team_id: null }],
    }));
    const parsed = parseContractSnapshot(body);
    expect(parsed.fixtures).toHaveLength(0);
    expect(parsed.quarantined[0]?.reason).toMatch(/no registered rights source/);
  });

  it("resolves names through the catalogue and reconciles across a UTC date shift", async () => {
    const matches = [
      { round: "Matchday 1", date: "2026-01-15", time: "20:00", team1: "Liverpool FC", team2: "AFC Bournemouth", score: [4, 2] },
      { round: "Matchday 2", date: "2026-01-20", team1: "Unknown United", team2: "Liverpool FC" },
    ];
    const fake = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/git/trees/")) return Response.json({ truncated: false, tree: [{ path: "2025-26/en.1.json", type: "blob", sha: "b1" }] });
      if (url.includes("/commits/")) return Response.json({ sha: "c1", commit: { committer: { date: "2026-02-01T00:00:00Z" } } });
      return Response.json({ name: "t", matches });
    }) as typeof fetch;
    await runIngest(intel.sql, new OpenfootballAdapter("c1"), { fetch: fake, sleep: async () => {} });

    expect(await resolveTeams(intel.sql)).toMatchObject({ resolved: 2, unresolved: 1, ambiguous: 0, missingLeagues: [] });
    const unresolved = await intel.sql`select canonical_ref from current_aliases where raw_value = 'Unknown United'`;
    expect(unresolved).toEqual([{ canonical_ref: null }]);

    expect(await reconcile(intel.sql)).toMatchObject({ linked: 1, bothFinished: 1, scoresAgree: 1, scoresDisagree: 0, listForm: { compared: 1, agree: 1 } });
    await expect(resolveTeams(intel.sql)).resolves.toBeDefined();
    expect(await intel.sql`select 1 from provider_aliases`).toHaveLength(3);
  });
});

describe("a team the contract stops listing", () => {
  const liveTeams = async () => (await intel.sql<{ id: string }[]>`select entity_id as id from current_canonical where entity_type = 'team' order by 1`).map((row) => row.id);

  it("is retired, kept on record, and comes back if listed again", async () => {
    const full = await readContract(leaguecred.readerUrl);
    const before = await liveTeams();
    const [gone, ...kept] = full.teams;
    await runIngest(intel.sql, new LeagueCredExportAdapter({ ...full, teams: kept }));
    expect(await liveTeams()).toEqual(before.filter((id) => id !== gone!.id));
    const [record] = await intel.sql<{ retired: string }[]>`
      select payload->>'retired' as retired from canonical_snapshots where entity_id = ${gone!.id} order by known_at desc limit 1`;
    expect(record?.retired).toBe("true");
    expect((await intel.sql`select 1 from canonical_snapshots where entity_id = ${gone!.id}`).length).toBe(2);

    // Same identities, different bytes, so this read is new rather than already observed.
    await runIngest(intel.sql, new LeagueCredExportAdapter({ ...full, fixtures: [...full.fixtures].reverse() }));
    expect(await liveTeams()).toEqual(before);
  });
});
