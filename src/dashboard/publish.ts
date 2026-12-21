import { prepareValue, recordValue } from "./value-v2.js";
import { loadV5 } from "./v5.js";
import { privateCache } from "../db/transfer-cache.js";
import { writeFileSync } from "node:fs";
import { loadVersions } from "./versions.js";
import { loadV4 } from "./v4.js";
import { v3Input } from "./v3-input.js";
import { loadLedger } from "./bettors.js";
import { gunzipSync, gzipSync } from "node:zlib";

import type { Sql } from "postgres";

import { loadBenchmark } from "../benchmark/market.js";
import { loadDashboard, loadForecastInputs, loadRuns, type Prepared } from "./data.js";
import { renderDashboard } from "./page.js";
import { loadReview, loadWeekly } from "./weekly.js";
import { loadBooks } from "./books.js";
import { loadBroadcasters } from "./broadcasters.js";
import { loadCoaches } from "./coaches.js";
import { loadExchanges } from "./exchanges.js";
import { loadMyBets } from "./mybets.js";
import { loadUsPredictions } from "./us-predictions.js";
import { loadFootballPredictions } from "./football-predictions.js";
import { loadValueRecord } from "./value.js";
import { loadPress } from "./press.js";
import { loadAnalyst, loadUsAnalyst } from "./analyst.js";
import {loadOutlook} from "./outlook.js";
import { publishSite, SCOREVANE_ACTIONS } from "./site.js";

// Scoped to one runner attempt. This file is never uploaded to the shared cache.
function preparedCache() {
  const run = process.env.GITHUB_RUN_ID;
  if (!run || !process.env.GITHUB_RUN_ATTEMPT) return;
  return privateCache<Prepared & { at: number }>(`prepared-${run}-${process.env.GITHUB_RUN_ATTEMPT}`, process.env.INTEL_CACHE_KEY, process.env.RUNNER_TEMP || "exports");
}

/** Produce model input without publishing a partial run or revalidating ScoreVane. */
export async function prepareForecasts(sql: Sql, output = "research/out/v3-input.json") {
  const benchmark = await loadBenchmark(sql);
  const predictions = await loadForecastInputs(sql, benchmark.rows);
  const snapshot = v3Input(predictions, loadAnalyst(), new Date());
  writeFileSync(output, JSON.stringify(snapshot));
  try { preparedCache()?.write({ at: Date.now(), benchmark, inputs: predictions }); } catch { console.warn("Publisher will reload forecast inputs."); }
}

/** Saves the rendered page for LeagueCred's admin view, which shows the newest, and deletes copies older
 * than 2 days (migration 0022 allows only that). It touches nothing else.
 * The page is stored gzipped (migration 0019), so publishing, viewing and backing it up move a tenth of it. */
export async function publishDashboard(sql: Sql, baselinePath: string, runsLoader = loadRuns) {
  const prepared = preparedCache()?.read();
  const age = prepared ? Date.now() - prepared.at : Infinity;
  const data = await loadDashboard(sql, baselinePath, runsLoader, age >= 0 && age < 15 * 60_000 ? prepared : undefined);
  const analyst = loadAnalyst();
  const v4 = loadV4(data);
  const recordVersions = loadVersions(v4,data);
  const v5 = loadV5(data,v4);
  const weekly = loadWeekly(), books = loadBooks(), exchanges = loadExchanges();
  const html = renderDashboard(data, { v5, v4, snapshot: true, runAction: "/admin/sports-intel/run", liveAction: "/admin/sports-intel/live", scoresAction: "/admin/sports-intel/scores", matchesAction: "/admin/sports-intel/matches", matchAction: "/admin/sports-intel/match", newsAction: "/admin/sports-intel/news", leaguesAction: "/admin/sports-intel/leagues", teamAction: "/admin/sports-intel/team", betAction: "/admin/sports-intel/bets", slipAction: "/admin/sports-intel/slip", followAction: "/admin/sports-intel/follows", settingsAction: "/admin/sports-intel/settings", weekly, review: loadReview(), myBets: loadMyBets(), books, exchanges, usPredictions: loadUsPredictions(), footballPredictions: loadFootballPredictions(), valueRecord: loadValueRecord(), press: loadPress(), analyst, bettors: loadLedger(), broadcasters: loadBroadcasters(), coaches: loadCoaches(), usAnalyst: loadUsAnalyst() });
  const gz = gzipSync(html, { level: 9 });
  const [row] = await sql<{ built_at: Date }[]>`
    insert into dashboard_snapshots (html_gz) values (${gz}) returning built_at`;
  const pruned = await sql`delete from dashboard_snapshots where built_at < now() - interval '2 days'`;
  // The public site's parts, from the same data. A failure here must not lose the private page, so
  // it is reported in the result rather than thrown.
  let site: Awaited<ReturnType<typeof publishSite>> | { error: string };
  try {
    const analysis = prepareValue(weekly?.board?.games ?? [],books,exchanges,v4,v5,data.loadedAt);
    site = await publishSite(sql, data, { valueV2: analysis?.payload, v5, v4, weekly, review: loadReview(), books, usPredictions: loadUsPredictions(), footballPredictions: loadFootballPredictions(), valueRecord: loadValueRecord(), press: loadPress(), analyst, usAnalyst: loadUsAnalyst(), myBets: null, actions: SCOREVANE_ACTIONS }, await loadOutlook());
    try { recordVersions(site.builtAt.toISOString()); }
    catch { console.warn("Could not archive published soccer forecasts."); }
    if (analysis && site.valuePublished) {
      try { recordValue(analysis.rows, site.builtAt); }
      catch { console.warn("Could not save Value V2 observations."); }
    }
    if (v5 && site.v5Bytes) {
      try {
        writeFileSync("research/out/v5/receipt.json", JSON.stringify({generatedAt:v5.payload.generatedAt,
          builtAt:site.builtAt,keys:v5.payload.games.map(g=>g.fixtureKey)}));
      } catch { console.warn("No V5 receipt saved. Excluding this run from settled results."); }
    }
  } catch (error) {
    site = { error: error instanceof Error ? error.message : String(error) };
  }
  return { builtAt: row!.built_at, bytes: Buffer.byteLength(html), stored: gz.length, pruned: pruned.count, site };
}

/** A saved page as HTML, from either form a row can hold. */
export function pageOf(row: { html: string | null; html_gz: Buffer | Uint8Array | null }) {
  return row.html_gz ? gunzipSync(row.html_gz).toString("utf8") : (row.html ?? "");
}
