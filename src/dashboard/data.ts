import { health } from "../db/standby.js";
import { connect } from "../db/client.js";
import { transferRows } from "../reports/budget.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Sql } from "postgres";

import { LedgerChangedError, verifyLedger } from "../audit/ledger.js";
import { FORECASTERS, calibration, dixonColes, loadBenchmark, matchType, pairedDifference, score, underdogCalibration, type MatchRow } from "../benchmark/market.js";
import { loadResults, resultFor } from "../forward/settle.js";
import { forwardReport } from "../forward/report.js";
import { paperReport } from "../paper/report.js";
import { PROTOCOL_V1 } from "../paper/protocol.js";
import { FORWARD_COMPETITIONS } from "../forward/dataset.js";
import { computeStandings, standingOf } from "./standings.js";
import { matchKey } from "../forward/names.js";
import { clubKey, loadLogos } from "./logos.js";
import { loadNews } from "./news.js";

export const REPOSITORY = "sariserhan/sports-intel";
export const DAILY_WORKFLOW = "daily-collect.yml";

export type Run = { id: number; event: string; status: string; conclusion: string; createdAt: string; startedAt: string; updatedAt: string; headSha: string; url: string };

/** GitHub's own record of each run. If `gh` is missing the page says so and carries on. */
export async function loadRuns(): Promise<Run[] | null> {
  try {
    const { stdout } = await promisify(execFile)("gh", ["run", "list", "--repo", REPOSITORY, "--workflow", "daily-collect.yml", "--limit", "12", "--json", "databaseId,event,status,conclusion,createdAt,startedAt,updatedAt,headSha,url"], { timeout: 20_000 });
    return (JSON.parse(stdout) as Array<Omit<Run, "id"> & { databaseId: number }>).map(({ databaseId, ...run }) => ({ id: databaseId, ...run }));
  } catch {
    return null;
  }
}

export type BetState = "won" | "lost" | "waiting" | "unverified" | "disputed" | "result";

async function loadBets(sql: Sql) {
  const bets = await sql<{ key: string; code: string; season: string; home: string; away: string; selection: string; odds: string; model: string; market: string; expected: string; stake: string; kickoff: Date; won: boolean | null; profit: string | null; ft_home: number | null; ft_away: number | null }[]>`
    select d.fixture_natural_key as key, d.competition_code as code, f.season_label as season, f.home_raw as home, f.away_raw as away, d.selection, d.decimal_odds as odds, d.model_probability as model,
      d.consensus_probability as market, d.expected_value as expected, d.stake, d.commence_time as kickoff, x.won, x.profit, x.ft_home, x.ft_away
    from paper_decisions d
    join lateral (select * from fixture_snapshots s where s.source_id = d.fixture_source_id and s.natural_key = d.fixture_natural_key order by known_at desc limit 1) f on true
    left join paper_settlements x on x.decision_id = d.id
    where d.decision = 'bet' and d.study_id = ${PROTOCOL_V1.study} order by d.commence_time, d.fixture_natural_key`;
  const open = bets.some((bet) => bet.won === null);
  const results = open ? await loadResults(sql) : null;
  return bets.map((bet) => {
    const state: BetState = bet.won === null ? resultFor(results!, bet.code, bet.season, bet.home, bet.away, bet.key).state : bet.won ? "won" : "lost";
    return { code: bet.code, home: bet.home, away: bet.away, selection: bet.selection, odds: Number(bet.odds), model: Number(bet.model), market: Number(bet.market), expected: Number(bet.expected), stake: Number(bet.stake), kickoff: bet.kickoff, profit: bet.profit === null ? null : Number(bet.profit), score: bet.ft_home === null ? null : `${bet.ft_home}-${bet.ft_away}`, state };
  });
}

export function summariseForecasts(rows: readonly MatchRow[]) {
  const settled = rows.filter((row) => row.outcome);
  const scores = FORECASTERS.flatMap((who) => {
    const entry = score(rows, who);
    return entry ? [{ who, ...entry, difference: who === "market" ? null : pairedDifference(rows, who, "market") }] : [];
  });
  const byType = ["favourite", "moderate", "balanced"].map((type) => ({ type, n: settled.filter((row) => matchType(row.market.probabilities) === type).length }));
  return { settled: settled.length, scores, byType, underdogs: underdogCalibration(rows), calibration: FORECASTERS.map((who) => ({ who, buckets: calibration(rows, who) })) };
}

type Features = Record<string, number | null>;
type Forecast = { key: string; code: string; home: string; away: string; kickoff: Date | null; day: string; model: string; market: string; probabilities: Record<string, number>; features: Features | null; outcome: string | null; ft_home: number | null; ft_away: number | null };

/** The model inputs a reader can check: rating gap, expected goals, recent form and rest. */
export type Facts = { ratingGap: number | null; goalsHome: number | null; goalsAway: number | null; overChance: number | null; form: { points: [number, number]; scored: [number, number]; conceded: [number, number] } | null; rest: [number, number] | null };

