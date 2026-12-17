import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { Sql } from "postgres";

import { GuardedHttpClient } from "../ingest/http.js";
import { ledgerDeps } from "../ingest/pipeline.js";
import { getSource } from "../registry/sources.js";
import { WIKIDATA_LEAGUES } from "../sources/wikidata/leagues.js";

/**
 * Each club's current head coach from Wikidata (CC0), for the Scores tab's line-ups: ESPN's soccer
 * summaries name no coach. "Current" is a head-coach statement with no end date; where a club has
 * more than one, the latest start wins. Volunteer-entered, so a sacking can take days to show.
 * Writes research/out/coaches.json.
 */
export const COACHES_PATH = "research/out/coaches.json";
export const COACHES_SOURCE_ID = "wikidata";
const SPARQL = "https://query.wikidata.org/sparql";

/** A club's names (label, short name and English aliases) and its coach. */
export type Club = { names: string[]; coach: string; since: string | null; ground?: [number, number] };
export type Coaches = { fetched: string; clubs: Club[]; faults: string[] };

export function coachesQuery(leagues: readonly string[] = Object.values(WIKIDATA_LEAGUES)): string {
  return `SELECT ?club ?clubLabel ?coachLabel ?start (SAMPLE(?coords) AS ?ground) (GROUP_CONCAT(DISTINCT ?alias; separator="|") AS ?aliases) WHERE {
  VALUES ?league { ${leagues.map((q) => `wd:${q}`).join(" ")} }
  ?club wdt:P118 ?league ; p:P286 ?st .
  ?st ps:P286 ?coach .
  FILTER NOT EXISTS { ?st pq:P582 ?end }
  FILTER NOT EXISTS { ?club wdt:P576 ?gone }
  OPTIONAL { ?st pq:P580 ?start }
  OPTIONAL { ?club wdt:P115/wdt:P625 ?coords }
  OPTIONAL { { ?club skos:altLabel ?alias } UNION { ?club wdt:P1813 ?alias } FILTER(lang(?alias) = "en") }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". ?club rdfs:label ?clubLabel. ?coach rdfs:label ?coachLabel. }
} GROUP BY ?club ?clubLabel ?coachLabel ?start`;
}

type Binding = Record<string, { value: string } | undefined>;

/** One club per Wikidata item: its latest-started coach without an end date. */
export function parseCoaches(bindings: Binding[]): Club[] {
  const by = new Map<string, Club>();
  for (const b of bindings) {
    const id = b.club?.value, label = b.clubLabel?.value, coach = b.coachLabel?.value;
    // An unlabelled item comes back as its Q-number, which is no name to show.
    if (!id || !label || !coach || /^Q\d+$/.test(coach) || /^Q\d+$/.test(label)) continue;
    const since = b.start?.value?.slice(0, 10) ?? null;
    const had = by.get(id);
    if (had && (had.since ?? "") >= (since ?? "")) continue;
    const names = [...new Set([label, ...(b.aliases?.value ?? "").split("|").map((x) => x.trim())].filter((x) => x && x.length <= 60))];
    const point = b.ground?.value.match(/^Point\(([-.\d]+) ([-.\d]+)\)$/);
    const club: Club = { names, coach, since };
    if (point && Math.abs(Number(point[1])) <= 180 && Math.abs(Number(point[2])) <= 90)
      club.ground = [Number(point[2]), Number(point[1])];
    by.set(id, club);
  }
  return [...by.values()].sort((a, b) => a.names[0]!.localeCompare(b.names[0]!));
}

/** One query for all the leagues; a failure keeps the last list that was read. */
export async function fetchCoaches(sql: Sql, { path = COACHES_PATH, now = new Date(), fetchImpl }: { path?: string; now?: Date; fetchImpl?: typeof fetch } = {}) {
  const [run] = await sql<{ id: string }[]>`insert into ingest_runs (source_id, job, pinned_ref, parser_version) values (${COACHES_SOURCE_ID}, 'coaches', null, 'coaches-1') returning id`;
  const http = new GuardedHttpClient(getSource(COACHES_SOURCE_ID), ledgerDeps(sql, COACHES_SOURCE_ID, run!.id, fetchImpl ? { fetch: fetchImpl } : {}));
  const out: Coaches = { fetched: now.toISOString(), clubs: [], faults: [] };
  try {
    const r = JSON.parse(new TextDecoder().decode((await http.get(`${SPARQL}?query=${encodeURIComponent(coachesQuery())}`, "application/sparql-results+json")).body));
    out.clubs = parseCoaches(r?.results?.bindings ?? []);
    if (out.clubs.length < 20) throw new Error(`only ${out.clubs.length} clubs read`);
  } catch (error) {
    out.faults.push(error instanceof Error ? error.message : String(error));
    out.clubs = loadCoaches(path)?.clubs ?? [];
  }
  await sql`insert into ingest_run_outcomes (run_id, status, counts, error)
    values (${run!.id}, ${out.faults.length ? "failed" : "succeeded"}, ${sql.json({ clubs: out.clubs.length })}, ${out.faults.join(" | ") || null})`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(out));
  return out;
}

export function loadCoaches(path = COACHES_PATH): Coaches | null {
  if (!existsSync(path)) return null;
  try {
    const d = JSON.parse(readFileSync(path, "utf8")) as Coaches;
    return d && Array.isArray(d.clubs) ? d : null;
  } catch {
    return null;
  }
}
