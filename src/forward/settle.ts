import type { Sql } from "postgres";

import { disputedPairs } from "../reports/crosscheck.js";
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

/**
 * Scores predictions once results exist. It adds a settlement row and never touches
 * the prediction. A result needs a day of settling time, and disputed ones wait.
 */
export async function settleForward(sql: Sql, today = new Date()) {
  const open = await sql<{ id: string; fixture_natural_key: string; market: string; probabilities: Record<string, number>; target_date: string; code: string; season: string; home: string; away: string }[]>`
    select p.id, p.fixture_natural_key, p.market, p.probabilities, p.target_date::text, f.competition_code as code, f.season_label as season, f.home_raw as home, f.away_raw as away
    from prediction_records p
    join lateral (select * from fixture_snapshots s where s.source_id = p.fixture_source_id and s.natural_key = p.fixture_natural_key order by known_at desc limit 1) f on true
    where p.evaluation_kind = 'forward_shadow' and p.target_date < ${today.toISOString().slice(0, 10)}
      and not exists (select 1 from prediction_settlements x where x.prediction_id = p.id)`;
  if (open.length === 0) return { open: 0, settled: 0, waiting: 0, disputed: 0 };

  const wiki = await sql<{ code: string; season: string; home: string; away: string; ft_home: number; ft_away: number }[]>`
    select competition_code as code, season_label as season, home_raw as home, away_raw as away, ft_home, ft_away from fixtures_as_of('infinity')
    where source_id = 'wikipedia-results' and status = 'finished' and home_raw not like '[[%' and away_raw not like '[[%'`;
  const results = new Map(wiki.map((row) => [`${row.code}|${row.season}|${matchKey(row.code, row.home)}|${matchKey(row.code, row.away)}`, row]));
  const disputed = await disputedPairs(sql);

  const counts = { open: open.length, settled: 0, waiting: 0, disputed: 0 };
  for (const row of open) {
    const pair = `${matchKey(row.code, row.home)}|${matchKey(row.code, row.away)}`;
    if (disputed.has(`${row.code}|${pair}`)) {
      counts.disputed += 1;
      continue;
    }
    const result = results.get(`${row.code}|${row.season}|${pair}`);
    if (!result) {
      counts.waiting += 1;
      continue;
    }
    const actual = actualClass(row.market, result.ft_home, result.ft_away);
    const score = scoreProbabilities(row.market, row.probabilities, actual);
    await sql`insert into prediction_settlements (prediction_id, ft_home, ft_away, outcome, log_loss, brier, correct, result_source_id)
      values (${row.id}, ${result.ft_home}, ${result.ft_away}, ${actual}, ${score.logLoss}, ${score.brier}, ${score.correct}, 'wikipedia-results') on conflict do nothing`;
    counts.settled += 1;
  }
  return counts;
}
