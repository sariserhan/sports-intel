import type { Sql, TransactionSql } from "postgres";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { databaseBytes } from "../reports/usage.js";

const MIB = 1048576;
export function pressure(bytes: number, capacity = 1024) {
  const percent = (100 * bytes) / (capacity * MIB);
  return {
    mib: Math.round(bytes / MIB),
    capacity,
    percent: Math.round(percent * 10) / 10,
    stage:
      percent >= 95
        ? "handover"
        : percent >= 90
          ? "essential only"
          : percent >= 80
            ? "archive"
            : percent >= 70
              ? "cleanup"
              : percent >= 60
                ? "warning"
                : "normal",
  };
}

export async function identity(sql: Sql) {
  const [row] = await sql`select current_setting('neon.project_id',true) project,
    current_setting('neon.branch_id',true) branch,current_database() db,
    (select oid from pg_database where datname=current_database()) oid`;
  return [row!.project ?? "local", row!.branch ?? "local", row!.db, row!.oid].join("/");
}

export function distinct(a: string, b: string) {
  if (
    a.startsWith("local/") !== b.startsWith("local/") ||
    a === b ||
    (!a.startsWith("local/") && a.split("/")[0] === b.split("/")[0])
  )
    throw Error("Standby must be a separate project");
}

// Only the target owns this schema. Its durable binding prevents reversed or
// misdirected syncs. Public tables keep the ordinary migration and reader contracts.
export async function bindStandby(sql: Sql, source: string, mode: "standby" | "active" = "standby") {
  const target = await identity(sql);
  distinct(source, target);
  await sql.begin(async (tx) => {
    await tx`create schema intel_recovery`;
    await tx`create table intel_recovery.state(singleton boolean primary key check(singleton), origin text not null,
      destination text not null, verified_at timestamptz, snapshot_at timestamptz, rows_verified bigint,
      copied_bytes bigint, fingerprint text, mode text not null default 'standby' check(mode in ('standby','active','fenced')))`;
    await tx`insert into intel_recovery.state(singleton,origin,destination,mode) values(true,${source},${target},${mode})`;
    await tx`create table intel_recovery.archive(id uuid primary key, sha256 text not null, body bytea not null,
      body_encoding text, archived_at timestamptz default now())`;
  });
}

type Table = { name: string; cols: string[]; keys: string[]; timestamps: string[]; deps: string[]; signature: string };
const ident = (name: string) => {
  if (!/^[a-z_][a-z_0-9]*$/.test(name)) throw Error("Unsupported schema identifier");
  return '"' + name + '"';
};
async function catalog(tx: TransactionSql) {
  const list = await tx<Table[]>`select c.relname as name,array_agg(a.attname::text order by a.attnum) cols,
    array_agg(a.attname::text order by a.attnum) filter(where a.attnum=any(i.indkey)) keys,
    array_agg(a.attname::text order by a.attnum) filter(where a.atttypid='timestamptz'::regtype) timestamps,
    array(select distinct confrelid::regclass::text from pg_constraint where contype='f' and conrelid=c.oid order by 1) deps,
    string_agg(format_type(a.atttypid,a.atttypmod)||a.attidentity::text||a.attgenerated::text,',' order by a.attnum) signature
    from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
    left join pg_index i on i.indrelid=c.oid and i.indisprimary
    where c.relnamespace='public'::regnamespace and c.relkind='r' group by c.oid order by c.relname`;
  if (!list.some((t) => t.name === "fixture_snapshots") || list.some((t) => !t.keys))
    throw Error("Missing ledger or primary key");
  const ordered: Table[] = [];
  while (ordered.length < list.length) {
    const next = list.find((t) => !ordered.includes(t) && t.deps.every((d) => ordered.some((o) => o.name === d)));
    if (!next) throw Error("Unsupported foreign key cycle");
    ordered.push(next);
  }
  return ordered;
}
const hash = "encode(sha256(convert_to(t::text,'UTF8')),'hex')";
const key = (t: Table) => "jsonb_build_array(" + t.keys.map((k) => "t." + ident(k)).join(",") + ")::text";
function bucket(t: Table) {
  const k =
    t.timestamps?.find((k) =>
      [
        "observed_at",
        "recorded_at",
        "first_fetched_at",
        "built_at",
        "linked_at",
        "requested_at",
        "first_observed_at",
      ].includes(k),
    ) ?? t.timestamps?.[0];
  return k ? "coalesce(t." + ident(k) + "::date::text,'none')" : "'all'::text";
}

