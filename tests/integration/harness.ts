import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import postgres, { type Sql } from "postgres";

import { migrate } from "../../src/db/migrate.js";
import { syncRegistry } from "../../src/registry/sync.js";

const ADMIN_URL = process.env.INTEL_TEST_ADMIN_URL ?? "postgresql://intel:intel@localhost:55450/postgres";

export function databaseUrl(name: string, user = "intel", password = "intel") {
  const url = new URL(ADMIN_URL);
  url.username = user;
  url.password = password;
  url.pathname = `/${name}`;
  return url.toString();
}

export async function createDatabase(prefix: string) {
  const name = `${prefix}_${randomBytes(5).toString("hex")}`;
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  await admin.end();
  const sql = postgres(databaseUrl(name), { max: 3, onnotice: () => {} });
  return {
    name,
    sql,
    drop: async () => {
      await sql.end({ timeout: 2 });
      const cleanup = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
      await cleanup.unsafe(`drop database if exists ${name} with (force)`);
      await cleanup.end();
    },
  };
}

export async function createIntelDatabase() {
  const database = await createDatabase("intel_test");
  await migrate(database.sql);
  await syncRegistry(database.sql);
  return database;
}

/** A small LeagueCred with the real contract applied and a login-enabled reader. */
export async function createLeagueCredDatabase() {
  const database = await createDatabase("lc_test");
  await database.sql.unsafe(await readFile("tests/fixtures/leaguecred-mini.sql", "utf8"));
  // The script manages its own transaction, which needs a single connection.
  const owner = postgres(databaseUrl(database.name), { max: 1, onnotice: () => {} });
  await owner.unsafe(await readFile("contract/leaguecred/v1/apply.sql", "utf8"));
  await owner.unsafe(`alter role sports_intel_reader login password 'reader-test-only'`);
  await owner.end();
  return { ...database, readerUrl: databaseUrl(database.name, "sports_intel_reader", "reader-test-only"), ownerUrl: databaseUrl(database.name) };
}

/** Seeds a source artifact with an observation, for tests that insert evidence directly. */
export async function seedArtifact(sql: Sql, sourceId = "openfootball-football-json") {
  const [run] = await sql<{ id: string }[]>`insert into ingest_runs (source_id, job, parser_version) values (${sourceId}, 'test', 't') returning id`;
  const [artifact] = await sql<{ id: string }[]>`
    insert into source_artifacts (source_id, logical_path, sha256, byte_size, body, first_run_id)
    values (${sourceId}, ${`t/${run!.id}`}, ${run!.id}, 2, '\x7b7d', ${run!.id}) returning id`;
  const [observation] = await sql<{ id: string }[]>`
    insert into artifact_observations (artifact_id, run_id, ref, url) values (${artifact!.id}, ${run!.id}, 'r', 'u') returning id`;
  return { runId: run!.id, artifactId: artifact!.id, observationId: observation!.id };
}