const facts = (features: Features | null): Facts | null => {
  if (!features) return null;
  const pair = (home: string, away: string): [number, number] | null => (features[home] == null || features[away] == null ? null : [features[home]!, features[away]!]);
  const [points, scored, conceded] = [pair("form_pts_home", "form_pts_away"), pair("form_gf_home", "form_gf_away"), pair("form_ga_home", "form_ga_away")];
  return { ratingGap: features.dr ?? null, goalsHome: features.rate_home ?? null, goalsAway: features.rate_away ?? null, overChance: features.dc_over ?? null, form: points && scored && conceded ? { points, scored, conceded } : null, rest: pair("rest_home", "rest_away") };
};

/** Every frozen forecast, one row per match, beside the market and the study's decision. */
export function arrangePredictions(forecasts: readonly Forecast[], rows: readonly MatchRow[], decisions: ReadonlyArray<{ key: string; decision: string; selection: string | null; odds: string | null }>) {
  const benchmarked = new Map(rows.map((row) => [row.key, row]));
  const decided = new Map(decisions.map((row) => [row.key, row]));
  return [...Map.groupBy(forecasts, (row) => row.key)].map(([key, group]) => {
    const first = group[0]!;
    const find = (model: string, kind: string) => group.find((row) => row.model === model && row.market === kind)?.probabilities ?? null;
    const lightgbm = group.find((row) => row.model === "lightgbm" && row.market === "1x2");
    const decision = decided.get(key);
    const settled = lightgbm?.outcome ?? null;
    // The bookmakers' start time, where one is linked; the schedule's own date otherwise.
    const kickoff = benchmarked.get(key)?.kickoff ?? first.kickoff;
    return {
      key, code: first.code, home: first.home, away: first.away, kickoff, day: kickoff ? kickoff.toISOString().slice(0, 10) : first.day,
      lightgbm: find("lightgbm", "1x2"), elo: find("elo", "1x2"), dixonColes: lightgbm?.features ? dixonColes(lightgbm.features) : null, market: benchmarked.get(key)?.market ?? null, facts: facts(lightgbm?.features ?? null),
      over25: find("lightgbm", "over25")?.yes ?? null, btts: find("lightgbm", "btts")?.yes ?? null,
      decision: decision ? { bet: decision.decision === "bet", selection: decision.selection, odds: decision.odds === null ? null : Number(decision.odds) } : null,
      outcome: settled, score: settled && lightgbm!.ft_home !== null ? `${lightgbm!.ft_home}-${lightgbm!.ft_away}` : null,
    };
  }).sort((a, b) => a.day.localeCompare(b.day) || (a.kickoff?.getTime() ?? 0) - (b.kickoff?.getTime() ?? 0) || a.code.localeCompare(b.code));
}

async function loadPredictions(sql: Sql, rows: readonly MatchRow[]) {
  const forecasts = await sql<Forecast[]>`
    select p.fixture_natural_key as key, f.competition_code as code, f.home_raw as home, f.away_raw as away, f.kickoff_utc as kickoff, coalesce(f.kickoff_local_date::text, p.target_date::text) as day,
      p.model_id as model, p.market, p.probabilities, x.outcome,
      -- The settlement's score: the fixture list can lag behind the result that settled it.
      coalesce(x.ft_home, f.ft_home) as ft_home, coalesce(x.ft_away, f.ft_away) as ft_away,
      case when p.model_id = 'lightgbm' and p.market = '1x2' then p.features end as features
    from prediction_records p
    join lateral (select * from fixture_snapshots s where s.source_id = p.fixture_source_id and s.natural_key = p.fixture_natural_key order by known_at desc limit 1) f on true
    left join prediction_settlements x on x.prediction_id = p.id
    where p.evaluation_kind = 'forward_shadow'`;
  const decisions = await sql<{ key: string; decision: string; selection: string | null; odds: string | null }[]>`
    select fixture_natural_key as key, decision, selection, decimal_odds as odds from paper_decisions where study_id = ${PROTOCOL_V1.study}`;
  return arrangePredictions(forecasts, rows, decisions);
}

/** Every forecast league, whether or not it has a prediction yet, and what it is waiting for. */
async function loadLeagues(sql: Sql) {
  const next = await sql<{ code: string; next: string | null; scheduled: number }[]>`
    select competition_code as code, min(kickoff_local_date)::text as next, count(*)::int as scheduled
    from fixtures_as_of('infinity')
    where source_id = 'openfootball-country' and season_label = '2026-27' and status <> 'finished' and kickoff_local_date >= current_date
      and competition_code = any(${sql.array([...FORWARD_COMPETITIONS], 25)})
    group by 1`;
  const byCode = new Map(next.map((row) => [row.code, row]));
  return FORWARD_COMPETITIONS.map((code) => ({ code, next: byCode.get(code)?.next ?? null, scheduled: byCode.get(code)?.scheduled ?? 0 }));
}