async function manifest(tx: TransactionSql, tables: Table[]) {
  const queries = tables.map(
    (t) => `select '${t.name}' as name, ${bucket(t)} as day, count(*) as n,
    encode(sha256(convert_to(string_agg(${hash},'' order by ${key(t)} collate "C"),'UTF8')),'hex') as digest
    from public.${ident(t.name)} t group by 2`,
  );
  const rows = await tx.unsafe<{ name: string; day: string; n: string; digest: string }[]>(queries.join(" union all "));
  return new Map(rows.map((r) => [r.name + "/" + r.day, r]));
}

function fingerprint(tables: Table[], days: Awaited<ReturnType<typeof manifest>>) {
  return createHash("sha256")
    .update(JSON.stringify([tables, [...days].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]))
    .digest("hex");
}

async function copyDelta(src: TransactionSql, dst: TransactionSql, t: Table, days: string[], limit: number) {
  const table = "public." + ident(t.name),
    cols = t.cols.map(ident).join(","),
    keys = t.keys.map(ident).join(",");
  const transient = ["dashboard_snapshots", "site_sections"].includes(t.name);
  // Compare only modified days. No table contents in logs, no cursor based on kickoff.
  const rows = async (tx: TransactionSql) =>
    tx.unsafe<{ k: string; h: string; size: number }[]>(
      `select ${key(t)} k,${hash} h,octet_length(t::text) as size from ${table} t where ${bucket(t)}=any($1::text[])`,
      [days],
    );
  const [left, right] = await Promise.all([rows(src), rows(dst)]);
  const old = new Map(right.map((r) => [r.k, r.h]));
  const current = new Set(left.map((r) => r.k));
  const gone = right.filter((r) => !current.has(r.k));
  if (gone.length && !transient) throw Error("Unexpected deletion or independent standby write in " + t.name);
  const changed = left.filter((r) => old.get(r.k) !== r.h);
  if (t.name !== "source_artifacts" && changed.some((r) => old.has(r.k)))
    throw Error("Conflicting history in " + t.name);
  let bytes = 0;
  if (changed.length) {
    await dst.unsafe(`create temp table delta (like ${table}) on commit drop`);
    // PostgreSQL composite text keeps microseconds, exact numerics and bytea intact.
    // Bound batches by both row count and encoded size before downloading them.
    bytes = changed.reduce((n, r) => n + r.size, 0);
    if (bytes > limit) throw Error("Standby transfer budget exceeded");
    for (let i = 0; i < changed.length;) {
      const hashes: string[] = [];
      let size = 0;
      while (i < changed.length && hashes.length < 4000 && size < 8 * MIB) {
        const row = changed[i++]!;
        size += row.size;
        hashes.push(row.h);
      }
      const batch = await src.unsafe<{ record: string }[]>(
        `select t::text as record from ${table} t where ${hash}=any($1::text[])`,
        [hashes],
      );
      if (batch.length !== hashes.length) throw Error("Incomplete standby batch");
      await dst.unsafe(`insert into pg_temp.delta (${cols}) select (r::${table}).* from unnest($1::text[]) r`, [
        batch.map((r) => r.record),
      ]);
    }
  }
  // Only the isolated standby, inside this transaction. Foreign keys, unique
  // constraints and checks remain enforced. Recheck all contents before commit.
  await dst.unsafe(`alter table ${table} disable trigger user`);
  if (gone.length) await dst.unsafe(`delete from ${table} t where ${key(t)}=any($1::text[])`, [gone.map((r) => r.k)]);
  if (changed.length) {
    const conflict =
      t.name === "source_artifacts"
        ? ` on conflict (${keys}) do update set body=excluded.body,
      body_encoding=excluded.body_encoding, body_emptied_at=excluded.body_emptied_at`
        : "";
    await dst.unsafe(
      `insert into ${table} (${cols}) overriding system value select ${cols} from pg_temp.delta${conflict}`,
    );
    await dst`drop table pg_temp.delta`;
  }
  await dst.unsafe(`alter table ${table} enable trigger user`);
  return bytes;
}

