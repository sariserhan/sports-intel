// Rebuild a standalone plain dump. The cache is only an accelerator, never a
// dependency of a restore. pg_dump and COPY must see exactly the same snapshot.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import postgres from "postgres";
import { privateCache } from "../src/db/transfer-cache.js";
import { meterDatabase, meteredBytes } from "../src/db/meter.js";

const url = process.env.INTEL_DATABASE_URL!;
meterDatabase(url);
const db = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
const dir = await mkdtemp(join(tmpdir(), "intel-dump-"));
const tables = ["fixture_snapshots", "odds_snapshots", "source_artifacts", "news_evidence"];
const write = async (data: string | Buffer) => {
  if (!process.stdout.write(data)) await once(process.stdout, "drain");
};
try {
  await db.begin("isolation level repeatable read read only", async sql => {
    await sql`set local timezone = 'UTC'`;
    await sql`set local datestyle = 'ISO'`;
    const [snapshot] = await sql`select pg_export_snapshot() as id`;
    const base = join(dir, "base.sql");
    const dump = spawn("docker", ["exec", "-e", "INTEL_DATABASE_URL", process.env.DB_CONTAINER!,
      "sh", "-c", 'exec pg_dump "$INTEL_DATABASE_URL" "$@"', "sh", "--no-owner", "--no-privileges",
      "--snapshot=" + snapshot!.id, ...tables.map(t => "--exclude-table-data=public." + t), ...process.argv.slice(2)],
      { stdio: ["ignore", "pipe", "inherit"] });
    const [status] = await Promise.all([once(dump, "close"), pipeline(dump.stdout, createWriteStream(base))]);
    if (status[0] !== 0) throw new Error("pg_dump failed");

    // Insert after all table definitions and before constraints and triggers.
    let inserted = false;
    for await (const line of createInterface({ input: createReadStream(base), crlfDelay: Infinity })) {
      if (!inserted && line.startsWith("COPY public.")) {
        inserted = true;
        for (const table of tables) {
          const cols = await sql`select attname from pg_attribute where attrelid = ${"public." + table}::regclass
            and attnum > 0 and not attisdropped and attgenerated = '' order by attnum`;
          if (cols[0]?.attname !== "id" || cols.some(c => !/^[a-z_][a-z_0-9]*$/.test(c.attname))) throw new Error("Unexpected backup columns");
          const names = cols.map(c => '"' + c.attname + '"').join(", ");
          const cache = privateCache<{ names: string; rows: Map<string, string> }>("dump-" + table, process.env.STATE_KEY, "exports/dump-cache");
          const old = cache.read();
          const rows = new Map<string, string>();
          // Hash every field, including nullable artifact bodies cleared by pruning.
          const hash = "encode(sha256(convert_to(t::text, 'UTF8')), 'hex')";
          const index = await sql.unsafe<{ id: string; hash: string }[]>(`select id, ${hash} as hash from public.${table} t`);
          const missing: string[] = [];
          for (const { id, hash } of index) {
            const cached = old?.names === names && old.rows.get(hash);
            if (cached && cached.startsWith(id + "\t")) rows.set(hash, cached);
            else missing.push(id);
          }
          for (let start = 0; start < missing.length; start += 5000) {
            const ids = missing.slice(start, start + 5000).map(id => {
              if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Unexpected backup ID");
              return "'" + id + "'";
            });
            const stream = await sql.unsafe(`copy (select ${hash}, ${names} from public.${table} t where id in (${ids.join(",")})) to stdout`).readable();
            for await (const row of createInterface({ input: stream, crlfDelay: Infinity })) rows.set(row.slice(0, 64), row.slice(65));
          }
          await write(`COPY public.${table} (${names}) FROM stdin;\n`);
          for (const { id, hash } of index) {
            const row = rows.get(hash);
            if (!row?.startsWith(id + "\t")) throw new Error("Incomplete COPY for " + table);
            await write(row + "\n");
          }
          await write("\\.\n");
          console.error(table, missing.length, "of", index.length, "rows downloaded");
          try { cache.write({ names, rows }); } catch { console.error("Could not save backup cache"); }
        }
      }
      await write(line + "\n");
    }
    if (!inserted) throw new Error("Missing pg_dump data section");
  });
} finally {
  await db.end();
  await rm(dir, { recursive: true, force: true });
  console.error("Backup client received", meteredBytes().received, "bytes");
  if (process.env.DUMP_METER) (await import("node:fs")).writeFileSync(process.env.DUMP_METER, String(meteredBytes().received));
}
