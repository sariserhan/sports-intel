import type { Sql } from "postgres";

import { disputedPairs, openLigaDbName } from "../reports/crosscheck.js";
import { OPENLIGADB_LEAGUES } from "../sources/openligadb/adapter.js";
import { matchKey } from "./names.js";

const CLASSES: Readonly<Record<string, readonly string[]>> = { "1x2": ["home", "draw", "away"], over25: ["yes", "no"], btts: ["yes", "no"] };

export function actualClass(market: string, home: number, away: number) {
  if (market === "1x2") return home > away ? "home" : home === away ? "draw" : "away";
  if (market === "over25") return home + away > 2.5 ? "yes" : "no";
  if (market === "btts") return home > 0 && away > 0 ? "yes" : "no";
  throw new Error(`Unknown market ${market}.`);
}

/** Log loss, Brier, and whether the most likely class happened. */
export function scoreProbabilities(market: string, probabilities: Record<string, number>, actual: string) {
  const classes = CLASSES[market]!;
  const stated = probabilities[actual] ?? 0;
  const brier = classes.reduce((sum, name) => sum + ((probabilities[name] ?? 0) - (name === actual ? 1 : 0)) ** 2, 0);
  const pick = [...classes].sort((left, right) => (probabilities[right] ?? 0) - (probabilities[left] ?? 0))[0];
  return { logLoss: -Math.log(Math.max(stated, 1e-12)), brier, correct: pick === actual };
}

type Second = { source: string; ft_home: number; ft_away: number };
export type Results = { byPair: Map<string, { ft_home: number; ft_away: number }>; disputed: Set<string>; secondByPair: Map<string, Second[]>; secondByFixture: Map<string, Second[]> };

function add<K>(map: Map<K, Second[]>, key: K, second: Second) {
  map.set(key, [...(map.get(key) ?? []), second]);
}

export async function loadResults(sql: Sql): Promise<Results> {
  const wiki = await sql<{ code: string; season: string; home: string; away: string; ft_home: number; ft_away: number }[]>`
    select competition_code as code, season_label as season, home_raw as home, away_raw as away, ft_home, ft_away from fixtures_as_of('infinity')
    where source_id = 'wikipedia-results' and status = 'finished' and home_raw not like '[[%' and away_raw not like '[[%'`;
  const secondByPair = new Map<string, Second[]>();
  for (const [shortcut, code] of Object.entries(OPENLIGADB_LEAGUES)) {
    const rows = await sql<{ season: string; home: string; away: string; ft_home: number; ft_away: number }[]>`
      select season_label as season, home_raw as home, away_raw as away, ft_home, ft_away from fixtures_as_of('infinity')
      where source_id = 'openligadb' and competition_code = ${shortcut} and status = 'finished'`;
    for (const row of rows) add(secondByPair, `${code}|${row.season}|${openLigaDbName(code, row.home)}|${openLigaDbName(code, row.away)}`, { source: "openligadb", ft_home: row.ft_home, ft_away: row.ft_away });
  }
  const scores = await sql<{ fixture: string; ft_home: number; ft_away: number }[]>`
    select l.fixture_natural_key as fixture, f.ft_home, f.ft_away from fixtures_as_of('infinity') f
    join current_odds_links l on l.state = 'matched' and f.natural_key = 'oddsapi|' || l.provider_event_id
    where f.source_id = 'the-odds-api-scores' and f.status = 'finished'`;
  const secondByFixture = new Map<string, Second[]>();
  for (const row of scores) add(secondByFixture, row.fixture, { source: "the-odds-api-scores", ft_home: row.ft_home, ft_away: row.ft_away });
  return {
    secondByPair, secondByFixture,
    byPair: new Map(wiki.map((row) => [`${row.code}|${row.season}|${matchKey(row.code, row.home)}|${matchKey(row.code, row.away)}`, row])),
    disputed: await disputedPairs(sql),
  };
}

/** A result counts only once a second source agrees. A disagreement waits for a person. */
export function resultFor(results: Results, code: string, season: string, home: string, away: string, fixtureKey: string) {
  const pair = `${matchKey(code, home)}|${matchKey(code, away)}`;
  if (results.disputed.has(`${code}|${pair}`)) return { state: "disputed" as const };
  const found = results.byPair.get(`${code}|${season}|${pair}`);
  if (!found) return { state: "waiting" as const };
  const seconds = [...(results.secondByPair.get(`${code}|${season}|${pair}`) ?? []), ...(results.secondByFixture.get(fixtureKey) ?? [])];
  if (seconds.length === 0) return { state: "unverified" as const };
  if (seconds.some((second) => second.ft_home !== found.ft_home || second.ft_away !== found.ft_away)) return { state: "disputed" as const };
  return { state: "result" as const, ftHome: found.ft_home, ftAway: found.ft_away, corroboratedBy: [...new Set(seconds.map((second) => second.source))].sort().join(",") };
}

/**
 * Scores predictions once results exist. It adds a settlement row and never touches
 * the prediction. A result needs a day of settling time and a second source, and disputed ones wait.
 */
export async function settleForward(sql: Sql, today = new Date()) {
  const open = await sql<{ id: string; fixture_natural_key: string; market: string; probabilities: Record<string, number>; target_date: string; code: string; season: string; home: string; away: string }[]>`
    select p.id, p.fixture_natural_key, p.market, p.probabilities, p.target_date::text, f.competition_code as code, f.season_label as season, f.home_raw as home, f.away_raw as away
    from prediction_records p
    join lateral (select * from fixture_snapshots s where s.source_id = p.fixture_source_id and s.natural_key = p.fixture_natural_key order by known_at desc limit 1) f on true
    where p.evaluation_kind = 'forward_shadow' and p.target_date < ${today.toISOString().slice(0, 10)}
      and not exists (select 1 from prediction_settlements x where x.prediction_id = p.id)`;
  if (open.length === 0) return { open: 0, settled: 0, waiting: 0, unverified: 0, disputed: 0 };

  const results = await loadResults(sql);
  const counts = { open: open.length, settled: 0, waiting: 0, unverified: 0, disputed: 0 };
  for (const row of open) {
    const found = resultFor(results, row.code, row.season, row.home, row.away, row.fixture_natural_key);
    if (found.state !== "result") {
      counts[found.state] += 1;
      continue;
    }
    const actual = actualClass(row.market, found.ftHome, found.ftAway);
    const score = scoreProbabilities(row.market, row.probabilities, actual);
    await sql`insert into prediction_settlements (prediction_id, ft_home, ft_away, outcome, log_loss, brier, correct, result_source_id, corroborated_by)
      values (${row.id}, ${found.ftHome}, ${found.ftAway}, ${actual}, ${score.logLoss}, ${score.brier}, ${score.correct}, 'wikipedia-results', ${found.corroboratedBy}) on conflict do nothing`;
    counts.settled += 1;
  }
  return counts;
}
