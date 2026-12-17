import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { deserialize, serialize } from "node:v8";
import { gzipSync, gunzipSync } from "node:zlib";
import type { Sql } from "postgres";

// Actions caches can be downloaded by fork PRs. Authenticate before decoding, and
// separate keys by purpose so files cannot be swapped or used as state backups.
export function privateCache<T>(name: string, secret = process.env.INTEL_CACHE_KEY, dir = process.env.INTEL_CACHE_DIR || "exports/private-cache") {
  const key = secret && createHmac("sha256", secret).update("intel-cache-v1/" + name).digest();
  const path = dir + "/" + name + ".enc";
  return {
    read(): T | undefined {
      if (!key) return;
      try {
        const file = readFileSync(path);
        const cipher = createDecipheriv("aes-256-gcm", key, file.subarray(0, 12));
        cipher.setAuthTag(file.subarray(12, 28));
        return deserialize(gunzipSync(Buffer.concat([cipher.update(file.subarray(28)), cipher.final()]))) as T;
      } catch { return; }
    },
    write(data: T) {
      if (!key) return;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      const bytes = Buffer.concat([cipher.update(gzipSync(serialize(data), { level: 1 })), cipher.final()]);
      writeFileSync(path + ".tmp", Buffer.concat([nonce, cipher.getAuthTag(), bytes]), { mode: 0o600 });
      renameSync(path + ".tmp", path);
    },
  };
}

// The query must return JSON-compatible columns. A single statement checks the
// actual result after rights/time filters, including corrections and deletions.
// Never use a high-water mark to infer that an older season is unchanged.
export async function changedGroups<T>(sql: Sql, name: string, query: ReturnType<Sql["unsafe"]>, group: "month" | "event") {
  const cache = privateCache<Map<string, { hash: string; rows: T[] }>>(name);
  const old = cache.read() ?? new Map();
  const known = Object.fromEntries(Array.from(old, ([key, value]) => [key, value.hash]));
  const bucket = group === "month" ? sql`left(r.date, 7)` : sql`r.event`;
  const order = group === "month" ? sql`r.date, r.natural_key` : sql`r.observed_at, r.bookmaker, r.selection`;
  const groups = await sql<{ bucket: string; hash: string; payload: string | null }[]>`
    with grouped as (
      select ${bucket}::text as bucket, json_agg(r order by ${order})::text as payload
      from (${query}) r group by 1
    ), hashed as (
      select *, encode(sha256(convert_to(payload, 'UTF8')), 'hex') as hash from grouped
    )
    select bucket, hash, case when hash is distinct from (${sql.json(known)}::jsonb ->> bucket) then payload end as payload
    from hashed order by bucket`;
  const next = new Map<string, { hash: string; rows: T[] }>();
  for (const { bucket, hash, payload } of groups) {
    next.set(bucket, { hash, rows: payload === null ? old.get(bucket)!.rows : JSON.parse(payload) });
  }
  try { cache.write(next); } catch { console.warn("Could not save transfer cache", name); }
  console.error(name, groups.filter(g => g.payload !== null).length, "of", groups.length, "groups downloaded");
  return [...next.values()].flatMap(entry => entry.rows);
}
