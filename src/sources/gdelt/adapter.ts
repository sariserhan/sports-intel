import type { Sql } from "postgres";

import { sha256 } from "../../canonical.js";
import { HttpFetchError } from "../../ingest/http.js";
import type { AdapterContext, ParseResult, PlannedArtifact, SourceAdapter } from "../../ingest/types.js";
import { getSource } from "../../registry/sources.js";
import { PARSER_VERSION, SOURCE_ID, type Dictionary, emptyWindow, encodeFiltered, filterGkg, parseFilteredWindow, unzipGkg } from "./parser.js";

const WINDOW_MS = 15 * 60 * 1000;
/** GDELT publishes a window a few minutes after it closes. */
const SETTLE_MS = 30 * 60 * 1000;
export const DEFAULT_MAX_WINDOWS = 192;
export const FIRST_RUN_HOURS = 24;

function stamp(date: Date) {
  return date.toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

export function windowsToFetch(latest: Date | null, now: Date, maxWindows: number) {
  const newest = Math.floor((now.getTime() - SETTLE_MS) / WINDOW_MS) * WINDOW_MS;
  const start = latest ? latest.getTime() + WINDOW_MS : newest - (FIRST_RUN_HOURS * 3_600_000 - WINDOW_MS);
  const windows: Date[] = [];
  for (let time = start; time <= newest && windows.length < maxWindows; time += WINDOW_MS) windows.push(new Date(time));
  return windows;
}

const COMPETITION_TERMS = ["premier league", "champions league", "europa league", "conference league", "la liga", "bundesliga", "serie a", "ligue 1", "eredivisie", "primeira liga", "super lig", "efl championship", "scottish premiership"];

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Collection is wide on purpose. Precision belongs to the extractor, not this filter. */
export async function loadDictionary(sql: Sql): Promise<Dictionary> {
  const teams = await sql<{ name: string }[]>`
    select distinct t.payload->>'name' as name from current_canonical m
    join current_canonical l on l.entity_type = 'league' and l.entity_id = m.payload->>'league_id' and l.payload->>'sport' = 'football'
    join current_canonical t on t.entity_type = 'team' and t.entity_id = m.payload->>'team_id'
    where m.entity_type = 'membership' order by 1`;
  const domains = await sql<{ domain: string }[]>`
    select distinct unnest(i.official_domains) as domain from current_team_identities i
    join current_aliases a on a.source_id = i.source_id and a.raw_value = i.external_id and a.scope = i.league_slug and a.state = 'resolved'
    order by 1`;
  const terms = [...COMPETITION_TERMS, ...teams.map((team) => team.name.toLowerCase())].filter((term) => term.length >= 4).sort();
  const officialDomains = domains.map((row) => row.domain);
  return {
    pattern: new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.map(escapeRegex).join("|")})(?![\\p{L}\\p{N}])`, "iu"),
    officialDomains: new Set(officialDomains),
    hash: sha256(JSON.stringify({ terms, officialDomains })),
  };
}

/**
 * Picks up from the last window on record, oldest first. A missed day is repaired
 * by the next run, and a window GDELT never published is recorded as missing so
 * the cursor can move past it.
 */
export class GdeltGkgAdapter implements SourceAdapter {
  readonly source = getSource(SOURCE_ID);
  readonly job = "gdelt-gkg-news";
  readonly parserVersion = PARSER_VERSION;
  readonly pinnedRef = null;

  constructor(private readonly options: { maxWindows?: number; now?: () => Date; from?: Date; until?: Date } = {}) {}

  async plan({ http, sql }: AdapterContext): Promise<PlannedArtifact[]> {
    if (!http) throw new Error("GDELT needs an HTTP client.");
    const [latest] = await sql<{ at: Date | null }[]>`
      select max(o.source_published_at) as at from artifact_observations o
      join source_artifacts a on a.id = o.artifact_id where a.source_id = ${SOURCE_ID}`;
    const dictionary = await loadDictionary(sql);
    const { from, until } = this.options;
    // A backfill fills an explicit earlier range and leaves the cursor alone.
    const windows = from && until
      ? windowsToFetch(new Date(from.getTime() - WINDOW_MS), new Date(until.getTime() + SETTLE_MS), this.options.maxWindows ?? DEFAULT_MAX_WINDOWS)
      : windowsToFetch(latest?.at ?? null, this.options.now?.() ?? new Date(), this.options.maxWindows ?? DEFAULT_MAX_WINDOWS);

    return windows.map((window) => {
      const code = stamp(window);
      const url = `https://data.gdeltproject.org/gdeltv2/${code}.gkg.csv.zip`;
      return {
        logicalPath: `gkg/${code.slice(0, 8)}/${code.slice(8)}.json`,
        url,
        ref: code,
        publishedAt: window,
        upstreamContentId: null,
        load: async () => {
          try {
            const { body } = await http.get(url, "application/zip");
            const { text, sha256: hash, bytes } = unzipGkg(body);
            return encodeFiltered(filterGkg(text, dictionary, { url, sha256: hash, bytes, window: window.toISOString() }));
          } catch (error) {
            if (error instanceof HttpFetchError && /answered 404/.test(error.message)) {
              return encodeFiltered(emptyWindow(url, window.toISOString(), dictionary.hash));
            }
            throw error;
          }
        },
      };
    });
  }

  parse(body: Uint8Array): ParseResult {
    return parseFilteredWindow(body);
  }
}
