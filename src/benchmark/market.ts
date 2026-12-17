import { changedGroups } from "../db/transfer-cache.js";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Sql } from "postgres";

import { scoreProbabilities } from "../forward/settle.js";
import { type BookQuotes, type Selection, SELECTIONS, buildConsensus } from "../paper/decide.js";
import { seeded } from "../paper/report.js";
import { MARKET_INFO_V1 } from "./protocol.js";

export type Probabilities = Record<Selection, number>;
export type Quote = { bookmaker: string; selection: Selection; price: number; observedAt: Date; quotedAt: Date | null };
export type Snapshot = { probabilities: Probabilities; books: number; observedAt: Date };

const MINIMUM_BOOKS = MARKET_INFO_V1.market.minimumBooks;
/** Fewer than this, and figures are marked as too few to read. */
const MIN_SAMPLE = 100;
const FIRST_COHORT_BEFORE = new Date(MARKET_INFO_V1.excluded.firstCohortBefore);

/**
 * Consensus from one snapshot, so books from different moments never mix. A quote
 * is eligible only if it was seen, and stamped by the book, before kickoff.
 */
export function marketAt(quotes: readonly Quote[], kickoff: Date, latest: Date = kickoff): Snapshot | null {
  const eligible = quotes.filter((quote) => quote.observedAt < kickoff && quote.observedAt <= latest && (quote.quotedAt === null || quote.quotedAt < kickoff));
  if (eligible.length === 0) return null;
  const observedAt = new Date(Math.max(...eligible.map((quote) => quote.observedAt.getTime())));
  const current = eligible.filter((quote) => quote.observedAt.getTime() === observedAt.getTime());
  const books: BookQuotes[] = [...Map.groupBy(current, (quote) => quote.bookmaker)].map(([bookmaker, rows]) => ({
    bookmaker, prices: Object.fromEntries(rows.map((row) => [row.selection, row.price])),
  }));
  const consensus = buildConsensus(books);
  if (!consensus || consensus.books < MINIMUM_BOOKS) return null;
  return { probabilities: consensus.probabilities, books: consensus.books, observedAt };
}

export type MatchRow = {
  key: string; code: string; kickoff: Date; firstCohort: boolean; outcome: Selection | null; predictedAt: Date; targetDate: string; featureCutoff: Date;
  market: Snapshot; aligned: Snapshot | null; forecasts: Record<"lightgbm" | "elo" | "dixon_coles", Probabilities>; claims: number;
};

export type Forecaster = "market" | "lightgbm" | "elo" | "dixon_coles";
export const FORECASTERS: readonly Forecaster[] = ["market", "lightgbm", "elo", "dixon_coles"];
export const stated = (row: MatchRow, who: Forecaster) => (who === "market" ? row.market.probabilities : row.forecasts[who]);

/** The goal model is stored as a feature of the frozen forecast, so it dates from the same moment. */
export function dixonColes(features: Record<string, number | null>): Probabilities | null {
  const home = features.dc_home;
  const draw = features.dc_draw;
  const away = features.dc_away;
  if (home == null || draw == null || away == null) return null;
  const total = home + draw + away;
  return { home: home / total, draw: draw / total, away: away / total };
}

export function weekOf(date: Date) {
  const monday = new Date(date);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return monday.toISOString().slice(0, 10);
}

export function score(rows: readonly MatchRow[], who: Forecaster) {
  const settled = rows.filter((row) => row.outcome);
  if (settled.length === 0) return null;
  const scores = settled.map((row) => scoreProbabilities("1x2", stated(row, who), row.outcome!));
  return {
    n: settled.length,
    logLoss: scores.reduce((sum, entry) => sum + entry.logLoss, 0) / settled.length,
    brier: scores.reduce((sum, entry) => sum + entry.brier, 0) / settled.length,
  };
}

