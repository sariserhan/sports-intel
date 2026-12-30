import { activePriceReads, lastPriceRead } from "./books.js";
import { MONTHLY_CREDIT_CEILING } from "../sources/odds/theoddsapi.js";
import { DAILY, dailyReport } from "./daily-slip.js";
import { VALUE_V2, type ValuePayload } from "./value-v2.js";
import { meteredBytes } from "../db/meter.js";
import { publicV5, V5_META } from "./v5.js";
import type {loadOutlook} from "./outlook.js";
type Outlook=Awaited<ReturnType<typeof loadOutlook>>;
import { sources, V4_KIND } from "./v4.js";
import { gzipSync } from "node:zlib";

import type { Sql } from "postgres";

import type { Dashboard } from "./data.js";
import { renderSiteSections, SITE_SLIP_TABS, SITE_TABS, type SiteInput } from "./page.js";

/** Where the public site answers the slip, placed bets, follows and live prices, per signed-in user. */
export const SCOREVANE_ACTIONS = { live: "/api/intel/live", bets: "/api/intel/bets", slip: "/api/intel/slip", follows: "/api/intel/follows", share: "/slip", leagues: "/leagues/" } as const;

/** The rows a publish writes: one per tab, the shared style and scripts, and a small meta record. */
export function siteRows(data: Dashboard, input: SiteInput & {valueV2?: ValuePayload}, outlook?: Outlook) {
  const site = renderSiteSections(data, input);
  const forecasts = {
    ...(input.v4?.payload ?? { version: 1, generatedAt: null, games: [], correlatedLeagues: [], performance: {} }),
    builtAt: site.builtAt, sources, outcomes: ["home", "draw", "away"],
  };
  let extra: Array<{kind:string;body:string}> = [];
  try {
    if (input.v5) extra = [{kind:V5_META.kind, body:JSON.stringify(publicV5(input.v5,site.builtAt))}];
  } catch { console.warn("V5 serialization skipped."); }
  const oddsHealth = { active: activePriceReads(input.weekly?.board, input.books, data.loadedAt), lastRead: lastPriceRead(input.books), used: data.paper?.budget?.oddsCredits, limit: MONTHLY_CREDIT_CEILING };
  const meta = { oddsHealth, ...(input.valueV2 ? {valueV2: VALUE_V2} : {}), ...(extra.length ? {forecastsV5:V5_META} : {}), outlook: outlook && {kind:"data:outlook",version:1}, forecasts: { kind: V4_KIND, version: 1 }, builtAt: site.builtAt, tabs: SITE_TABS, slipTabs: SITE_SLIP_TABS, bytes: Object.fromEntries(SITE_TABS.map((t) => [t, Buffer.byteLength(site.tabs[t])])) };
  return [
    ...SITE_TABS.map((tab) => ({ kind: `tab:${tab}`, body: site.tabs[tab] })),
    { kind: "style", body: site.style },
    { kind: "script:main", body: site.scripts[0]! },
    { kind: "script:builder", body: site.scripts[1]! },
    { kind: V4_KIND, body: JSON.stringify(forecasts) },
    ...(outlook?[{kind:"data:outlook",body:JSON.stringify(outlook)}]:[]),
    ...extra,
    ...(input.valueV2 ? [{kind:VALUE_V2.kind, body:JSON.stringify(input.valueV2)}] : []),
    // Written last, so a reader that sees the new meta finds every part of the same run.
    { kind: "meta", body: JSON.stringify(meta) },
  ];
}

/**
 * Adds this run's parts, all with one built_at, in one transaction: the site reads the newest meta row
 * and then the parts with its built_at, so it never mixes two runs. Parts older than 2 days are then
 * deleted (migration 0025 allows only that), which always leaves this run's.
 */
