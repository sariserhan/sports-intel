import { writeFile } from "node:fs/promises";

import { assertSeparateDatabases, requireEnv } from "./config.js";
import { connect } from "./db/client.js";
import { migrate } from "./db/migrate.js";
import { runIngest, verifyReplay } from "./ingest/pipeline.js";
import { buildCoverage, renderCoverage } from "./reports/coverage.js";
import { sourceHealth } from "./reports/status.js";
import { assertUse, type Purpose } from "./registry/sources.js";
import { syncRegistry } from "./registry/sync.js";
import { resolveTeams } from "./resolve/teams.js";
import { LeagueCredContractAdapter } from "./sources/leaguecred/contract.js";
import { OpenfootballAdapter } from "./sources/openfootball/adapter.js";

const [command, ...args] = process.argv.slice(2);

const USAGE = `Commands:
  migrate                      apply this project's migrations
  registry:sync                record source definitions
  ingest:leaguecred            snapshot identities through the read contract
  ingest:openfootball [ref]    ingest a commit (default master); run older refs first
  resolve:teams                map provider team names to LeagueCred teams
  replay:verify [ref]          re-parse stored bytes and compare with stored rows
  status                       freshness, last run, spend; exits 1 if stale
  report [path]                write the coverage report
  gate <source> <purpose>      check a use; exits 1 if refused`;

async function main() {
  if (command === "gate") {
    assertUse(args[0] ?? "", args[1] as Purpose);
    console.info(`${args[0]} is permitted for ${args[1]}.`);
    return;
  }

  const sql = connect(requireEnv("INTEL_DATABASE_URL"));
  try {
    switch (command) {
      case "migrate":
        console.info("Applied:", await migrate(sql));
        break;
      case "registry:sync":
        console.info(await syncRegistry(sql));
        break;
      case "ingest:leaguecred": {
        const contractUrl = requireEnv("LEAGUECRED_CONTRACT_URL");
        assertSeparateDatabases(requireEnv("INTEL_DATABASE_URL"), contractUrl);
        report(await runIngest(sql, new LeagueCredContractAdapter(contractUrl)));
        break;
      }
      case "ingest:openfootball":
        report(await runIngest(sql, new OpenfootballAdapter(args[0] ?? "master")));
        break;
      case "resolve:teams":
        console.info(await resolveTeams(sql));
        break;
      case "replay:verify": {
        const openfootball = await verifyReplay(sql, new OpenfootballAdapter(args[0] ?? "master"));
        console.info(openfootball);
        if (openfootball.mismatched > 0) process.exitCode = 1;
        break;
      }
      case "status": {
        const health = await sourceHealth(sql);
        console.table(health.map((row) => ({ ...row, ageHours: row.ageHours?.toFixed(0) })));
        if (health.some((row) => row.stale || row.lastStatus !== "succeeded")) process.exitCode = 1;
        break;
      }
      case "report": {
        const path = args[0] ?? "docs/COVERAGE.md";
        await writeFile(path, renderCoverage(await buildCoverage(sql)));
        console.info(`Wrote ${path}.`);
        break;
      }
      default:
        console.info(USAGE);
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

function report(result: Awaited<ReturnType<typeof runIngest>>) {
  console.info(result.status, result.counts);
  if (result.status === "failed") process.exitCode = 1;
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