export async function syncStandby(source: Sql, target: Sql, maxBytes = 180 * MIB) {
  return replicate(source, target, maxBytes, false);
}

async function replicate(source: Sql, target: Sql, maxBytes: number, promote: boolean) {
  if ((await databaseBytes(target)) >= 0.95 * 1024 * MIB) throw Error("Standby needs storage headroom");
  const [origin, destination] = await Promise.all([identity(source), identity(target)]);
  distinct(origin, destination);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw Error("Invalid transfer budget");
  return source.begin("isolation level repeatable read read only", async (src) =>
    target.begin(async (dst) => {
      for (const tx of [src, dst]) {
        await tx`set local timezone='UTC'`;
        await tx`set local datestyle='ISO, MDY'`;
        await tx`set local lock_timeout='5s'`;
        await tx`set local statement_timeout='120s'`;
      }
      const [binding] = await dst`select * from intel_recovery.state where singleton for update nowait`;
      if (binding?.snapshot_at && binding.snapshot_at > (await src`select transaction_timestamp() as stamp`)[0]!.stamp)
        throw Error("Refusing to replace a newer snapshot");
      if (binding?.origin !== origin || binding.destination !== destination || binding.mode !== "standby")
        throw Error("Target is not the designated inactive standby");
      if ((await src`select to_regnamespace('intel_recovery') as schema`)[0]!.schema) {
        const [active] =
          await src`select mode from intel_recovery.state where destination=${origin} and origin=${destination}`;
        if (!active || active.mode === "standby" || (promote && active.mode !== "fenced"))
          throw Error("Invalid source mode");
      }
      const [first] = await src`select transaction_timestamp() snapshot`;
      // W51 predates the public-site table. Replay only this reviewed additive
      // migration, keeping the original ledger timestamp down to the microsecond.
      const [applied, installed] = await Promise.all([
        src`select name from schema_migrations`, dst`select name from schema_migrations`,
      ]);
      const missing = applied.filter(row => !installed.some(other => other.name === row.name));
      const reviewed = ["0025_site_sections.sql", "0026_daily_slips.sql"];
      if (missing.some(row => !reviewed.includes(row.name)) ||
          installed.some(row => !applied.some(other => other.name === row.name))) {
        throw Error("Unreviewed migration difference. Reconcile migrations before syncing.");
      }
      for (const file of reviewed.filter(name => missing.some(row => row.name === name))) {
        await dst.unsafe(await readFile(new URL(`../../migrations/${file}`, import.meta.url), "utf8"));
      }
      const [tables, replica] = await Promise.all([catalog(src), catalog(dst)]);
      if (JSON.stringify(tables) !== JSON.stringify(replica))
        throw Error("Schema drift. Reconcile migrations before syncing.");
      await dst.unsafe(`lock table ${tables.map((t) => "public." + ident(t.name)).join(",")} in share mode`);
      const [before, old] = await Promise.all([manifest(src, tables), manifest(dst, replica)]);
      let bytes = 0,
        updated = 0;
      const dirty = new Map<string, string[]>();
      for (const id of new Set([...before.keys(), ...old.keys()])) {
        if (before.get(id)?.digest === old.get(id)?.digest) continue;
        const { name, day } = (before.get(id) ?? old.get(id))!;
        if (!dirty.has(name)) dirty.set(name, []);
        dirty.get(name)!.push(day);
      }
      for (const t of tables) {
        const days = dirty.get(t.name);
        if (!days) continue;
        console.info("Syncing", t.name);
        bytes += await copyDelta(src, dst, t, days, maxBytes - bytes);
        updated++;
      }
      if ((await databaseBytes(dst)) >= (promote ? 0.9 : 0.95) * 1024 * MIB)
        throw Error("Insufficient standby headroom");
      const after = await manifest(dst, tables);
      if (before.size !== after.size || [...before].some(([id, r]) => after.get(id)?.digest !== r.digest))
        throw Error("Standby verification failed");
      const sequences =
        await src`select sequencename,last_value::text as value from pg_sequences where schemaname='public' and last_value is not null`;
      for (const seq of sequences) {
        if (!/^\d+$/.test(seq.value)) throw Error("Invalid sequence position");
        await dst.unsafe(`alter sequence public.${ident(seq.sequencename)} restart with ${BigInt(seq.value) + 1n}`);
      }
      if (promote) {
        for (const t of tables) await dst.unsafe(`drop trigger if exists intel_write_fence on public.${ident(t.name)}`);
        await dst`update intel_recovery.state set mode='active'`;
        if (!destination.startsWith("local/"))
          await dst`insert into transfer_log(kind, bytes) values ('handover-from:' || ${origin.split("/")[0]!}::text, 0)`;
      }
      const rows = [...before.values()].reduce((n, r) => n + Number(r.n), 0);
      await dst`update intel_recovery.state set fingerprint=${fingerprint(tables, before)},verified_at=clock_timestamp(),snapshot_at=${first!.snapshot},rows_verified=${rows},copied_bytes=${bytes}`;
      return { tables: tables.length, rows, updated, bytes, snapshot: first!.snapshot };
    }),
  );
}