/** Whole weeks are resampled, because matches in a round are not independent. */
export function pairedDifference(rows: readonly MatchRow[], left: Forecaster, right: Forecaster, draws = 4000, seed = 11) {
  const settled = rows.filter((row) => row.outcome);
  if (settled.length === 0) return null;
  const loss = (row: MatchRow, who: Forecaster) => scoreProbabilities("1x2", stated(row, who), row.outcome!).logLoss;
  const weeks = [...Map.groupBy(settled.map((row) => ({ week: weekOf(row.kickoff), difference: loss(row, left) - loss(row, right) })), (entry) => entry.week).values()].map((group) => group.map((entry) => entry.difference));
  const all = weeks.flat();
  const mean = all.reduce((sum, value) => sum + value, 0) / all.length;
  if (weeks.length < 5) return { n: all.length, weeks: weeks.length, mean, low: null, high: null };
  const random = seeded(seed);
  const means = Array.from({ length: draws }, () => {
    let total = 0;
    let count = 0;
    for (let index = 0; index < weeks.length; index += 1) {
      const week = weeks[Math.floor(random() * weeks.length)]!;
      for (const value of week) total += value;
      count += week.length;
    }
    return total / count;
  }).sort((one, two) => one - two);
  return { n: all.length, weeks: weeks.length, mean, low: means[Math.floor(draws * 0.025)]!, high: means[Math.floor(draws * 0.975)]! };
}

export function matchType(market: Probabilities) {
  const top = Math.max(market.home, market.away);
  return top >= 0.55 ? "favourite" : top < 0.45 ? "balanced" : "moderate";
}

/** The team the market rates lower, and its side. */
export function underdogSide(market: Probabilities): "home" | "away" {
  return market.home < market.away ? "home" : "away";
}

const UNDERDOG_BUCKETS: ReadonlyArray<[number, number]> = [[0, 0.15], [0.15, 0.25], [0.25, 0.35], [0.35, 0.5]];
const EDGES = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 1.01];

export function underdogCalibration(rows: readonly MatchRow[]) {
  const settled = rows.filter((row) => row.outcome);
  return UNDERDOG_BUCKETS.flatMap(([low, high]) => {
    const inside = settled.filter((row) => {
      const price = row.market.probabilities[underdogSide(row.market.probabilities)];
      return price >= low && price < high;
    });
    if (inside.length === 0) return [];
    const average = (who: Forecaster) => inside.reduce((sum, row) => sum + stated(row, who)[underdogSide(row.market.probabilities)], 0) / inside.length;
    return [{
      bucket: `${low.toFixed(2)}-${high.toFixed(2)}`, n: inside.length, market: average("market"), lightgbm: average("lightgbm"), elo: average("elo"), dixon_coles: average("dixon_coles"),
      observed: inside.filter((row) => row.outcome === underdogSide(row.market.probabilities)).length / inside.length,
    }];
  });
}

export function calibration(rows: readonly MatchRow[], who: Forecaster) {
  const pairs = rows.filter((row) => row.outcome).flatMap((row) => SELECTIONS.map((selection) => ({ p: stated(row, who)[selection], hit: row.outcome === selection })));
  return EDGES.slice(0, -1).flatMap((low, index) => {
    const high = EDGES[index + 1]!;
    const inside = pairs.filter((pair) => pair.p >= low && pair.p < high);
    if (inside.length === 0) return [];
    return [{ bucket: `${low.toFixed(1)}-${Math.min(high, 1).toFixed(1)}`, n: inside.length, predicted: inside.reduce((sum, pair) => sum + pair.p, 0) / inside.length, observed: inside.filter((pair) => pair.hit).length / inside.length }];
  });
}

type ForecastRow = {
  key: string; code: string | null; event: string | null; kickoff: Date | null; model: string; probabilities: Probabilities; predicted_at: Date; target_date: string; feature_cutoff_at: Date;
  features: Record<string, number | null> | null; outcome: Selection | null;
};

