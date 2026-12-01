import type { Sql } from "postgres";

import { loadDashboard, loadRuns } from "./data.js";
import { renderDashboard } from "./page.js";
import { loadReview, loadWeekly } from "./weekly.js";

/** Saves the rendered page for LeagueCred's admin view, which shows the newest. It touches nothing else. */
export async function publishDashboard(sql: Sql, baselinePath: string, runsLoader = loadRuns) {
  const html = renderDashboard(await loadDashboard(sql, baselinePath, runsLoader), { snapshot: true, runAction: "/admin/sports-intel/run", liveAction: "/admin/sports-intel/live", weekly: loadWeekly(), review: loadReview() });
  const [row] = await sql<{ built_at: Date }[]>`
    insert into dashboard_snapshots (html) values (${html}) returning built_at`;
  return { builtAt: row!.built_at, bytes: Buffer.byteLength(html) };
}
