import type { Sql } from "postgres";

import { matchKey } from "../forward/names.js";
import { COMPETITION_TO_LEAGUE } from "../sources/openfootball/catalog.js";
import { CATALOG_LOGOS } from "./catalog-logos.js";

/** The image hosts LeagueCred itself serves logos from. Anything else is dropped, never shown. */
export const LOGO_HOSTS = ["r2.thesportsdb.com", "www.thesportsdb.com", "media.api-sports.io", "crests.football-data.org", "upload.wikimedia.org", "a.espncdn.com"] as const;

export function safeLogo(url: string | null | undefined) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !(LOGO_HOSTS as readonly string[]).includes(parsed.hostname)) return null;
    // TheSportsDB moved its images to r2; the old host now answers 404 for the same path.
    if (parsed.hostname === "www.thesportsdb.com" && parsed.pathname.startsWith("/images/")) parsed.hostname = "r2.thesportsdb.com";
    return parsed.toString();
  } catch {
    return null;
  }
}

/** League logos from LeagueCred's league catalog, by API-Football id. Used until the contract carries them. */
const CATALOG_LEAGUE_IDS: Readonly<Record<string, number>> = {
  "en.1": 39, "es.1": 140, "it.1": 135, "de.1": 78, "fr.1": 61, "tr.1": 203, "nl.1": 88, "pt.1": 94, "sco.1": 179, "gr.1": 197,
};

export type Logos = { leagues: Record<string, string>; clubs: Record<string, string> };

export const clubKey = (code: string, name: string) => `${code}|${matchKey(code, name)}`;

/**
 * Club logos come from LeagueCred's team records, reached through the team mapping that
 * already joins each schedule name to its LeagueCred team. Contract 1.1 carries them; an
 * older snapshot simply has none.
 */
export async function loadLogos(sql: Sql, codes: readonly string[]): Promise<Logos> {
  const slugs = new Map(codes.map((code) => [COMPETITION_TO_LEAGUE[code]!, code]));
  const rows = await sql<{ scope: string; name: string; logo: string | null }[]>`
    with teams as (
      select distinct on (entity_id) entity_id, payload from canonical_snapshots where entity_type = 'team' order by entity_id, observed_at desc
    )
    select a.scope, a.raw_value as name, t.payload->>'logo_url' as logo
    from current_aliases a join teams t on t.entity_id = a.canonical_ref
    where a.entity_type = 'team' and a.source_id = 'openfootball-football-json' and a.state = 'resolved'
      and a.scope = any(${sql.array([...slugs.keys()], 25)}) and t.payload->>'logo_url' is not null`;
  const leagues = await sql<{ slug: string; logo: string | null }[]>`
    select distinct on (entity_id) payload->>'slug' as slug, payload->>'logo_url' as logo
    from canonical_snapshots where entity_type = 'league' order by entity_id, observed_at desc`;
  const clubs: Record<string, string> = Object.fromEntries(CATALOG_LOGOS.flatMap(([code, name, url]) => (safeLogo(url) ? [[clubKey(code, name), safeLogo(url)!]] : [])));
  for (const row of rows) {
    const logo = safeLogo(row.logo);
    if (logo) clubs[clubKey(slugs.get(row.scope)!, row.name)] = logo;
  }
  const fromContract = new Map(leagues.flatMap((row) => (slugs.has(row.slug) && safeLogo(row.logo) ? [[slugs.get(row.slug)!, safeLogo(row.logo)!]] : [])));
  return {
    leagues: Object.fromEntries(codes.map((code) => [code, fromContract.get(code) ?? `https://media.api-sports.io/football/leagues/${CATALOG_LEAGUE_IDS[code]}.png`])),
    clubs,
  };
}
