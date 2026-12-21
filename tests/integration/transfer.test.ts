import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { changedGroups, privateCache } from "../../src/db/transfer-cache.js";
import { monthlyBudget, recordWire, logTransfer, sampleNeon, transferBreakdown } from "../../src/reports/budget.js";
import { createIntelDatabase } from "./harness.js";

let db: Awaited<ReturnType<typeof createIntelDatabase>>;
let dir: string;
beforeEach(async () => {
  db = await createIntelDatabase();
  dir = await mkdtemp(join(tmpdir(), "transfer-test-"));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await db.drop();
  await rm(dir, { recursive: true, force: true });
});

it("accounts for a measured export once and adds only the unobserved part of project readings", async () => {
  const { sql } = db;
  const mb = 1_048_576;
  await logTransfer(sql, "forward-export", 8 * mb);
  await recordWire(sql, "forward:export", { received: 9 * mb, sent: 100 * mb });
  expect((await monthlyBudget(sql)).transferMb).toBe(9);
  vi.stubEnv("NEON_API_KEY", "test");
  vi.stubEnv("NEON_PROJECT_ID", "test");
  vi.stubGlobal("fetch", async () => Response.json({ project: { data_transfer_bytes: 12 * mb } }));
  await sampleNeon(sql);
  await sampleNeon(sql);
  await logTransfer(sql, "dump", mb);
  expect((await monthlyBudget(sql)).transferMb).toBe(13);
  expect(await transferBreakdown(sql)).toContain("unattributed (estimate)");
  expect(await transferBreakdown(sql)).not.toContain("| forward-export |");
});

it("authenticates the cache and preserves dates", async () => {
  const cache = privateCache("fixture", "secret", dir);
  const value = { date: new Date(), name: "private match data" };
  cache.write(value);
  expect(cache.read()).toEqual(value);
  expect(privateCache("fixture", "rotated", dir).read()).toBeUndefined();
  const path = join(dir, "fixture.enc");
  const data = await readFile(path);
  expect(data.includes(value.name)).toBe(false);
  data[14] = data[14]! ^ 1;
  await writeFile(path, data);
  expect(cache.read()).toBeUndefined();
});

it("invalidates corrected months and drops deleted rows without changing ordering", async () => {
  const { sql } = db;
  vi.stubEnv("INTEL_CACHE_KEY", "test");
  vi.stubEnv("INTEL_CACHE_DIR", dir);
  await sql`create table results(date text, natural_key text, score int)`;
  await sql`insert into results values ('2026-02-01','b',2), ('2026-01-01','a',1)`;
  const load = () => changedGroups(sql, "history", sql`select * from results`, "month");
  expect(await load()).toEqual(await sql`select * from results order by date`);
  expect(await load()).toEqual(await sql`select * from results order by date`);
  await sql`update results set score = 3 where natural_key = 'a'`;
  await sql`delete from results where natural_key = 'b'`;
  expect(await load()).toEqual([{ date: "2026-01-01", natural_key: "a", score: 3 }]);
});

it("keeps project usage separate across a handover and return", async () => {
  const { sql } = db;
  await sql.begin(async tx => {
    const client = tx as unknown as typeof sql;
    await tx`set local neon.project_id = 'first'`;
    await logTransfer(client, "dump", 3 * 1048576);
    await logTransfer(client, "handover-from:first", 0);
    await tx`set local neon.project_id = 'second'`;
    await logTransfer(client, "dump", 5 * 1048576);
    expect((await monthlyBudget(client)).transferMb).toBe(5);
    await logTransfer(client, "handover-from:second", 0);
    await tx`set local neon.project_id = 'first'`;
    await logTransfer(client, "dump", 1048576);
    expect((await monthlyBudget(client)).transferMb).toBe(4);
  });
});
