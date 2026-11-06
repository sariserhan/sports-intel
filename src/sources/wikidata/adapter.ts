import type { Sql } from "postgres";
import { z } from "zod";

import { sha256 } from "../../canonical.js";
import type { GuardedHttpClient } from "../../ingest/http.js";
import type { AdapterContext, ParseResult, PlannedArtifact, SourceAdapter } from "../../ingest/types.js";
import { getSource } from "../../registry/sources.js";
import { assertAliases, matchTeam, normalizeTeamName, overrideFor } from "../../resolve/teams.js";
import { WIKIDATA_LEAGUES } from "./leagues.js";

export const SOURCE_ID = "wikidata";
const ENDPOINT = "https://query.wikidata.org/sparql";
/** Older players and links are overwhelmingly stale, since end dates are often missing. */
const EARLIEST_BIRTH_YEAR = 1984;
const EARLIEST_START_YEAR = 2018;

const bindingsSchema = z.object({
  results: z.object({ bindings: z.array(z.record(z.object({ value: z.string() }).passthrough())) }),
});

function entityId(uri: string) {
  return uri.slice(uri.lastIndexOf("/") + 1);
}

/** Wikidata uses the id as a label when it has no English one; that is no name. */
function realLabel(label: string | undefined) {
  return label && !/^Q\d+$/.test(label) ? label : null;
}

