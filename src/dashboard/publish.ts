import { writeFileSync } from "node:fs";
import { v3Input } from "./v3-input.js";
import { loadLedger } from "./bettors.js";
import { gunzipSync, gzipSync } from "node:zlib";

import type { Sql } from "postgres";

import { loadDashboard, loadRuns } from "./data.js";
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
import { publishSite, SCOREVANE_ACTIONS } from "./site.js";

/** Saves the rendered page for LeagueCred's admin view, which shows the newest, and deletes copies older
 * than 2 days (migration 0022 allows only that). It touches nothing else.
 * The page is stored gzipped (migration 0019), so publishing, viewing and backing it up move a tenth of it. */
export async function publishDashboard(sql: Sql, baselinePath: string, runsLoader = loadRuns) {
  const data = await loadDashboard(sql, baselinePath, runsLoader);
  const analyst = loadAnalyst();
  if (process.env.V3_INPUT_PATH) {
    try {
      writeFileSync(process.env.V3_INPUT_PATH, JSON.stringify(v3Input(data.predictions, analyst, data.loadedAt)));
    } catch (error) {
      console.warn("Could not prepare V3 shadow forecasts", error);
    }
  }
  const html = renderDashboard(data, { snapshot: true, runAction: "/admin/sports-intel/run", liveAction: "/admin/sports-intel/live", scoresAction: "/admin/sports-intel/scores", matchesAction: "/admin/sports-intel/matches", matchAction: "/admin/sports-intel/match", newsAction: "/admin/sports-intel/news", leaguesAction: "/admin/sports-intel/leagues", teamAction: "/admin/sports-intel/team", betAction: "/admin/sports-intel/bets", slipAction: "/admin/sports-intel/slip", followAction: "/admin/sports-intel/follows", settingsAction: "/admin/sports-intel/settings", weekly: loadWeekly(), review: loadReview(), myBets: loadMyBets(), books: loadBooks(), exchanges: loadExchanges(), usPredictions: loadUsPredictions(), footballPredictions: loadFootballPredictions(), valueRecord: loadValueRecord(), press: loadPress(), analyst, bettors: loadLedger(), broadcasters: loadBroadcasters(), coaches: loadCoaches(), usAnalyst: loadUsAnalyst() });
  const gz = gzipSync(html, { level: 9 });
  const [row] = await sql<{ built_at: Date }[]>`
    insert into dashboard_snapshots (html_gz) values (${gz}) returning built_at`;
  const pruned = await sql`delete from dashboard_snapshots where built_at < now() - interval '2 days'`;
  // The public site's parts, from the same data. A failure here must not lose the private page, so
  // it is reported in the result rather than thrown.
  let site: Awaited<ReturnType<typeof publishSite>> | { error: string };
  try {
    site = await publishSite(sql, data, { weekly: loadWeekly(), review: loadReview(), books: loadBooks(), usPredictions: loadUsPredictions(), footballPredictions: loadFootballPredictions(), valueRecord: loadValueRecord(), press: loadPress(), analyst, usAnalyst: loadUsAnalyst(), myBets: null, actions: SCOREVANE_ACTIONS });
  } catch (error) {
    site = { error: error instanceof Error ? error.message : String(error) };
  }
  return { builtAt: row!.built_at, bytes: Buffer.byteLength(html), stored: gz.length, pruned: pruned.count, site };
}

/** A saved page as HTML, from either form a row can hold. */
export function pageOf(row: { html: string | null; html_gz: Buffer | Uint8Array | null }) {
  return row.html_gz ? gunzipSync(row.html_gz).toString("utf8") : (row.html ?? "");
}
