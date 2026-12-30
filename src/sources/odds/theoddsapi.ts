import type { Sql } from "postgres";
import { z } from "zod";

import { OddsQuotaExhausted } from "../../ingest/http.js";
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
/** Use the full free allowance. Reaching this stops collection for the month; it never upgrades. */
export const MONTHLY_CREDIT_CEILING = 500;
/** One money line each for NBA, NHL, NFL and MLB before optional markets. */
export const US_RESERVE = 4;
const PRICE_COST = REGIONS.split(",").length * MARKETS.split(",").length;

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

/** Freeze the day's share at midnight UTC. Unspent credits roll forward, not into reruns. */
export function dailyCreditsLeft(now: Date, opening: number, used: number) {
  const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const daysLeft = lastDay - now.getUTCDate() + 1;
  const allowance = Math.floor((MONTHLY_CREDIT_CEILING - opening) / daysLeft);
  return Math.max(0, opening + allowance - used);
}

/** All three collectors log the same provider counter, including repeat runs. */
export async function creditBudget(sql: Sql, now: Date) {
  const today = now.toISOString().slice(0, 10);
  const month = today.slice(0, 7) + "-01T00:00:00Z";
  const [row] = await sql<{ used: number; opening: number }[]>`
    select coalesce(max(used), 0) as used,
           coalesce(max(used) filter (where recorded_at < ${today + "T00:00:00Z"}), 0) as opening
    from odds_quota_log where source_id = ${SOURCE_ID} and recorded_at >= ${month}`;
  const { used, opening } = row!;
  return { used, left: dailyCreditsLeft(now, opening, used) };
}

export async function creditsUsedThisMonth(sql: Sql, now: Date) {
  return (await creditBudget(sql, now)).used;
}

/** Charge the planned cost conservatively if the provider omits usage headers. */
export async function recordCredits(sql: Sql, headers: Record<string, string>, before: number, cost: number) {
  const read = (key: string) => {
    const value = headers[key];
    return value && /^\d+$/.test(value) ? Number(value) : null;
  };
  const remaining = read("x-requests-remaining");
  const last = read("x-requests-last") ?? cost;
  const used = read("x-requests-used") ?? (remaining === null ? before + last : MONTHLY_CREDIT_CEILING - remaining);
  await sql`insert into odds_quota_log (source_id, used, remaining, last_call)
    values (${SOURCE_ID}, ${used}, ${remaining}, ${last})`;
  return last;
}

export async function requestOdds(sql: Sql, http: NonNullable<AdapterContext["http"]>, url: string, apiKey: string, used: number, cost: number) {
  try {
    const response = await http.get(url, "application/json", { apiKey });
    const spent = await recordCredits(sql, response.headers, used, cost);
    return { body: response.body, spent };
  } catch (error) {
    if (!(error instanceof OddsQuotaExhausted)) throw error;
    await recordCredits(sql, { "x-requests-remaining": "0" }, used, 0);
    return null;
  }
}

// A missing schedule is not proof of a break. Try unknown leagues after confirmed fixtures.
export function leagueOrder(next: Record<string, number>, now: Date) {
  const horizon = now.getTime() + 72 * 3_600_000;
  return Object.entries(ODDS_SPORTS)
    .filter(([code]) => next[code] === undefined || next[code]! <= horizon)
    .sort(([a], [b]) => (next[a] ?? Infinity) - (next[b] ?? Infinity));
}

async function upcomingLeagues(sql: Sql, now: Date) {
  const rows = await sql<{ code: string; kickoff: Date }[]>`
    select competition_code as code, min(coalesce(kickoff_utc,
      (kickoff_local_date + time '23:59:59') at time zone 'UTC')) as kickoff
    from fixtures_as_of('infinity')
    where status = 'scheduled' and source_id = 'openfootball-football-json'
      and coalesce(kickoff_utc, (kickoff_local_date + time '23:59:59') at time zone 'UTC') > ${now}
    group by competition_code`;
  return leagueOrder(Object.fromEntries(rows.map(r => [r.code, r.kickoff.getTime()])), now);
}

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
    for (const [code, sport] of await upcomingLeagues(sql, this.now())) {
      const { used, left } = await creditBudget(sql, this.now());
      if (left < PRICE_COST + US_RESERVE) break;
      const url = oddsUrl(sport);
      const response = await requestOdds(sql, http, url, this.apiKey, used, PRICE_COST);
      if (!response) break;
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
