import { spawn } from "node:child_process";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import postgres from "postgres";
import { endpointId, resolveAccess } from "../src/db/target.js";
import { verifyOffline, handover, bindStandby, distinct, identity, syncStandby, pressure } from "../src/db/standby.js";
import { meterDatabase, meteredBytes } from "../src/db/meter.js";
import { monthlyBudget, recordWire, LIMITS } from "../src/reports/budget.js";
import { databaseBytes } from "../src/reports/usage.js";

function direct(value: string) {
  const url = new URL(value);
  url.hostname = url.hostname.replace("-pooler.", ".");
  url.searchParams.delete("channel_binding");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) url.searchParams.set("sslmode", "require");
  return url;
}

async function restore(url: URL, path: string) {
  const child = spawn("psql", ["-X", "-q", "-1", "-v", "ON_ERROR_STOP=1", "-f", "-"], {
    stdio: ["pipe", "ignore", "pipe"],
    env: {
      PATH: process.env.PATH,
      PGHOST: url.hostname,
      PGPORT: url.port || "5432",
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
      PGSSLMODE: url.searchParams.get("sslmode") ?? "prefer",
    },
  });
  let diagnostic = "";
  child.stderr.on("data", (chunk) => {
    diagnostic ||= String(chunk).match(/psql:[^:]+:[0-9]+: ERROR:  [A-Z0-9]{5}/)?.[0] ?? "";
  });
  async function* dump() {
    yield `\\set VERBOSITY verbose\ndo $$ begin
      if exists(select from pg_class where relnamespace='public'::regnamespace) then raise exception 'Target not empty'; end if;
      if not exists(select from pg_roles where rolname='intel_consumer') then create role intel_consumer nologin; end if;
      if not exists(select from pg_roles where rolname='scorevane_viewer') then create role scorevane_viewer nologin; end if;
      if not exists(select from pg_roles where rolname='leaguecred_viewer') then create role leaguecred_viewer nologin; end if;
    end $$;\n`;
    const input = createReadStream(path);
    const unzip = createGunzip();
    input.on("error", (error) => unzip.destroy(error));
    yield* input.pipe(unzip);
    yield "\nset search_path=public;\n" + (await readFile("scripts/restore-grants.sql", "utf8"));
    yield `grant usage on schema public to leaguecred_viewer;
      grant select on dashboard_snapshots to leaguecred_viewer;
      grant insert on placed_bets,bettor_settings to leaguecred_viewer;
      do $$ begin
        if to_regclass('public.site_sections') is not null then
          grant usage on schema public to scorevane_viewer;
          grant select on site_sections to scorevane_viewer;
        end if;
      end $$;\n`;
  }
  const [[code]] = await Promise.all([once(child, "close"), pipeline(dump(), child.stdin)]);
  if (code !== 0) throw Error("Seed restore failed " + diagnostic);
}

async function run() {
  const [op, path] = process.argv.slice(2);
  const a = direct(process.env.INTEL_DATABASE_URL!);
  const b = direct(process.env.DATABASE_BACKUP_URL!);
  const access = resolveAccess(b.href, process.env, { production: process.argv.includes("--production") });
  if (!["status", "verify"].includes(op ?? "") && access.readOnly) throw Error("Standby write authorization missing");
  const options = { max: 1, prepare: false, connect_timeout: 12, onnotice: () => {} };
  const metered = op === "sync" && process.env.GITHUB_ACTIONS === "true";
  if (metered) meterDatabase(a.href, true);
  const source = postgres(a.href, options),
    target = postgres(b.href, options);
  try {
    if (op === "verify") {
      console.log(await verifyOffline(target));
      return;
    }
    if (op === "emergency") {
      const project = process.env.INTEL_ISOLATED_PROJECT;
      if (
        process.env.GITHUB_ACTIONS ||
        !process.argv.includes("--primary-isolated") ||
        !process.argv.includes("--production") ||
        !project ||
        !path ||
        a.hostname === b.hostname
      )
        throw Error("Emergency activation requires confirmed external isolation");
      if (
        await identity(source).then(
          () => true,
          () => false,
        )
      )
        throw Error("Primary still reachable. Use a planned handover.");
      console.log(await verifyOffline(target, { project, snapshot: path }));
      return;
    }
    const [origin, destination] = await Promise.all([identity(source), identity(target)]);
    distinct(origin, destination);
    if (op === "init" && path?.endsWith(".gz")) {
      if (
        (
          await target`select from pg_class where relnamespace='public'::regnamespace or to_regnamespace('intel_recovery') is not null limit 1`
        ).length
      )
        throw Error("Target not empty");
      await restore(b, path);
      await bindStandby(target, origin);
      console.log("Seed restored and bound. Run sync before treating it as a recovery point.");
    } else if (op === "sync") {
      const level = pressure(await databaseBytes(source));
      if (level.stage !== "normal") console.warn(`::warning::Primary storage ${level.percent}% — ${level.stage}`);
      let allowance = Number(process.env.STANDBY_COPY_MIB ?? 180);
      if (metered) {
        const { transferMb } = await monthlyBudget(source);
        // Reserve room for manifests, protocol overhead and core application traffic.
        allowance = Math.min(allowance, LIMITS.transferMb - transferMb - 256);
        if (allowance <= 0) throw Error("Insufficient estimated transfer allowance for standby sync");
      }
      const secondary = pressure(await databaseBytes(target));
      if (secondary.stage !== "normal") console.warn(`::warning::Standby storage ${secondary.percent}%`);
      console.log(await syncStandby(source, target, allowance * 1048576));
      if (level.stage === "handover") throw Error("Critical storage. Pause writers and review handover now.");
    } else if (op === "handover") {
      if (
        process.env.GITHUB_ACTIONS ||
        !process.argv.includes("--writers-stopped") ||
        !process.argv.includes("--production") ||
        process.env.INTEL_CONFIRM_PRIMARY !== endpointId(a.href)
      )
        throw Error("Handover requires explicit endpoint confirmations and stopped writers");
      console.log(await handover(source, target));
    } else if (op === "status") {
      const [row] =
        await target`select mode,verified_at,snapshot_at,rows_verified,copied_bytes from intel_recovery.state
        where origin=${origin} and destination=${destination}`;
      console.log({
        primary: pressure(await databaseBytes(source)),
        backup: pressure(await databaseBytes(target)),
        state: row,
      });
      if (!row) throw Error("Invalid binding");
    } else throw Error("Expected init <dump.sql.gz>, sync, status, verify, handover or emergency");
  } finally {
    if (metered)
      await recordWire(source, "standby", meteredBytes()).catch(() =>
        console.warn("::warning::Standby transfer could not be recorded"),
      );
    await Promise.all([source.end({ timeout: 3 }), target.end({ timeout: 3 })]);
  }
}
run().catch((e: unknown) => {
  console.error(
    "Recovery operation failed",
    e instanceof Error && e.constructor === Error
      ? e.message
      : ((e as { code?: string }).code ?? "connection or configuration error"),
  );
  process.exitCode = 1;
});