export async function health(source: Sql, target: Sql) {
  const origin = await identity(source);
  const primary = pressure(await databaseBytes(source));
  try {
    const destination = await identity(target);
    distinct(origin, destination);
    const [row] = await target`select mode,verified_at,snapshot_at,rows_verified from intel_recovery.state
      where origin=${origin} and destination=${destination}`;
    const backup = pressure(await databaseBytes(target));
    const stale = !row?.snapshot_at || Date.now() - row.snapshot_at.getTime() > 36 * 3600000;
    return {
      primary,
      backup,
      status: row?.mode !== "standby" ? "invalid binding" : stale ? "stale or unverified" : "verified",
      verified: row?.verified_at?.toISOString() as string | undefined,
      snapshot: row?.snapshot_at?.toISOString() as string | undefined,
      rows: Number(row?.rows_verified ?? 0),
    };
  } catch {
    return { primary, status: "unavailable or uninitialized" };
  }
}

// Archive only expendable raw files, never ledger rows. The same eligibility
// rules are applied again on the live primary immediately before clearing.
export async function archiveFiles(source: Sql, target: Sql) {
  const origin = await identity(source),
    destination = await identity(target);
  distinct(origin, destination);
  return target.begin(async (tx) => {
    const [state] = await tx`select * from intel_recovery.state where singleton for update nowait`;
    if (
      state?.origin !== origin ||
      state.destination !== destination ||
      state.mode !== "standby" ||
      !state.verified_at ||
      Date.now() - state.verified_at.getTime() > 3600000
    )
      throw Error("Archive needs a verified standby");
    await tx`insert into intel_recovery.archive(id,sha256,body,body_encoding)
      select id,sha256,body,body_encoding from source_artifacts a where body is not null
      and source_id not in ('the-odds-api-free','the-odds-api-scores')
      and first_fetched_at < now()-interval '14 days'
      and not exists(select from artifact_observations o where o.artifact_id=a.id and o.observed_at>=now()-interval '14 days')
      on conflict(id) do nothing`;
    if ((await databaseBytes(tx)) >= 0.95 * 1024 * MIB) throw Error("Archive would exhaust standby");
    const files = await tx`select a.id from source_artifacts a join intel_recovery.archive b using(id)
      where a.sha256=b.sha256 and a.body=b.body and a.body_encoding is not distinct from b.body_encoding`;
    return files.map((f) => String(f.id));
  });
}

