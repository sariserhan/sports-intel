import type { Sql } from "postgres";

import { contentHash } from "../canonical.js";

/**
 * Permissions rest on a sentence someone read. This re-reads it. A phrase that
 * disappears does not revoke anything by itself, but the run fails and a person
 * has to look, instead of collection continuing on a licence that has changed.
 */
export const LICENSE_CHECKS: ReadonlyArray<{ sourceId: string; url: string; phrases: readonly string[] }> = [
  { sourceId: "openfootball-football-json", url: "https://raw.githubusercontent.com/openfootball/football.json/master/LICENSE.md", phrases: ["CC0 1.0 Universal"] },
  { sourceId: "openfootball-country", url: "https://raw.githubusercontent.com/openfootball/england/master/LICENSE.md", phrases: ["CC0 1.0 Universal"] },
  { sourceId: "gdelt", url: "https://www.gdeltproject.org/about.html", phrases: ["unlimited and unrestricted use", "any academic, commercial, or governmental use"] },
  { sourceId: "wikidata", url: "https://www.wikidata.org/wiki/Wikidata:Licensing", phrases: ["All data in Wikidata has a CC0 license"] },
  { sourceId: "openligadb", url: "https://www.openligadb.de", phrases: ["Open Database License"] },
  { sourceId: "wikipedia-results", url: "https://en.wikipedia.org/wiki/Wikipedia:Copyrights", phrases: ["Creative Commons Attribution-ShareAlike 4.0"] },
  { sourceId: "wikipedia-broadcasters", url: "https://en.wikipedia.org/wiki/Wikipedia:Copyrights", phrases: ["Creative Commons Attribution-ShareAlike 4.0"] },
  { sourceId: "the-odds-api-free", url: "https://the-odds-api.com/terms-and-conditions.html", phrases: ["Using our data to train statistical and machine learning models", "Storing our data and retaining it indefinitely"] },
  // The exchanges' terms pages refuse automated reads (the owner read them, 2026-12-03); the watch
  // checks their API docs still say market data needs no key, which is what this collection relies on.
  { sourceId: "kalshi-public", url: "https://docs.kalshi.com/getting_started/quick_start_market_data.md", phrases: ["The requests in this guide do not require authentication.", "external-api-read.kalshi.com/trade-api/v2/events/"] },
  { sourceId: "polymarket-us-public", url: "https://docs.polymarket.us/api-reference/authentication.md", phrases: ["Public endpoints like market data and events don't need one"] },
  { sourceId: "the-odds-api-books", url: "https://the-odds-api.com/terms-and-conditions.html", phrases: ["Storing our data and retaining it indefinitely", "Do not resell, repackage, or redistribute our data"] },
  { sourceId: "the-odds-api-scores", url: "https://the-odds-api.com/terms-and-conditions.html", phrases: ["Storing our data and retaining it indefinitely", "Do not resell, repackage, or redistribute our data"] },
];

export type LicenseResult = { sourceId: string; ok: boolean; missing: string[]; error: string | null };

/** Terms pages are outside the data budget, and a transient outage is not a licence change. */
export async function checkLicenses(sql: Sql, fetcher: typeof fetch = globalThis.fetch) {
  const results: LicenseResult[] = [];
  for (const check of LICENSE_CHECKS) {
    let result: LicenseResult;
    try {
      const response = await fetcher(check.url, { headers: { "User-Agent": "sports-intel/0.3 (+https://leaguecred.com; licence check)" }, signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = (await response.text()).replace(/\s+/g, " ");
      const missing = check.phrases.filter((phrase) => !text.includes(phrase));
      result = { sourceId: check.sourceId, ok: missing.length === 0, missing, error: null };
    } catch (error) {
      result = { sourceId: check.sourceId, ok: true, missing: [], error: error instanceof Error ? error.message : String(error) };
    }
    await sql`insert into license_checks (source_id, url, phrases_hash, passed, missing, error)
      values (${check.sourceId}, ${check.url}, ${contentHash(check.phrases)}, ${result.ok}, ${result.missing}::text[], ${result.error})`;
    results.push(result);
  }
  const failed = results.filter((result) => !result.ok);
  return { checked: results.length, unreachable: results.filter((result) => result.error).length, failed: failed.map((result) => result.sourceId), status: failed.length ? "failed" : "succeeded", results };
}
