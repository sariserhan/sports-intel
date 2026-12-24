import { USER_AGENT } from "./broadcasters";

/** LeagueCred league slug to Wikidata item. Each id was checked against Wikidata's own description. */
export const WIKIDATA_LEAGUES: Readonly<Record<string, string>> = {
  "premier-league": "Q9448",
  "efl-championship": "Q19510",
  bundesliga: "Q82595",
  "la-liga": "Q324867",
  "serie-a": "Q15804",
  "ligue-1": "Q13394",
  eredivisie: "Q167541",
  "primeira-liga": "Q182994",
  "super-lig": "Q485568",
  "belgium-jupiler-pro-league": "Q216022",
  "scotland-premiership": "Q14377162",
  "super-league-greece": "Q235114",
  "austria-bundesliga": "Q219592",
};

/**
 * Each club's current head coach from Wikidata (CC0), for the Scores tab's line-ups: ESPN's soccer
 * summaries name no coach. "Current" is a head-coach statement with no end date; where a club has
 * more than one, the latest start wins. Volunteer-entered, so a sacking can take days to show.
 * Copied from Sports Intel (src/dashboard/coaches.ts); the fetch below is ScoreVane's own.
 */
const SPARQL = "https://query.wikidata.org/sparql";

/** A club's names (label, short name and English aliases) and its coach. */
export type Club = { names: string[]; coach: string; since: string | null; ground?: [number,number] };
export type Coaches = { fetched: string; clubs: Club[]; faults: string[] };

export function coachesQuery(leagues: readonly string[] = Object.values(WIKIDATA_LEAGUES)): string {
  return `SELECT ?club ?clubLabel ?coachLabel ?start (SAMPLE(?coords) AS ?ground) (GROUP_CONCAT(DISTINCT ?alias; separator="|") AS ?aliases) WHERE {
  VALUES ?league { ${leagues.map((q) => `wd:${q}`).join(" ")} }
  ?club wdt:P118 ?league ; p:P286 ?st .
  ?st ps:P286 ?coach .
  FILTER NOT EXISTS { ?st pq:P582 ?end }
  FILTER NOT EXISTS { ?club wdt:P576 ?gone }
  OPTIONAL { ?club wdt:P115/wdt:P625 ?coords }
  OPTIONAL { ?st pq:P580 ?start }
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
    const club:Club={names,coach,since};
    const point=b.ground?.value.match(/^Point\(([-.\d]+) ([-.\d]+)\)$/);
    if(point && Math.abs(Number(point[1]))<=180 && Math.abs(Number(point[2]))<=90) club.ground=[Number(point[2]),Number(point[1])];
    by.set(id, club);
  }
  return [...by.values()].sort((a, b) => a.names[0]!.localeCompare(b.names[0]!));
}

/** One query for all the leagues. */
export async function fetchCoaches({ now = new Date(), fetchImpl = fetch }: { now?: Date; fetchImpl?: typeof fetch } = {}): Promise<Coaches> {
  const out: Coaches = { fetched: now.toISOString(), clubs: [], faults: [] };
  try {
    const res = await fetchImpl(`${SPARQL}?query=${encodeURIComponent(coachesQuery())}`, { headers: { Accept: "application/sparql-results+json", "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Wikidata answered ${res.status}`);
    const r = (await res.json()) as { results?: { bindings?: Binding[] } };
    out.clubs = parseCoaches(r?.results?.bindings ?? []);
    if (out.clubs.length < 20) throw new Error(`only ${out.clubs.length} clubs read`);
  } catch (error) {
    out.faults.push(error instanceof Error ? error.message : String(error));
  }
  return out;
}
