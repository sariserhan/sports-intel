import { gzipSync } from "node:zlib";

import type { Sql } from "postgres";

import type { Dashboard } from "./data.js";
import { renderSiteSections, SITE_SLIP_TABS, SITE_TABS, type SiteInput } from "./page.js";

/** Where the public site answers the slip, placed bets, follows and live prices, per signed-in user. */
export const SCOREVANE_ACTIONS = { live: "/api/intel/live", bets: "/api/intel/bets", slip: "/api/intel/slip", follows: "/api/intel/follows" } as const;

/** The rows a publish writes: one per tab, the shared style and scripts, and a small meta record. */
export function siteRows(data: Dashboard, input: SiteInput) {
  const site = renderSiteSections(data, input);
  const meta = { builtAt: site.builtAt, tabs: SITE_TABS, slipTabs: SITE_SLIP_TABS, bytes: Object.fromEntries(SITE_TABS.map((t) => [t, Buffer.byteLength(site.tabs[t])])) };
  return [
    ...SITE_TABS.map((tab) => ({ kind: `tab:${tab}`, body: site.tabs[tab] })),
    { kind: "style", body: site.style },
    { kind: "script:main", body: site.scripts[0]! },
    { kind: "script:builder", body: site.scripts[1]! },
    // Written last, so a reader that sees the new meta finds every part of the same run.
    { kind: "meta", body: JSON.stringify(meta) },
  ];
}

/**
 * Adds this run's parts, all with one built_at, in one transaction: the site reads the newest meta row
 * and then the parts with its built_at, so it never mixes two runs. Parts older than 2 days are then
 * deleted (migration 0025 allows only that), which always leaves this run's.
 */
export async function publishSite(sql: Sql, data: Dashboard, input: SiteInput) {
  const rows = siteRows(data, input);
  const builtAt = await sql.begin(async (tx) => {
    const [row] = await tx<{ now: Date }[]>`select now()`;
    const now = row!.now;
    for (const row of rows) {
      const gz = gzipSync(row.body, { level: 9 });
      await tx`insert into site_sections (kind, body_gz, bytes, built_at) values (${row.kind}, ${gz}, ${Buffer.byteLength(row.body)}, ${now})`;
    }
    return now;
  });
  const pruned = await sql`delete from site_sections where built_at < now() - interval '2 days'`;
  return { builtAt, parts: rows.length, bytes: rows.reduce((n, r) => n + Buffer.byteLength(r.body), 0), pruned: pruned.count };
}