export async function loadBenchmark(sql: Sql) {
  const forecasts = await sql<ForecastRow[]>`
    select p.fixture_natural_key as key, l.competition_code as code, l.provider_event_id as event, l.commence_time as kickoff, p.model_id as model, p.probabilities, p.predicted_at,
      p.target_date::date::text as target_date, p.feature_cutoff_at,
      case when p.model_id = 'lightgbm' and p.features is not null then
        json_build_object('dc_home', p.features->'dc_home', 'dc_draw', p.features->'dc_draw', 'dc_away', p.features->'dc_away') end as features, x.outcome
    from prediction_records p
    left join current_odds_links l on l.state = 'matched' and l.fixture_natural_key = p.fixture_natural_key
    left join prediction_settlements x on x.prediction_id = p.id
    where p.evaluation_kind = 'forward_shadow' and p.market = '1x2'`;
  const byKey = Map.groupBy(forecasts, (row) => row.key);
  const events = [...new Set(forecasts.flatMap((row) => (row.event ? [row.event] : [])))];

  // Only the two snapshots each match needs, so the report does not read every price.
  type Price = { event: string; bookmaker: string; selection: Selection; price: string; observed_at: Date; quoted_at: Date | null };
  const prices = sql<Price[]>`
    with chosen as (
      select l.provider_event_id as event, l.commence_time as kickoff, min(p.predicted_at) as forecast
      from current_odds_links l join prediction_records p on p.fixture_natural_key = l.fixture_natural_key and p.evaluation_kind = 'forward_shadow' and p.market = '1x2'
      where l.state = 'matched' group by 1, 2
    ), moments as (
      select c.event, max(r.observed_at) filter (where r.observed_at < c.kickoff) as latest, max(r.observed_at) filter (where r.observed_at <= c.forecast and r.observed_at < c.kickoff) as aligned
      from chosen c join odds_event_runs r on r.provider_event_id = c.event and r.market = '1x2' group by 1
    ), wanted as (
      select event, latest as at from moments where latest is not null
      union select event, aligned from moments where aligned is not null
    )
    -- A price is stored only when it changes (migration 0023): a book's price at a run is its newest
    -- stored one at or before it, for the books that run lists as quoting the game.
    select w.event, q.bookmaker, q.selection, q.price, w.at as observed_at, q.quoted_at
    from wanted w join odds_event_runs r on r.provider_event_id = w.event and r.market = '1x2' and r.observed_at = w.at
    cross join lateral (
      select distinct on (o.bookmaker, o.selection) o.bookmaker, o.selection, o.decimal_odds as price, o.quoted_at
      from odds_snapshots o
      where o.fixture_natural_key = r.fixture_natural_key and o.market = '1x2' and o.bookmaker = any(r.bookmakers) and o.observed_at <= w.at
      order by o.bookmaker, o.selection, o.observed_at desc
    ) q`;
  const quotes = events.length === 0 ? [] : process.env.INTEL_CACHE_KEY
    ? (await changedGroups<Price>(sql, "prices", prices, "event"))
      .map(q => ({ ...q, observed_at: new Date(q.observed_at), quoted_at: q.quoted_at && new Date(q.quoted_at) }))
    : await prices;
  const quotesByEvent = Map.groupBy(quotes.map((row) => ({ event: row.event, bookmaker: row.bookmaker, selection: row.selection, price: Number(row.price), observedAt: row.observed_at, quotedAt: row.quoted_at })), (row) => row.event);

  const claims = await sql<{ key: string; known_at: Date }[]>`
    select f.fixture_natural_key as key, e.known_at from usable_availability_claims(now(), 'research', 'prospective') e join news_event_fixtures f on f.event_id = e.id`;
  const claimsByKey = Map.groupBy(claims, (row) => row.key);

  const counts = { fixtures: byKey.size, unlinked: 0, forecastAfterKickoff: 0, noMarket: 0, incomplete: 0, usable: 0, settled: 0, quotesAfterKickoff: 0 };
  const rows: MatchRow[] = [];
  for (const [key, group] of byKey) {
    const first = group[0]!;
    if (!first.kickoff || !first.code || !first.event) {
      counts.unlinked += 1;
      continue;
    }
    if (group.some((row) => row.predicted_at >= first.kickoff!)) {
      counts.forecastAfterKickoff += 1;
      continue;
    }
    const held = quotesByEvent.get(first.event) ?? [];
    counts.quotesAfterKickoff += held.filter((quote) => quote.observedAt >= first.kickoff!).length;
    const market = marketAt(held, first.kickoff);
    if (!market) {
      counts.noMarket += 1;
      continue;
    }
    const lightgbm = group.find((row) => row.model === "lightgbm");
    const elo = group.find((row) => row.model === "elo");
    const goals = lightgbm?.features ? dixonColes(lightgbm.features) : null;
    if (!lightgbm || !elo || !goals) {
      counts.incomplete += 1;
      continue;
    }
    counts.usable += 1;
    if (lightgbm.outcome) counts.settled += 1;
    rows.push({
      key, code: first.code, kickoff: first.kickoff, firstCohort: lightgbm.predicted_at < FIRST_COHORT_BEFORE, outcome: lightgbm.outcome, predictedAt: lightgbm.predicted_at,
      targetDate: lightgbm.target_date, featureCutoff: lightgbm.feature_cutoff_at, market, aligned: marketAt(held, first.kickoff, lightgbm.predicted_at),
      forecasts: { lightgbm: lightgbm.probabilities, elo: elo.probabilities, dixon_coles: goals },
      claims: (claimsByKey.get(key) ?? []).filter((claim) => claim.known_at < market.observedAt).length,
    });
  }
  return { rows, counts };
}

