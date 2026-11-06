import { z } from "zod";

import type { AdapterContext, FixtureObservation, ParseResult, PlannedArtifact, QuarantinedRow, SourceAdapter } from "../../ingest/types.js";
import { sha256 } from "../../canonical.js";
import { getSource } from "../../registry/sources.js";

export const SOURCE_ID = "openligadb";
export const PARSER_VERSION = "openligadb-1";
export const FIRST_SEASON = 2010;

const HALF_TIME = 1;
const FULL_TIME = 2;

const matchSchema = z.object({
  matchID: z.number(),
  matchDateTimeUTC: z.string(),
  matchIsFinished: z.boolean(),
  lastUpdateDateTime: z.string().nullable(),
  group: z.object({ groupName: z.string() }).passthrough().nullable(),
  team1: z.object({ teamName: z.string() }).passthrough(),
  team2: z.object({ teamName: z.string() }).passthrough(),
  matchResults: z.array(z.object({ resultTypeID: z.number(), pointsTeam1: z.number().int().nonnegative(), pointsTeam2: z.number().int().nonnegative() }).passthrough()),
}).passthrough();

export function seasonLabel(season: number) {
  return `${season}-${String(season + 1).slice(-2)}`;
}

export function parseOpenLigaDb(body: Uint8Array, season: number): ParseResult {
  const rows: unknown = JSON.parse(new TextDecoder().decode(body));
  if (!Array.isArray(rows)) throw new Error("OpenLigaDB did not return a list.");

  const fixtures: FixtureObservation[] = [];
  const quarantined: QuarantinedRow[] = [];
  rows.forEach((raw, rowIndex) => {
    const parsed = matchSchema.safeParse(raw);
    if (!parsed.success) {
      quarantined.push({ rowIndex, reason: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "), raw });
      return;
    }
    const match = parsed.data;
    const score = (type: number) => match.matchResults.find((result) => result.resultTypeID === type);
    const halfTime = score(HALF_TIME);
    const fullTime = score(FULL_TIME);
    const finished = match.matchIsFinished && Boolean(fullTime);
    const kickoff = new Date(match.matchDateTimeUTC);
    if (Number.isNaN(kickoff.getTime())) {
      quarantined.push({ rowIndex, reason: `invalid kickoff: ${match.matchDateTimeUTC}`, raw });
      return;
    }
    fixtures.push({
      rightsSourceId: SOURCE_ID,
      naturalKey: `bl1|${match.matchID}`,
      competitionCode: "bl1",
      seasonLabel: seasonLabel(season),
      stage: null,
      round: match.group?.groupName ?? null,
      homeRaw: match.team1.teamName,
      awayRaw: match.team2.teamName,
      homeTeamRef: null,
      awayTeamRef: null,
      kickoffLocalDate: null,
      kickoffLocalTime: null,
      kickoffUtc: kickoff.toISOString(),
      status: finished ? "finished" : match.matchIsFinished ? "result_missing" : "scheduled",
      sourceStatus: match.matchIsFinished ? "finished" : "open",
      htHome: halfTime?.pointsTeam1 ?? null,
      htAway: halfTime?.pointsTeam2 ?? null,
      ftHome: finished ? fullTime!.pointsTeam1 : null,
      ftAway: finished ? fullTime!.pointsTeam2 : null,
      etHome: null,
      etAway: null,
      penHome: null,
      penAway: null,
      qualityFlags: [],
      raw,
    });
  });
  return { received: rows.length, fixtures, canonical: [], news: [], quarantined };
}

/** The API has no pinned versions, so each read is identified by the hash of what came back. */
export class OpenLigaDbAdapter implements SourceAdapter {
  readonly source = getSource(SOURCE_ID);
  readonly job = "openligadb-bundesliga";
  readonly parserVersion = PARSER_VERSION;
  readonly pinnedRef = null;

  constructor(private readonly seasons: readonly number[]) {}

  async plan({ http }: AdapterContext): Promise<PlannedArtifact[]> {
    if (!http) throw new Error("OpenLigaDB needs an HTTP client.");
    const planned: PlannedArtifact[] = [];
    for (const season of this.seasons) {
      const url = `https://api.openligadb.de/getmatchdata/bl1/${season}`;
      const { body } = await http.get(url);
      planned.push({
        logicalPath: `bl1/${season}.json`,
        url,
        ref: `sha256:${sha256(body)}`,
        publishedAt: null,
        upstreamContentId: null,
        inlineBody: body,
      });
    }
    return planned;
  }

  parse(body: Uint8Array, artifact: PlannedArtifact): ParseResult {
    return parseOpenLigaDb(body, Number(artifact.logicalPath.slice(4, 8)));
  }
}