/** Finished matches this season from every results source, for the league table. */
async function loadStandings(sql: Sql) {
  const rows = await sql<{ code: string; home: string; away: string; ft_home: number; ft_away: number }[]>`
    select competition_code as code, home_raw as home, away_raw as away, ft_home, ft_away
    from fixtures_as_of('infinity')
    where source_id in ('wikipedia-results', 'openfootball-football-json', 'openfootball-country') and season_label = '2026-27' and status = 'finished'
      and ft_home is not null and ft_away is not null and home_raw not like '[[%' and away_raw not like '[[%'
      and competition_code = any(${sql.array([...FORWARD_COMPETITIONS], 25)})
    order by case source_id when 'wikipedia-results' then 0 else 1 end`;
  // Wikipedia's matrix carries no dates, so each result takes its date from the schedule.
  const schedule = await sql<{ code: string; home: string; away: string; date: string }[]>`
    select distinct on (competition_code, home_raw, away_raw) competition_code as code, home_raw as home, away_raw as away, kickoff_local_date::text as date
    from fixtures_as_of('infinity')
    where source_id in ('openfootball-country', 'openfootball-football-json') and season_label = '2026-27' and kickoff_local_date is not null
      and competition_code = any(${sql.array([...FORWARD_COMPETITIONS], 25)})
    order by competition_code, home_raw, away_raw, case source_id when 'openfootball-country' then 0 else 1 end`;
  const dates = new Map(schedule.map((row) => [`${row.code}|${matchKey(row.code, row.home)}|${matchKey(row.code, row.away)}`, row.date]));
  return computeStandings(rows.map((row) => ({ ...row, date: dates.get(`${row.code}|${matchKey(row.code, row.home)}|${matchKey(row.code, row.away)}`) ?? null })));
}

async function ledgerState(sql: Sql, baselinePath: string) {
  try {
    const ledger = await verifyLedger(sql, baselinePath, { probe: false });
    return { verified: true as const, forecasts: ledger.forecasts, decisions: ledger.decisions, bets: ledger.bets, oddsRows: ledger.oddsRows, artifacts: ledger.artifacts };
  } catch (error) {
    if (error instanceof LedgerChangedError) return { verified: false as const, message: error.message };
    throw error;
  }
}

/** Same checks for the model snapshot and the dashboard, without fetching unrelated panels twice. */
export async function loadForecastInputs(sql: Sql, rows: readonly MatchRow[]) {
  const standings = await loadStandings(sql);
  const forecast = await loadPredictions(sql, rows);
  const news = await loadNews(sql, forecast, new Date());
  return forecast.map((match) => ({
    ...match, table: { home: standingOf(standings, match.code, match.home), away: standingOf(standings, match.code, match.away) },
    // Only for matches still to play: a finished match's team news is history.
    news: news.get(match.key) ?? null,
  }));
}

export type Prepared = { benchmark: Awaited<ReturnType<typeof loadBenchmark>>; inputs: Awaited<ReturnType<typeof loadForecastInputs>> };
export async function loadDashboard(sql: Sql, baselinePath: string, runsLoader = loadRuns, prepared?: Prepared) {
  const [paper, forward, benchmark, bets, ledger, runs, transfer] = [await paperReport(sql), await forwardReport(sql), prepared?.benchmark ?? await loadBenchmark(sql), await loadBets(sql), await ledgerState(sql, baselinePath), await runsLoader(),
    await transferRows(sql)];
  const logos = await loadLogos(sql, FORWARD_COMPETITIONS);
  const predictions = (prepared?.inputs ?? await loadForecastInputs(sql, benchmark.rows)).map(match => ({
    ...match,
    logos: { home: logos.clubs[clubKey(match.code, match.home)] ?? null, away: logos.clubs[clubKey(match.code, match.away)] ?? null },
  }));
  const leagues = await loadLeagues(sql);
  let recovery: Awaited<ReturnType<typeof health>> | undefined;
  if (process.env.DATABASE_BACKUP_URL && process.env.INTEL_DATABASE_URL) {
    const backup = connect(process.env.DATABASE_BACKUP_URL);
    try { recovery = await health(sql,backup); }
    finally { await backup.end({timeout:1}); }
  }
  return {
    ...(recovery ? { recovery } : {}), loadedAt: new Date(), paper, forward, bets, ledger, runs, predictions, leagues, leagueLogos: logos.leagues, counts: benchmark.counts, forecasts: summariseForecasts(benchmark.rows),
    transfer: transfer.map((row) => ({ kind: row.kind, runs: Number(row.runs), bytes: Number(row.bytes) })),
  };
}

export type Dashboard = Awaited<ReturnType<typeof loadDashboard>>;