export function domainOf(site: string) {
  try {
    return new URL(site).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function clubsQuery(leagueItem: string) {
  return `SELECT DISTINCT ?club ?clubLabel ?site WHERE {
  ?club wdt:P118 wd:${leagueItem} ; wdt:P31/wdt:P279* wd:Q476028 .
  OPTIONAL { ?club wdt:P856 ?site }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`;
}

export function squadQuery(clubItems: readonly string[]) {
  return `SELECT DISTINCT ?player ?playerLabel ?club ?start WHERE {
  VALUES ?club { ${clubItems.map((item) => `wd:${item}`).join(" ")} }
  ?player p:P54 ?statement ; wdt:P106 wd:Q937857 ; wdt:P569 ?dob .
  ?statement ps:P54 ?club ; pq:P580 ?start .
  FILTER NOT EXISTS { ?statement pq:P582 ?end }
  FILTER(YEAR(?dob) >= ${EARLIEST_BIRTH_YEAR} && YEAR(?start) >= ${EARLIEST_START_YEAR})
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`;
}

export function parseClubs(body: Uint8Array, leagueSlug: string): ParseResult {
  const { results } = bindingsSchema.parse(JSON.parse(new TextDecoder().decode(body)));
  const clubs = new Map<string, { externalId: string; leagueSlug: string; label: string; officialDomains: string[] }>();
  let received = 0;
  for (const row of results.bindings) {
    received += 1;
    const label = realLabel(row.clubLabel?.value);
    if (!row.club || !label) continue;
    const externalId = entityId(row.club.value);
    const club = clubs.get(externalId) ?? { externalId, leagueSlug, label, officialDomains: [] };
    const domain = row.site ? domainOf(row.site.value) : null;
    if (domain && !club.officialDomains.includes(domain)) club.officialDomains.push(domain);
    club.officialDomains.sort();
    clubs.set(externalId, club);
  }
  const list = [...clubs.values()].sort((a, b) => a.externalId.localeCompare(b.externalId));
  return { received: list.length, fixtures: [], canonical: [], news: [], clubs: list, quarantined: [] };
}

export function parseSquads(body: Uint8Array): ParseResult {
  const { results } = bindingsSchema.parse(JSON.parse(new TextDecoder().decode(body)));
  const players = results.bindings.flatMap((row) => {
    const displayName = realLabel(row.playerLabel?.value);
    if (!row.player || !row.club || !displayName) return [];
    return [{ externalId: entityId(row.player.value), displayName, clubExternalId: entityId(row.club.value), startedOn: row.start?.value.slice(0, 10) ?? null }];
  });
  return { received: players.length, fixtures: [], canonical: [], news: [], players, quarantined: [] };
}

async function sparql(http: GuardedHttpClient, query: string) {
  const url = `${ENDPOINT}?query=${encodeURIComponent(query)}`;
  return { url, body: (await http.get(url, "application/sparql-results+json")).body };
}

function plan(path: string, url: string, body: Uint8Array): PlannedArtifact {
  return { logicalPath: path, url: ENDPOINT, ref: `sha256:${sha256(body)}`, publishedAt: null, upstreamContentId: null, inlineBody: body };
}

abstract class WikidataAdapter implements SourceAdapter {
  readonly source = getSource(SOURCE_ID);
  readonly parserVersion = "wikidata-1";
  readonly pinnedRef = null;
  abstract readonly job: string;
  abstract plan(context: AdapterContext): Promise<PlannedArtifact[]>;
  abstract parse(body: Uint8Array, artifact: PlannedArtifact): ParseResult;
}

export class WikidataClubsAdapter extends WikidataAdapter {
  readonly job = "wikidata-clubs";

  async plan({ http }: AdapterContext) {
    if (!http) throw new Error("Wikidata needs an HTTP client.");
    const planned: PlannedArtifact[] = [];
    for (const [slug, item] of Object.entries(WIKIDATA_LEAGUES)) {
      const { url, body } = await sparql(http, clubsQuery(item));
      planned.push(plan(`clubs/${slug}.json`, url, body));
    }
    return planned;
  }

  parse(body: Uint8Array, artifact: PlannedArtifact) {
    return parseClubs(body, artifact.logicalPath.slice("clubs/".length, -".json".length));
  }
}

export class WikidataSquadsAdapter extends WikidataAdapter {
  readonly job = "wikidata-squads";

  /** Only clubs already resolved to a LeagueCred team, so nothing unlinked is fetched. */
  async plan({ http, sql }: AdapterContext) {
    if (!http) throw new Error("Wikidata needs an HTTP client.");
    const clubs = await sql<{ scope: string; raw_value: string }[]>`
      select scope, raw_value from current_aliases where entity_type = 'team' and source_id = ${SOURCE_ID} and state = 'resolved' order by 1, 2`;
    const planned: PlannedArtifact[] = [];
    for (const [slug, rows] of Map.groupBy(clubs, (club) => club.scope)) {
      const { url, body } = await sparql(http, squadQuery(rows.map((row) => row.raw_value)));
      planned.push(plan(`squads/${slug}.json`, url, body));
    }
    return planned;
  }

  parse(body: Uint8Array) {
    return parseSquads(body);
  }
}

/** Maps Wikidata clubs to LeagueCred teams, within their league and only on a unique match. */
export async function resolveWikidataClubs(sql: Sql) {
  const clubs = await sql<{ external_id: string; league_slug: string; label: string }[]>`
    select external_id, league_slug, label from current_team_identities where source_id = ${SOURCE_ID}`;
  const teams = await sql<{ id: string; name: string; slug: string }[]>`
    select t.entity_id as id, t.payload->>'name' as name, l.payload->>'slug' as slug
    from current_canonical m
    join current_canonical l on l.entity_type = 'league' and l.entity_id = m.payload->>'league_id'
    join current_canonical t on t.entity_type = 'team' and t.entity_id = m.payload->>'team_id'
    where m.entity_type = 'membership'`;
  const aliases = await sql<{ team_id: string; source_name: string }[]>`
    select payload->>'team_id' as team_id, payload->>'source_name' as source_name from current_canonical where entity_type = 'team_alias'`;

  const namesByTeam = new Map<string, Set<string>>();
  for (const team of teams) namesByTeam.set(team.id, (namesByTeam.get(team.id) ?? new Set()).add(normalizeTeamName(team.name)));
  for (const alias of aliases) namesByTeam.get(alias.team_id)?.add(normalizeTeamName(alias.source_name));

  const counts = { clubs: clubs.length, resolved: 0, ambiguous: 0, unresolved: 0 };
  const rows = clubs.map((club) => {
    const pool = teams.filter((team) => team.slug === club.league_slug).map((team) => ({ teamId: team.id, names: namesByTeam.get(team.id)! }));
    const reviewed = overrideFor(club.league_slug, club.label);
    const reviewedId = reviewed ? teams.find((team) => team.slug === club.league_slug && team.name === reviewed)?.id : undefined;
    const match = reviewedId ? { state: "resolved" as const, candidates: [reviewedId] } : matchTeam(club.label, pool, []);
    counts[match.state] += 1;
    return {
      entity_type: "team", source_id: SOURCE_ID, scope: club.league_slug, raw_value: club.external_id,
      state: match.state, canonical_ref: match.state === "resolved" ? match.candidates[0]! : null,
      method: reviewedId ? "manual_override_v1" : "normalized_exact_v1", evidence: sql.json({ label: club.label, candidates: match.candidates }),
    };
  });
  await assertAliases(sql, SOURCE_ID, rows);
  return counts;
}