export async function publishSite(sql: Sql, data: Dashboard, input: SiteInput & {valueV2?: ValuePayload}, outlook?: Outlook) {
  const rows = siteRows(data, input, outlook);
  let valuePublished = false;
  let v5Bytes = 0;
  let v5Wire: { received: number; sent: number } | undefined;
  const builtAt = await sql.begin(async (tx) => {
    const [row] = await tx<{ now: Date }[]>`select now()`;
    const now = row!.now;
    // Commit the frozen selection and its public report together. Old databases
    // continue publishing other tabs until the additive migration is installed.
    try {
      const body=await tx.savepoint(async sub=>JSON.stringify(await dailyReport(sub,data,input)));
      const meta=rows.at(-1)!;
      meta.body=JSON.stringify({...JSON.parse(meta.body),dailySlip:DAILY});
      rows.splice(-1,0,{kind:DAILY.kind,body});
    } catch { console.warn("Daily slip unavailable. Check migration 0026 and forecast inputs."); }
    for (const row of rows) {
      if (row.kind === VALUE_V2.kind) {
        try {
          const gz = gzipSync(row.body, {level:9});
          await tx.savepoint(async sub => {
            await sub`insert into site_sections (kind, body_gz, bytes, built_at) values (${row.kind}, ${gz}, ${Buffer.byteLength(row.body)}, ${now})`;
          });
          valuePublished = true;
        } catch {
          const last = rows.at(-1)!;
          const meta = JSON.parse(last.body);
          delete meta.valueV2;
          last.body = JSON.stringify(meta);
          console.warn("Skipped optional Value V2 section.");
        }
        continue;
      }
      if (row.kind === V5_META.kind) {
        const before = meteredBytes();
        try {
          const gz = gzipSync(row.body, {level:9});
          await tx.savepoint(async sub => {
            await sub`insert into site_sections (kind, body_gz, bytes, built_at) values (${row.kind}, ${gz}, ${Buffer.byteLength(row.body)}, ${now})`;
          });
          v5Bytes = gz.length;
        } catch {
          const last=rows.at(-1)!;
          const meta=JSON.parse(last.body);
          delete meta.forecastsV5;
          last.body=JSON.stringify(meta);
          console.warn("Skipped optional V5 section.");
        } finally {
          // Already included in the command meter. Never add these to transfer_log again.
          const after = meteredBytes();
          if (after.sent > before.sent) v5Wire = { received: after.received - before.received, sent: after.sent - before.sent };
        }
        continue;
      }
      const gz = gzipSync(row.body, { level: 9 });
      await tx`insert into site_sections (kind, body_gz, bytes, built_at) values (${row.kind}, ${gz}, ${Buffer.byteLength(row.body)}, ${now})`;
    }
    return now;
  });
  const pruned = await sql`delete from site_sections where built_at < now() - interval '2 days'`;
  const stored=rows.filter(r=>(r.kind!==V5_META.kind || v5Bytes>0) && (r.kind!==VALUE_V2.kind || valuePublished));
  return { builtAt, ...(input.valueV2 ? {valuePublished} : {}), ...(input.v5 ? {v5Bytes, v5Wire} : {}), parts: stored.length, bytes: stored.reduce((n, r) => n + Buffer.byteLength(r.body), 0), pruned: pruned.count };
}

/**
 * Tells ScoreVane a new run is ready, so its research tabs move to it at once rather than when their
 * cache window ends (at most 15 minutes later). Off unless both variables are set; never fatal.
 */
export async function notifyScoreVane(env: Record<string, string | undefined> = process.env, request: typeof fetch = fetch): Promise<string> {
  const url = env.SCOREVANE_REVALIDATE_URL?.trim(); const secret = env.SCOREVANE_REVALIDATE_SECRET?.trim();
  if (!url || !secret) return "skipped: SCOREVANE_REVALIDATE_URL or SCOREVANE_REVALIDATE_SECRET is not set";
  try {
    const response = await request(url, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(15_000) });
    return response.ok ? "ok" : `ScoreVane answered ${response.status}`;
  } catch (error) {
    return `ScoreVane could not be reached: ${error instanceof Error ? error.message : String(error)}`;
  }
}
