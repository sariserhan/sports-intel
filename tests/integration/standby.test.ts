import { expect, test } from "vitest";
import {
  verifyOffline,
  archiveFiles,
  bindStandby,
  handover,
  health,
  identity,
  syncStandby,
} from "../../src/db/standby.js";
import { createDatabase } from "./harness.js";

test("standby verifies changes, refuses divergence and fences both directions of handover", async () => {
  const a = await createDatabase("recovery_a"),
    b = await createDatabase("recovery_b");
  try {
    for (const { sql } of [a, b]) {
      await sql`create table schema_migrations(name text primary key, applied_at timestamptz)`;
      await sql`create table fixture_snapshots(id bigint generated always as identity primary key, body bytea, at timestamptz default now())`;
      await sql`create table child(id int primary key, parent bigint references fixture_snapshots(id))`;
    }
    await expect(bindStandby(a.sql, await identity(a.sql))).rejects.toThrow(/separate/);
    await bindStandby(b.sql, await identity(a.sql));
    await a.sql`insert into fixture_snapshots(body) values(decode('aa01','hex'))`;
    await a.sql`insert into child values(2,1)`;
    await expect(syncStandby(a.sql, b.sql, 1)).rejects.toThrow(/budget/);
    expect(await b.sql`select * from fixture_snapshots`).toHaveLength(0);
    expect(await syncStandby(a.sql, b.sql)).toMatchObject({ rows: 2, updated: 2 });
    expect(await syncStandby(a.sql, b.sql)).toMatchObject({ bytes: 0, updated: 0 });
    expect((await health(a.sql, b.sql)).status).toBe("verified");
    await a.sql`insert into schema_migrations values('unknown.sql',now())`;
    await expect(syncStandby(a.sql,b.sql)).rejects.toThrow(/migration difference/);
    await a.sql`delete from schema_migrations`;
    const verified = await verifyOffline(b.sql);
    expect(verified.activated).toBe(false);
    await expect(verifyOffline(b.sql, { project: "wrong", snapshot: verified.snapshot })).rejects.toThrow(/refused/);
    await b.sql`insert into child values(3,1)`;
    await expect(verifyOffline(b.sql)).rejects.toThrow(/contents/);
    await expect(syncStandby(a.sql, b.sql)).rejects.toThrow(/independent/);
    await b.sql`delete from child where id=3`;
    await handover(a.sql, b.sql);
    await expect(a.sql`insert into fixture_snapshots default values`).rejects.toThrow(/fenced/);
    await expect(syncStandby(a.sql, b.sql)).rejects.toThrow(/inactive/);
    await b.sql`insert into fixture_snapshots default values`;
    expect(await syncStandby(b.sql, a.sql)).toMatchObject({ rows: 3 });
    await handover(b.sql, a.sql);
    await expect(b.sql`delete from child`).rejects.toThrow(/fenced/);
    expect(await a.sql`insert into fixture_snapshots default values returning id`).toMatchObject([{ id: "3" }]);
    await syncStandby(a.sql, b.sql);
    const latest = await verifyOffline(b.sql);
    expect((await verifyOffline(b.sql, { project: "local", snapshot: latest.snapshot })).activated).toBe(true);
    await expect(syncStandby(a.sql, b.sql)).rejects.toThrow(/inactive/);
  } finally {
    await a.drop();
    await b.drop();
  }
}, 30000);

test("archives verified expired bytes and excludes recent or audited inputs", async () => {
  const a = await createDatabase("archive_a"),
    b = await createDatabase("archive_b");
  try {
    for (const { sql } of [a, b]) {
      await sql`create table schema_migrations(name text primary key)`;
      await sql`create table fixture_snapshots(id int primary key)`;
      await sql`create table source_artifacts(id uuid primary key default gen_random_uuid(),source_id text,
        body bytea,sha256 text,body_encoding text,body_emptied_at timestamptz,first_fetched_at timestamptz)`;
      await sql`create table artifact_observations(artifact_id uuid primary key,observed_at timestamptz)`;
    }
    await bindStandby(b.sql, await identity(a.sql));
    await expect(archiveFiles(a.sql, b.sql)).rejects.toThrow(/verified/);
    const rows = await a.sql`insert into source_artifacts(source_id,body,sha256,first_fetched_at)
      select src,decode('ff','hex'),'hash',now()-interval '30 days'
      from unnest(array['old','recent','the-odds-api-free']) src returning id`;
    await a.sql`insert into artifact_observations values(${rows[1]!.id},now())`;
    await syncStandby(a.sql, b.sql);
    expect(await archiveFiles(a.sql, b.sql)).toEqual([rows[0]!.id]);
    await b.sql`update intel_recovery.archive set body=decode('00','hex')`;
    expect(await archiveFiles(a.sql, b.sql)).toEqual([]);
  } finally {
    await a.drop();
    await b.drop();
  }
});
