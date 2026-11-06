import type { Sql } from "postgres";
import { z } from "zod";

import { sha256 } from "../../canonical.js";
import type { AdapterContext, OddsObservation, ParseResult, PlannedArtifact, SourceAdapter } from "../../ingest/types.js";
import { getSource } from "../../registry/sources.js";

export const SOURCE_ID = "the-odds-api-free";

/** Our competition code to the provider's sport key. */
export const ODDS_SPORTS: Readonly<Record<string, string>> = {
  "en.1": "soccer_epl", "es.1": "soccer_spain_la_liga", "it.1": "soccer_italy_serie_a",
  "de.1": "soccer_germany_bundesliga", "fr.1": "soccer_france_ligue_one",
};

/** Credits cost markets times regions. One market in two regions over five leagues is 10 a run. */
export const REGIONS = "us,eu";
export const MARKETS = "h2h";
/** Under the free 500 credits. Reaching this stops collection for the month; it never upgrades. */
export const MONTHLY_CREDIT_CEILING = 450;

const eventSchema = z.object({
  id: z.string(),
  commence_time: z.string(),
  home_team: z.string(),
  away_team: z.string(),
  bookmakers: z.array(z.object({
    key: z.string(),
    last_update: z.string(),
    markets: z.array(z.object({ key: z.string(), outcomes: z.array(z.object({ name: z.string(), price: z.number(), point: z.number().optional() })) })),
  })),
}).passthrough();

export function selectionFor(name: string, home: string, away: string) {
  if (name === home) return "home";
  if (name === away) return "away";
  if (name.toLowerCase() === "draw") return "draw";
  return null;
}

/**
 * Prices worth a row. The full response stays in the stored artifact, so a distant
 * match loses nothing, and the rows last the season inside the free storage.
 */
export const ROW_HORIZON_DAYS = 7;

export function parseOdds(body: Uint8Array, code: string, observedAt?: Date): ParseResult {
  const horizon = observedAt ? observedAt.getTime() + ROW_HORIZON_DAYS * 86_400_000 : Infinity;
  const rows: unknown = JSON.parse(new TextDecoder().decode(body));
  if (!Array.isArray(rows)) throw new Error("The Odds API did not return a list.");
  const odds: OddsObservation[] = [];
  const quarantined: ParseResult["quarantined"] = [];
  rows.forEach((raw, rowIndex) => {
    const parsed = eventSchema.safeParse(raw);
    if (!parsed.success) {
      quarantined.push({ rowIndex, reason: "unreadable event", raw });
      return;
    }
    const event = parsed.data;
    if (Date.parse(event.commence_time) > horizon) return;
    for (const bookmaker of event.bookmakers) {
      for (const market of bookmaker.markets) {
        for (const outcome of market.outcomes) {
          const selection = market.key === "h2h" ? selectionFor(outcome.name, event.home_team, event.away_team) : null;
          if (!selection || outcome.price <= 1) continue;
          odds.push({
            rightsSourceId: SOURCE_ID, fixtureKey: `oddsapi|${event.id}`, providerEventId: event.id, bookmaker: bookmaker.key, market: "1x2", selection,
            decimalOdds: outcome.price, line: null, quotedAt: bookmaker.last_update, homeRaw: event.home_team, awayRaw: event.away_team, commenceTime: event.commence_time, competitionCode: code,
          });
        }
      }
    }
  });
  return { received: odds.length + quarantined.length, fixtures: [], canonical: [], news: [], odds, quarantined };
}

export async function creditsUsedThisMonth(sql: Sql, now: Date) {
  const month = `${now.toISOString().slice(0, 7)}-01`;
  const [row] = await sql<{ used: number | null }[]>`
    select used from odds_quota_log where source_id = ${SOURCE_ID} and recorded_at >= ${month} order by recorded_at desc, id desc limit 1`;
  return row?.used ?? 0;
}

export class CreditCeilingError extends Error {}

/** Requests to the free sports list and paid history are never made: only this path exists. */
export function oddsUrl(sport: string) {
  return `https://api.the-odds-api.com/v4/sports/${sport}/odds?regions=${encodeURIComponent(REGIONS)}&markets=${MARKETS}&oddsFormat=decimal&dateFormat=iso`;
}

/**
 * Prices are snapshots of a moment, so each request is a new observation. The key
 * goes only into the request, never a stored URL, and the provider's own usage
 * count decides when to stop. It cannot spend money: the plan has no overage.
 */
export class OddsApiAdapter implements SourceAdapter {
  readonly source = getSource(SOURCE_ID);
  readonly job = "the-odds-api-free";
  readonly parserVersion = "theoddsapi-2";
  readonly pinnedRef = null;

  constructor(private readonly apiKey: string, private readonly now: () => Date = () => new Date()) {}

  async plan({ http, sql }: AdapterContext): Promise<PlannedArtifact[]> {
    if (!http) throw new Error("The Odds API needs an HTTP client.");
    const planned: PlannedArtifact[] = [];
    for (const [code, sport] of Object.entries(ODDS_SPORTS)) {
      const used = await creditsUsedThisMonth(sql, this.now());
      if (used >= MONTHLY_CREDIT_CEILING) throw new CreditCeilingError(`${used} credits used this month; the ceiling is ${MONTHLY_CREDIT_CEILING}.`);
      const url = oddsUrl(sport);
      const response = await http.get(url, "application/json", { apiKey: this.apiKey });
      const header = (name: string) => {
        const value = response.headers[name];
        return value === undefined ? null : Number(value);
      };
      await sql`insert into odds_quota_log (source_id, used, remaining, last_call)
        values (${SOURCE_ID}, ${header("x-requests-used")}, ${header("x-requests-remaining")}, ${header("x-requests-last")})`;
      planned.push({
        logicalPath: `${code}/${this.now().toISOString().slice(0, 13)}.json`, url, ref: `sha256:${sha256(response.body)}`,
        publishedAt: null, upstreamContentId: null, inlineBody: response.body,
      });
    }
    return planned;
  }

  parse(body: Uint8Array, artifact: PlannedArtifact, observedAt?: Date): ParseResult {
    return parseOdds(body, artifact.logicalPath.split("/")[0]!, observedAt);
  }
}
