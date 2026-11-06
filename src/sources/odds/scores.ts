import type { Sql } from "postgres";
import { z } from "zod";

import { sha256 } from "../../canonical.js";
import type { AdapterContext, FixtureObservation, ParseResult, PlannedArtifact, SourceAdapter } from "../../ingest/types.js";
import { getSource } from "../../registry/sources.js";
import { MONTHLY_CREDIT_CEILING, ODDS_SPORTS, SOURCE_ID as ODDS_SOURCE_ID, CreditCeilingError, creditsUsedThisMonth } from "./theoddsapi.js";

export const SOURCE_ID = "the-odds-api-scores";
export const CREDITS_PER_CALL = 2;
/** The share of the free credits scores may take, leaving the daily odds their 310. */
export const SCORES_MONTHLY_CREDITS = 80;
/** The provider returns nothing older. */
const DAYS_BACK = 3;
/** These leagues have no other second source, so they go first and wait for nothing. */
const ONLY_SOURCE = ["it.1", "fr.1"];
/** The rest give OpenLigaDB this long to report before spending a credit. */
const OTHERS_AFTER_HOURS = 48;
const FINISHED_AFTER_HOURS = 2.5;

const eventSchema = z.object({
  id: z.string(), commence_time: z.string(), completed: z.boolean(), home_team: z.string(), away_team: z.string(),
  scores: z.array(z.object({ name: z.string(), score: z.string() })).nullable(), last_update: z.string().nullable().optional(),
}).passthrough();

export function scoresUrl(sport: string) {
  return `https://api.the-odds-api.com/v4/sports/${sport}/scores?daysFrom=${DAYS_BACK}&dateFormat=iso`;
}

function seasonFor(kickoff: Date) {
  const year = kickoff.getUTCMonth() >= 6 ? kickoff.getUTCFullYear() : kickoff.getUTCFullYear() - 1;
  return `${year}-${String(year + 1).slice(-2)}`;
}

/** Only completed matches are kept. A live score is not a result. */
export function parseScores(body: Uint8Array, code: string): ParseResult {
  const rows: unknown = JSON.parse(new TextDecoder().decode(body));
  if (!Array.isArray(rows)) throw new Error("The Odds API did not return a list.");
  const fixtures: FixtureObservation[] = [];
  const quarantined: NonNullable<ParseResult["quarantined"]> = [];
  rows.forEach((raw, rowIndex) => {
    const parsed = eventSchema.safeParse(raw);
    if (!parsed.success) {
      quarantined.push({ rowIndex, reason: "unreadable event", raw });
      return;
    }
    const event = parsed.data;
    if (!event.completed) return;
    const score = (team: string) => event.scores?.find((entry) => entry.name === team)?.score;
    const home = score(event.home_team);
    const away = score(event.away_team);
    if (!home || !away || !/^\d+$/.test(home) || !/^\d+$/.test(away)) {
      quarantined.push({ rowIndex, reason: "completed without a whole-number score for both teams", raw });
      return;
    }
    fixtures.push({
      rightsSourceId: SOURCE_ID, naturalKey: `oddsapi|${event.id}`, competitionCode: code, seasonLabel: seasonFor(new Date(event.commence_time)), stage: null, round: null,
      homeRaw: event.home_team, awayRaw: event.away_team, homeTeamRef: null, awayTeamRef: null, kickoffLocalDate: null, kickoffLocalTime: null, kickoffUtc: event.commence_time,
      status: "finished", sourceStatus: "completed", htHome: null, htAway: null, ftHome: Number(home), ftAway: Number(away), etHome: null, etAway: null, penHome: null, penAway: null,
      qualityFlags: [], raw,
    });
  });
  return { received: rows.length, fixtures, canonical: [], news: [], quarantined };
}

/** Which leagues hold a finished match still needing a second source, the urgent first. */
export async function leaguesToCheck(sql: Sql, now: Date) {
  const rows = await sql<{ code: string; oldest: Date }[]>`
    select l.competition_code as code, min(l.commence_time) as oldest from current_odds_links l
    where l.state = 'matched' and l.commence_time >= ${new Date(now.getTime() - DAYS_BACK * 86_400_000)} and l.commence_time <= ${new Date(now.getTime() - FINISHED_AFTER_HOURS * 3_600_000)}
      and not exists (select 1 from fixture_snapshots s where s.source_id = ${SOURCE_ID} and s.natural_key = 'oddsapi|' || l.provider_event_id)
      and exists (select 1 from prediction_records p where p.evaluation_kind = 'forward_shadow' and p.fixture_natural_key = l.fixture_natural_key
        and not exists (select 1 from prediction_settlements x where x.prediction_id = p.id))
    group by 1`;
  const waited = now.getTime() - OTHERS_AFTER_HOURS * 3_600_000;
  return [
    ...rows.filter((row) => ONLY_SOURCE.includes(row.code)).map((row) => row.code).sort(),
    ...rows.filter((row) => !ONLY_SOURCE.includes(row.code) && row.oldest.getTime() <= waited).map((row) => row.code).sort(),
  ];
}

async function scoreCreditsThisMonth(sql: Sql, now: Date) {
  const month = `${now.toISOString().slice(0, 7)}-01`;
  const [row] = await sql<{ calls: string }[]>`select count(*) as calls from request_ledger where source_id = ${SOURCE_ID} and requested_at >= ${month} and outcome = 'ok'`;
  return Number(row?.calls ?? 0) * CREDITS_PER_CALL;
}

/** A separate source from the prices, with its own rights: it may check a result and nothing else. */
export class OddsApiScoresAdapter implements SourceAdapter {
  readonly source = getSource(SOURCE_ID);
  readonly job = SOURCE_ID;
  readonly parserVersion = "oddsapi-scores-1";
  readonly pinnedRef = null;

  constructor(private readonly apiKey: string, private readonly now: () => Date = () => new Date()) {}

  async plan({ http, sql }: AdapterContext): Promise<PlannedArtifact[]> {
    if (!http) throw new Error("The Odds API needs an HTTP client.");
    const planned: PlannedArtifact[] = [];
    for (const code of await leaguesToCheck(sql, this.now())) {
      if (await scoreCreditsThisMonth(sql, this.now()) + CREDITS_PER_CALL > SCORES_MONTHLY_CREDITS) break;
      const used = await creditsUsedThisMonth(sql, this.now());
      if (used >= MONTHLY_CREDIT_CEILING) throw new CreditCeilingError(`${used} credits used this month; the ceiling is ${MONTHLY_CREDIT_CEILING}.`);
      const url = scoresUrl(ODDS_SPORTS[code]!);
      const response = await http.get(url, "application/json", { apiKey: this.apiKey });
      const header = (name: string) => {
        const value = response.headers[name];
        return value === undefined ? null : Number(value);
      };
      // Credits are one pool, so the ceiling must see these calls too.
      await sql`insert into odds_quota_log (source_id, used, remaining, last_call)
        values (${ODDS_SOURCE_ID}, ${header("x-requests-used")}, ${header("x-requests-remaining")}, ${header("x-requests-last")})`;
      planned.push({
        logicalPath: `${code}/${this.now().toISOString().slice(0, 13)}.json`, url, ref: `sha256:${sha256(response.body)}`,
        publishedAt: null, upstreamContentId: null, inlineBody: response.body,
      });
    }
    return planned;
  }

  parse(body: Uint8Array, artifact: PlannedArtifact): ParseResult {
    return parseScores(body, artifact.logicalPath.split("/")[0]!);
  }
}