const f3 = (value: number) => value.toFixed(4);
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const few = (n: number) => (n < MIN_SAMPLE ? " (too few)" : "");
const interval = (entry: ReturnType<typeof pairedDifference>) => (entry === null ? "no settled matches" : entry.low === null ? `${f3(entry.mean)}, under 5 weeks` : `${f3(entry.mean)} (${f3(entry.low)} to ${f3(entry.high!)})`);

function scoreTable(rows: readonly MatchRow[], label: string, groups: ReadonlyArray<[string, readonly MatchRow[]]>) {
  const lines = [`| ${label} | Matches | Market log loss | LightGBM | Elo | Dixon-Coles | Market Brier | LightGBM | Elo | Dixon-Coles |`, "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"];
  for (const [name, group] of groups) {
    const scores = FORECASTERS.map((who) => score(group, who));
    if (!scores[0]) continue;
    lines.push(`| ${name} | ${scores[0].n}${few(scores[0].n)} | ${scores.map((entry) => f3(entry!.logLoss)).join(" | ")} | ${scores.map((entry) => f3(entry!.brier)).join(" | ")} |`);
  }
  return lines;
}

export function renderBenchmark({ rows, counts }: Awaited<ReturnType<typeof loadBenchmark>>) {
  const hours = (from: Date, to: Date) => (to.getTime() - from.getTime()) / 3_600_000;
  const moved = rows.filter((row) => row.kickoff.toISOString().slice(0, 10) !== row.targetDate);
  const mean = (values: readonly number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
  const later = rows.filter((row) => !row.firstCohort);
  const settled = rows.filter((row) => row.outcome);
  const aligned = settled.filter((row) => row.aligned).map((row) => ({ ...row, market: row.aligned! }));
  const withClaims = rows.filter((row) => row.claims > 0);
  const withoutClaims = rows.filter((row) => row.claims === 0);
  return [
    "### Market benchmark", "",
    "Probability quality only, with no bets. Every forecaster is scored on the same matches. The market is the newest complete snapshot before kickoff, which often postdates the forecast. That favours the market, on purpose.", "",
    `- Forecast fixtures: ${counts.fixtures}. Usable: ${counts.usable}. Settled: ${counts.settled}.`,
    `- Excluded: ${counts.unlinked} with no odds link, ${counts.noMarket} with no complete market, ${counts.forecastAfterKickoff} forecast after kickoff, ${counts.incomplete} missing a model.`,
    `- Quotes observed at or after kickoff that reached a comparison: ${counts.quotesAfterKickoff}.`, "",
    ...(settled.length
      ? [
        ...scoreTable(rows, "League", [["All", rows], ["First 45", rows.filter((row) => row.firstCohort)], ["Later matches", later], ...[...Map.groupBy(rows, (row) => row.code)].sort(([one], [two]) => one.localeCompare(two))]), "",
        ...scoreTable(rows, "Match type", ["favourite", "moderate", "balanced"].map((type) => [type, rows.filter((row) => matchType(row.market.probabilities) === type)] as [string, MatchRow[]])), "",
        "A favourite match has a team at 55% or more on the market, and a balanced one has neither team at 45%.", "",
        "Log loss difference against the market, where negative favours the forecaster. Intervals resample whole weeks:", "",
        "| Forecaster | Matches | Weeks | Difference |", "| --- | ---: | ---: | ---: |",
        ...(["lightgbm", "elo", "dixon_coles"] as const).map((who) => {
          const entry = pairedDifference(rows, who, "market");
          return `| ${who} | ${entry?.n ?? 0}${few(entry?.n ?? 0)} | ${entry?.weeks ?? 0} | ${interval(entry)} |`;
        }), "",
        ...(aligned.length ? [`With the market as it stood when each forecast was made (${aligned.length} matches${few(aligned.length)}): LightGBM minus market ${interval(pairedDifference(aligned, "lightgbm", "market"))}.`, ""] : []),
        "Underdogs, meaning the team the market rates lower:", "",
        "| Market probability | Matches | Market | LightGBM | Elo | Dixon-Coles | Observed |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
        ...underdogCalibration(rows).map((row) => `| ${row.bucket} | ${row.n}${few(row.n)} | ${pct(row.market)} | ${pct(row.lightgbm)} | ${pct(row.elo)} | ${pct(row.dixon_coles)} | ${pct(row.observed)} |`), "",
        "Calibration, by each forecaster's own stated probability:", "",
        "| Forecaster | Bucket | Outcomes | Predicted | Observed |", "| --- | --- | ---: | ---: | ---: |",
        ...FORECASTERS.flatMap((who) => calibration(rows, who).map((row) => `| ${who} | ${row.bucket} | ${row.n} | ${pct(row.predicted)} | ${pct(row.observed)} |`)), "",
      ]
      : ["No match is settled yet, so nothing is scored.", ""]),
    "#### Timing", "",
    `- Kickoff date differs from the forecast's target date: ${moved.length} of ${rows.length}.`,
    `- Mean hours from feature cutoff to kickoff: ${mean(rows.map((row) => hours(row.featureCutoff, row.kickoff))).toFixed(1)}.`,
    `- Mean hours from forecast to kickoff: ${mean(rows.map((row) => hours(row.predictedAt, row.kickoff))).toFixed(1)}.`,
    `- Mean hours from market snapshot to kickoff: ${mean(rows.map((row) => hours(row.market.observedAt, row.kickoff))).toFixed(1)}.`, "",
    "#### News, exploratory", "",
    `Availability claims known before the market snapshot: ${withClaims.length} matches with one, ${withoutClaims.length} without. News never changes a frozen forecast, and this supports no claim.`, "",
    ...(score(withClaims, "market") && score(withoutClaims, "market")
      ? ["| Matches | Settled | Market log loss | LightGBM minus market |", "| --- | ---: | ---: | ---: |",
        ...([["With a claim", withClaims], ["Without", withoutClaims]] as const).map(([name, group]) => `| ${name} | ${score(group, "market")!.n}${few(score(group, "market")!.n)} | ${f3(score(group, "market")!.logLoss)} | ${interval(pairedDifference(group, "lightgbm", "market"))} |`), ""]
      : []),
  ].join("\n");
}

/** What the combination research reads. It carries only derived probabilities, never quotes. */
export async function exportBenchmark(sql: Sql, directory: string) {
  const { rows, counts } = await loadBenchmark(sql);
  const [freeze] = await sql<{ frozen_at: Date; config: unknown }[]>`select frozen_at, config from forecast_study_freezes where study_id = ${MARKET_INFO_V1.study}`;
  await mkdir(directory, { recursive: true });
  const columns = ["key", "code", "kickoff", "week", "first_cohort", "outcome", ...["market", "lightgbm"].flatMap((who) => SELECTIONS.map((selection) => `${who}_${selection}`))];
  const lines = rows.map((row) => [JSON.stringify(row.key), row.code, row.kickoff.toISOString(), weekOf(row.kickoff), row.firstCohort ? 1 : 0, row.outcome ?? "",
    ...SELECTIONS.map((selection) => row.market.probabilities[selection]), ...SELECTIONS.map((selection) => row.forecasts.lightgbm[selection])].join(","));
  await writeFile(join(directory, "market-info.csv"), [columns.join(","), ...lines].join("\n") + "\n");
  await writeFile(join(directory, "market-info.json"), JSON.stringify({ protocol: MARKET_INFO_V1, freeze: freeze ?? null }));
  return counts;
}