// Planned cutover only. Never infer that an unreachable primary is fenced.
// A failed final copy deliberately leaves the old writer blocked. Retry the
// same operation after fixing the problem, before changing any client URLs.
export async function handover(source: Sql, target: Sql) {
  const report = await health(source, target);
  if (report.status !== "verified" || !report.backup || report.backup.percent >= 90)
    throw Error("Handover requires a recently verified standby with headroom");
  const origin = await identity(source),
    destination = await identity(target);
  if (!(await source`select to_regnamespace('intel_recovery') as recovery`)[0]!.recovery) {
    await bindStandby(source, destination, "active");
  }
  await source.begin(async (tx) => {
    await tx`set local lock_timeout='5s'`;
    const [binding] = await tx`select * from intel_recovery.state where singleton for update nowait`;
    if (
      binding?.origin !== destination ||
      binding.destination !== origin ||
      (binding.mode === "standby" && binding.verified_at)
    )
      throw Error("Unexpected primary binding");
    const tables = await catalog(tx);
    await tx.unsafe(`lock table ${tables.map((t) => "public." + ident(t.name)).join(",")} in access exclusive mode`);
    await tx`create or replace function intel_recovery.reject_write() returns trigger language plpgsql as $$
      begin raise exception 'Writes fenced for database handover'; end $$`;
    for (const t of tables) {
      await tx.unsafe(`create or replace trigger intel_write_fence before insert or update or delete or truncate
        on public.${ident(t.name)} for each statement execute function intel_recovery.reject_write()`);
    }
    await tx`update intel_recovery.state set mode='fenced',verified_at=null,snapshot_at=null`;
  });
  const result = await replicate(source, target, 180 * MIB, true);
  await source`update intel_recovery.state set mode='standby' where mode='fenced'`;
  return result;
}

// This check does not need a live source. Emergency activation additionally
// requires external isolation of the old writer and explicit snapshot acceptance.
export async function verifyOffline(target: Sql, isolated?: { project: string; snapshot: string }) {
  const destination = await identity(target);
  return target.begin(isolated ? "read write" : "isolation level repeatable read read only", async (tx) => {
    await tx`set local timezone='UTC'`;
    await tx`set local datestyle='ISO, MDY'`;
    await tx`set local lock_timeout='5s'`;
    const [state] =
      await tx`select * from intel_recovery.state where singleton ${isolated ? tx`for update nowait` : tx``}`;
    if (state?.mode !== "standby" || state.destination !== destination || !state.fingerprint || !state.snapshot_at)
      throw Error("Missing verified recovery point");
    const tables = await catalog(tx);
    if (isolated) await tx.unsafe(`lock table ${tables.map((t) => "public." + ident(t.name)).join(",")} in share mode`);
    if (fingerprint(tables, await manifest(tx, tables)) !== state.fingerprint)
      throw Error("Standby contents have changed");
    const snapshot = state.snapshot_at.toISOString();
    if (isolated) {
      if (
        isolated.project !== state.origin.split("/")[0] ||
        isolated.snapshot !== snapshot ||
        Date.now() - state.snapshot_at.getTime() > 36 * 3600000 ||
        (await databaseBytes(tx)) >= 0.9 * 1024 * MIB
      )
        throw Error("Emergency activation refused. Check isolation, snapshot age and space.");
      for (const t of tables) await tx.unsafe(`drop trigger if exists intel_write_fence on public.${ident(t.name)}`);
      await tx`update intel_recovery.state set mode='active'`;
      if (!destination.startsWith("local/"))
        await tx`insert into transfer_log(kind, bytes) values ('handover-from:' || ${state.origin.split("/")[0]!}::text, 0)`;
    }
    return { snapshot, rows: Number(state.rows_verified), activated: Boolean(isolated) };
  });
}
