import { writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";

import { assertSeparateDatabases, requireEnv } from "./config.js";
import { verifyLedger, writeBaseline } from "./audit/ledger.js";
import { auditPaperStudy } from "./audit/paper.js";
import { exportBenchmark, loadBenchmark, renderBenchmark } from "./benchmark/market.js";
import { registerMarketInfo } from "./benchmark/protocol.js";
import { renderPicksPage } from "./dashboard/page.js";
import { prepareForecasts, publishDashboard } from "./dashboard/publish.js";
import { notifyScoreVane } from "./dashboard/site.js";
import { exportPlacedBets } from "./dashboard/bets.js";
import { fetchBooks, loadBooks } from "./dashboard/books.js";
import { fetchBroadcasters } from "./dashboard/broadcasters.js";
import { fetchCoaches } from "./dashboard/coaches.js";
import { fetchExchanges, loadExchanges } from "./dashboard/exchanges.js";
import { loadMyBets } from "./dashboard/mybets.js";
import { booksUsed, emptyLedger, exportBettorSettings, loadBettorSettings, loadLedger, loadResults, loadViews, runBettors, saveLedger, settleBettors } from "./dashboard/bettors.js";
import { runValueLog } from "./dashboard/value.js";
import { loadPress } from "./dashboard/press.js";
import { loadAnalyst } from "./dashboard/analyst.js";
import { REVIEW_PATH, WEEKLY_PATH, loadReview, loadWeekly } from "./dashboard/weekly.js";
import { activateViewer } from "./dashboard/viewer.js";
import { serveDashboard } from "./dashboard/server.js";
import { assertReadOnly, connect } from "./db/client.js";
import { meterDatabase, meteredBytes } from "./db/meter.js";
import { resolveAccess } from "./db/target.js";
import { migrate } from "./db/migrate.js";
import { runIngest, verifyReplay } from "./ingest/pipeline.js";
import { pruneStorage } from "./db/prune.js";
import { buildCoverage, renderCoverage } from "./reports/coverage.js";
import { sourceHealth } from "./reports/status.js";
import { assertUse, type Purpose } from "./registry/sources.js";
import { syncRegistry } from "./registry/sync.js";
import { resolveTeams } from "./resolve/teams.js";
import { LeagueCredContractAdapter } from "./sources/leaguecred/contract.js";
import { OpenfootballAdapter } from "./sources/openfootball/adapter.js";
import { FIRST_SEASON, OpenLigaDbAdapter } from "./sources/openligadb/adapter.js";
import { GdeltGkgAdapter } from "./sources/gdelt/adapter.js";
import { FootballTxtAdapter } from "./sources/footballtxt/adapter.js";
import { WikipediaResultsAdapter } from "./sources/wikipedia/adapter.js";
import { WikidataClubsAdapter, WikidataSquadsAdapter, resolveWikidataClubs } from "./sources/wikidata/adapter.js";
import { readFile as readFileAsync } from "node:fs/promises";
import { evaluate, type GoldRow } from "./news/evaluate.js";
import { prepareCatalogue } from "./news/extract.js";
import { extractNews, loadCatalogue } from "./news/run.js";
import { collect } from "./collector/collect.js";
import { dailySteps } from "./collector/steps.js";
import { exportDataset, type DatasetName } from "./export/dataset.js";
import { exportDevelopment, unsealHoldout } from "./export/modeling.js";
import { recordRun } from "./export/predictions.js";
import { exportForward } from "./forward/export.js";
import { recordForward } from "./forward/record.js";
import { forwardReport, renderForward } from "./forward/report.js";
import { settleForward } from "./forward/settle.js";
import { decidePaperBets, registerStudy, settlePaperBets } from "./paper/run.js";
import { paperReport, renderPaper } from "./paper/report.js";
import { applyOperationalPause } from "./paper/status.js";
import { logTransfer, monthlyBudget, recordWire, sampleNeon, transferBreakdown } from "./reports/budget.js";
import { crossCheckRecent } from "./reports/crosscheck.js";
import { verifyBackup } from "./reports/backup.js";
import { writeExport } from "./sources/leaguecred/export.js";
import { archiveFiles, pressure } from "./db/standby.js";
import { recordUsage, databaseBytes } from "./reports/usage.js";
import { stateSummary } from "./reports/summary.js";
import { auditAliases } from "./reports/aliases.js";
import { auditSeasons, crossCheckBundesliga } from "./reports/history.js";

const rawArguments = process.argv.slice(2);
const production = rawArguments.includes("--production");
const [command, ...args] = rawArguments.filter((argument) => argument !== "--production");

const USAGE = `Commands:
  migrate                      apply this project's migrations
  registry:sync                record source definitions
  collect                      run every daily step, resuming from what is on record
  summary                      print a state record for the run summary
  usage                        record storage, requests, and run time
  export:leaguecred [dir]      write a verified one-way LeagueCred export
  export:dataset <name> <purpose> [path]  export through the rights boundary
  ingest:leaguecred            snapshot identities through the read contract
  ingest:openfootball [ref]    ingest a commit (default master); run older refs first
  ingest:openligadb [year|--all]  ingest Bundesliga seasons for cross-checking
  ingest:wikidata              refresh club identities and candidate player links
  ingest:gdelt [max | from until]  collect headlines from the cursor, or backfill a range
  extract:news                 turn new headlines into attributed claims
  export:modeling [dir]        export pre-holdout results for model development
  holdout:unseal <hash> <ref> <why>  open the holdout once for a frozen config
  forward:export [dir]         write today's data for the frozen models, behind the freshness gate
  forward:record [dir]         store forward predictions; the first per match stands
  forward:settle               score finished forward predictions, without changing them
  forward:report               forward validation summary
  backup:verify [kind]         compare this database with a restored copy
  backup:count <kind>          count verified backups of a kind
  transfer:log <kind> <bytes>  record outbound data against the free-tier limit
  transfer:report              this month's database transfer by operation
  dashboard [port]             private read-only page on this machine, port 4310 by default
  dashboard:prepare            prepare the pre-match model snapshot without publishing
  dashboard:publish            save the rendered page for LeagueCred's admin view
  bets:export [file]           bets saved from Build a slip, for research/clv.py (research/out/placed.json)
  books:fetch [file]           BetMGM, DraftKings and FanDuel prices for Build a slip (research/out/books.json)
  exchanges:fetch [file]       Kalshi and Polymarket US game prices, public data (research/out/exchanges.json)
  broadcasters:fetch [file]    Who shows each league by country, from Wikipedia (research/out/broadcasters.json)
  coaches:fetch [file]         Current head coaches from Wikidata (research/out/coaches.json)
  bettors:run [file]                 settle the paper bettors' bets and place today's, at BetMGM's price, else the next book's (research/bettors/ledger.json)
  bettors:settle [file]              settle the paper bettors' finished bets without placing any (the midday refreshes)
  bettors:settings [file]      the owner's newest stake and payout rules for the paper bettors (research/out/bettor_settings.json)
  value:log [file]                   log today's value bets (a price above Pinnacle's fair chance) for research/value.py
  picks:preview [in] [out] [review]  render Picks, Build a slip and My bets from research/out, no database
  viewer:activate <file>       set LeagueCred's read login password; writes its URL to <file>, never the screen
  budget                       free-tier use this month
  paper:register [ref]         register the paper study, once; its rules cannot change
  paper:decide                 make each match's one paper decision
  paper:settle                 settle paper bets on results
  paper:report                 study coverage, results, and quotas
  audit:recent                 compare recent results across independent feeds
  record:holdout               store holdout results and predictions, immutably
  eval:news [--snapshot]       score the extractor on the blind labelled set
  audit:aliases                look for evidence a team mapping is wrong
  audit:history                check seasons and compare Bundesliga history
  resolve:teams                map provider team names to LeagueCred teams
  replay:verify                re-parse stored bytes and compare with stored rows
  storage:prune                empty downloaded files unused for 14 days (not the Odds API's) and compact
  status                       freshness, last run, spend; exits 1 if stale
  report [path]                write the coverage report
  gate <source> <purpose>      check a use; exits 1 if refused`;

async function main() {
  if (command === "value:log") {
    const result = runValueLog(loadWeekly(), loadBooks(), loadExchanges(), args[0]);
    console.info(`Value bets: ${result.seen} found now, ${result.added} new, ${result.total} in the log.`);
    return;
  }
  if (command === "bettors:settle") {
    const ledger = loadLedger(args[0]);
    if (!ledger) { console.info("No paper bettors' ledger yet; nothing to settle."); return; }
    const settled = settleBettors(ledger, loadResults());
    saveLedger(ledger, args[0]);
    console.info(`Paper bettors: ${settled} bet${settled === 1 ? "" : "s"} settled, none placed (only the daily run bets).`);
    return;
  }
  if (command === "bettors:run") {
    const ledger = loadLedger(args[0]) ?? emptyLedger();
    const r = runBettors(ledger, loadWeekly()?.board ?? null, loadBooks(), loadResults(), new Date(), loadBettorSettings(), loadViews());
    saveLedger(ledger, args[0]);
    const open = ledger.tickets.filter((t) => t.status === "open").length;
    const used = Object.entries(booksUsed(ledger)).map(([b, n]) => `${b} ${n}`).join(", ");
    console.info(`Paper bettors ${r.day}: ${r.settled} settled, ${r.placed} placed${r.bet ? "" : " (no bets: already bet today, or no board)"}; ${open} open${used ? `; legs by book so far: ${used}` : ""}.`);
    return;
  }
  if (command === "picks:preview") {
    const [input, output] = [args[0] ?? WEEKLY_PATH, args[1] ?? "picks-preview.html"];
    writeFileSync(output, renderPicksPage(loadWeekly(input), loadReview(args[2] ?? REVIEW_PATH), null, loadMyBets(), loadBooks(), loadExchanges(), loadPress(), loadAnalyst()));
    console.info(`Wrote ${output} from ${input}.`);
    return;
  }
  if (command === "gate") {
    assertUse(args[0] ?? "", args[1] as Purpose);
    console.info(`${args[0]} is permitted for ${args[1]}.`);
    return;
  }

  const access = resolveAccess(requireEnv("INTEL_DATABASE_URL"), process.env, { production });
  if (access.readOnly) console.error(`Read-only: ${access.reason}. Writing needs --production and INTEL_PRODUCTION_CONFIRM.`);
  const metered = process.env.INTEL_METER_WIRE === "1";
  if (metered) meterDatabase(access.url);
  // The dashboard only ever reads, whichever database it is pointed at.
  const readOnly = access.readOnly || command === "dashboard";
  const sql = connect(access.url, { readOnly });
  if (readOnly) await assertReadOnly(sql);
  try {
    if (!readOnly && /^(dashboard:publish|usage|market:register|ingest:.*|extract:news|eval:news|resolve:teams)$/.test(command ?? "")) {
      const level = pressure(await databaseBytes(sql));
      if (["handover", "essential only"].includes(level.stage)) throw Error("Storage critical. Paused " + command);
    }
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
      case "ingest:openligadb": {
        const year = new Date().getUTCFullYear();
        const seasons = args[0] === "--all" ? Array.from({ length: year - FIRST_SEASON + 1 }, (_, index) => FIRST_SEASON + index) : [Number(args[0] ?? year)];
        report(await runIngest(sql, new OpenLigaDbAdapter(seasons, ["bl1", "pl", "la1"])));
        break;
      }
      case "ingest:wikidata":
        report(await runIngest(sql, new WikidataClubsAdapter()));
        console.info(await resolveWikidataClubs(sql));
        report(await runIngest(sql, new WikidataSquadsAdapter()));
        break;
      case "ingest:gdelt":
        report(await runIngest(sql, new GdeltGkgAdapter(args[1] ? { from: new Date(args[0]!), until: new Date(args[1]) , maxWindows: 400 } : args[0] ? { maxWindows: Number(args[0]) } : {})));
        break;
      case "extract:news":
        console.info(await extractNews(sql));
        break;
      case "collect": {
        const contractUrl = process.env.LEAGUECRED_CONTRACT_URL?.trim() || undefined;
        if (contractUrl) assertSeparateDatabases(requireEnv("INTEL_DATABASE_URL"), contractUrl);
        const storageLimitMb = process.env.INTEL_STORAGE_LIMIT_MB ? Number(process.env.INTEL_STORAGE_LIMIT_MB) : undefined;
        const outcome = await collect(sql, dailySteps(sql, { contractUrl, exportFile: process.env.LEAGUECRED_EXPORT_FILE?.trim() || undefined, oddsApiKey: process.env.ODDS_API_KEY?.trim() || undefined }), { storageLimitMb });
        console.info(JSON.stringify(outcome, null, 1));
        if (!outcome.ok) process.exitCode = 1;
        break;
      }
      case "summary":
        console.info(await stateSummary(sql));
        break;
      case "usage":
        console.info(await recordUsage(sql));
        break;
      case "export:leaguecred": {
        const contractUrl = requireEnv("LEAGUECRED_CONTRACT_URL");
        assertSeparateDatabases(requireEnv("INTEL_DATABASE_URL"), contractUrl);
        console.info(await writeExport(contractUrl, args[0] ?? "exports"));
        break;
      }
      case "export:dataset": {
        const [dataset, purpose, path] = args;
        const result = await exportDataset(sql, { dataset: dataset as DatasetName, purpose: purpose as Purpose, asOf: new Date(), mode: "historical_replay" });
        console.info(result.manifest);
        if (path) await writeFile(path, JSON.stringify(result, null, 1));
        break;
      }
      case "export:modeling":
        console.info(await exportDevelopment(sql, args[0] ?? "exports/modeling"));
        break;
      case "holdout:unseal": {
        const [configHash, codeRef, purpose] = args;
        console.info(await unsealHoldout(sql, { configHash: configHash ?? "", codeRef: codeRef ?? "", purpose: purpose ?? "", directory: "exports/modeling" }));
        break;
      }
      case "backup:verify":
        {
          const outcome = await verifyBackup(sql, requireEnv("RESTORED_DATABASE_URL"), args[0] ?? "manual");
          console.info(outcome);
          if (!outcome.matched) process.exitCode = 1;
        }
        break;
      case "backup:count": {
        const [row] = await sql<{ count: string }[]>`select count(*) from backup_checks where kind = ${args[0] ?? ""} and matched`;
        console.info(row?.count ?? "0");
        break;
      }
      case "transfer:log":
        await logTransfer(sql, args[0] ?? "other", Number(args[1] ?? 0));
        break;
      case "budget":
        console.info(await monthlyBudget(sql));
        break;
      case "dashboard":
        await serveDashboard(sql, "research/baselines/m5-ledger.json", args[0] ? Number(args[0]) : undefined);
        break;
      case "storage:prune":
        if (await databaseBytes(sql) >= 0.8 * 1024 * 1048576) {
          const backupAccess = resolveAccess(requireEnv("DATABASE_BACKUP_URL"), {
            ...process.env, INTEL_PRODUCTION_CONFIRM: process.env.INTEL_CONFIRM_BACKUP,
          }, { production });
          if (readOnly || backupAccess.readOnly) throw Error("Archiving requires write access to both databases");
          const standby = connect(backupAccess.url);
          try {
            console.info(await pruneStorage(sql, await archiveFiles(sql, standby)));
          } finally { await standby.end(); }
        } else console.info(await pruneStorage(sql));
        break;
      case "dashboard:prepare":
        await prepareForecasts(sql);
        break;
      case "dashboard:publish": {
        const published = await publishDashboard(sql, "research/baselines/m5-ledger.json");
        console.info(published);
        // The private page is saved either way; the public site's parts are reported, not fatal.
        if ("error" in published.site) console.warn(`::warning::The public site's parts were not saved: ${published.site.error}`);
        else {
          const told = await notifyScoreVane();
          if (told === "ok" || told.startsWith("skipped")) console.info(`ScoreVane: ${told}`);
          else console.warn(`::warning::${told}; its tabs move to this run within 15 minutes anyway.`);
        }
        break;
      }
      case "viewer:activate":
        if (!args[0]) throw new Error("Name a file for the connection string.");
        console.info(await activateViewer(sql, access.url, args[0]));
        break;
      case "transfer:report":
        if (!readOnly) await sampleNeon(sql);
        console.info(await transferBreakdown(sql));
        break;
      case "paper:register":
        console.info(await registerStudy(sql, args[0] ?? process.env.GITHUB_SHA ?? "local"));
        break;
      case "paper:decide":
        await applyOperationalPause(sql);
        console.info(await decidePaperBets(sql));
        break;
      case "paper:settle":
        console.info(await settlePaperBets(sql));
        break;
      case "paper:report":
        console.info(renderPaper(await paperReport(sql)));
        break;
      case "forward:export":
        console.info(await exportForward(sql, args[0] ?? "exports/forward"));
        break;
      case "forward:record":
        console.info(await recordForward(sql, args[0] ?? "exports/forward"));
        break;
      case "forward:settle":
        console.info(await settleForward(sql));
        break;
      case "forward:report":
        console.info(renderForward(await forwardReport(sql)));
        break;
      case "verify:ledger":
        console.info(await verifyLedger(sql, "research/baselines/m5-ledger.json", { probe: !access.readOnly }));
        break;
      case "ledger:baseline":
        await writeBaseline(sql, "research/baselines/m5-ledger.json");
        break;
      case "market:register":
        console.info(await registerMarketInfo(sql, args[0] ?? "unknown"));
        break;
      case "benchmark:report":
        console.info(renderBenchmark(await loadBenchmark(sql)));
        break;
      case "bets:export":
        console.info(await exportPlacedBets(sql, args[0]));
        break;
      case "bettors:settings":
        console.info(await exportBettorSettings(sql, args[0]));
        break;
      case "exchanges:fetch": {
        const ex = await fetchExchanges(sql, { board: loadWeekly()?.board ?? null, path: args[0] });
        console.info(`Exchanges: ${ex.kalshi.length} Kalshi and ${ex.polymarket.length} Polymarket US games${ex.faults.length ? `; ${ex.faults.length} failed: ${ex.faults.slice(0, 3).join(" | ")}` : ""}`);
        break;
      }
      case "broadcasters:fetch": {
        const b = await fetchBroadcasters(sql, { path: args[0] });
        console.info(`Broadcasters: ${Object.entries(b.leagues).map(([code, c]) => `${code} ${c.countries.length}`).join(", ") || "none"}${b.faults.length ? `; ${b.faults.length} failed: ${b.faults.join(" | ")}` : ""}`);
        break;
      }
      case "coaches:fetch": {
        const c = await fetchCoaches(sql, { path: args[0] });
        console.info(`Coaches: ${c.clubs.length} clubs${c.faults.length ? `; failed: ${c.faults.join(" | ")}` : ""}`);
        break;
      }
      case "books:fetch": {
        const books = await fetchBooks(sql, { apiKey: process.env.ODDS_API_KEY?.trim() || undefined, board: loadWeekly()?.board ?? null, path: args[0] });
        const events = (p: Record<string, { events: unknown[] }>) => Object.values(p).reduce((n, v) => n + v.events.length, 0);
        console.info(`Other books: ${events(books.soccer)} soccer and ${events(books.sports)} American events; ${books.credits ? `${books.credits.spent} of ${books.credits.allowance} credits spent today` : "no credits"}${books.note ? `. ${books.note}` : ""}`);
        break;
      }
      case "benchmark:export":
        console.info(await exportBenchmark(sql, args[0] ?? "exports/benchmark"));
        break;
      case "audit:paper":
        console.info(await auditPaperStudy(sql, args[0] ?? "exports/audit"));
        break;
      case "audit:recent":
        console.info(JSON.stringify(await crossCheckRecent(sql), null, 1));
        break;
      case "record:holdout":
        console.info(await recordRun(sql, { resultsPath: "research/results/holdout.json", predictionsPath: "exports/modeling/holdout-predictions.jsonl", frozenPath: "research/frozen_config.json", scope: "holdout" }));
        break;
      case "eval:news": {
        const catalogue = await loadCatalogue(sql);
        if (args[0] === "--snapshot") {
          // Names only, with stable ids, so the regression test needs no database.
          const portable = {
            teams: catalogue.teams.map((team) => ({ ...team, teamId: team.names[0]! })).sort((a, b) => a.teamId.localeCompare(b.teamId)),
            players: [...catalogue.players].sort((a, b) => a.playerId.localeCompare(b.playerId)).map((player) => ({
              ...player, teamIds: player.teamIds.map((id) => catalogue.teams.find((team) => team.teamId === id)?.names[0] ?? id),
            })),
          };
          await writeFile("tests/fixtures/news-catalogue.json", JSON.stringify(portable));
        }
        const file = args.find((arg) => arg.endsWith(".json")) ?? "tests/fixtures/news-golden.json";
        const golden = JSON.parse(await readFileAsync(file, "utf8")) as { rows: GoldRow[] };
        console.info(JSON.stringify(evaluate(golden.rows, prepareCatalogue(catalogue)), null, 1));
        break;
      }
      case "audit:aliases":
        console.info(JSON.stringify(await auditAliases(sql), null, 1));
        break;
      case "audit:history": {
        console.info(JSON.stringify({ seasons: await auditSeasons(sql), bundesliga: await crossCheckBundesliga(sql) }, null, 1));
        break;
      }
      case "resolve:teams":
        console.info(await resolveTeams(sql));
        break;
      case "replay:verify": {
        for (const adapter of [new OpenfootballAdapter("master"), new OpenLigaDbAdapter([]), new LeagueCredContractAdapter(""), new GdeltGkgAdapter(), new WikipediaResultsAdapter(), new FootballTxtAdapter([])]) {
          const result = await verifyReplay(sql, adapter);
          console.info(adapter.source.sourceId, result, result.emptied ? `(${result.emptied} files emptied after 14 days unused, not replayed)` : "");
          if (result.mismatched > 0) process.exitCode = 1;
        }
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
    if (metered) {
      const wire = meteredBytes();
      console.error(`Wire: ${command} received ${wire.received} bytes, sent ${wire.sent}.`);
      // A meter must never turn a finished command into a failed one.
      if (!readOnly) await recordWire(sql, command ?? "none", wire).catch((error: unknown) => console.error("Wire not recorded:", error));
    }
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
