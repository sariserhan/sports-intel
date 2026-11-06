import type { Sql } from "postgres";

/** Fewer than this, and a league's figures are shown as too few to read. */
export const MIN_SAMPLE = 100;

export async function forwardReport(sql: Sql) {
  const [totals] = await sql<{ predictions: string; fixtures: string; settled: string; first: Date | null; last: Date | null; gaps: string; skips: string; before: string }[]>`
    select (select count(*) from prediction_records where evaluation_kind = 'forward_shadow') as predictions,
      (select count(distinct fixture_natural_key) from prediction_records where evaluation_kind = 'forward_shadow') as fixtures,
      (select count(*) from prediction_settlements) as settled,
      (select min(predicted_at) from prediction_records where evaluation_kind = 'forward_shadow') as first,
      (select max(predicted_at) from prediction_records where evaluation_kind = 'forward_shadow') as last,
      (select count(*) from market_gaps) as gaps,
      (select count(*) from prediction_skips) as skips,
      (select count(*) from prediction_records where evaluation_kind = 'forward_shadow' and predicted_at < target_date::timestamptz) as before`;
  const byLeague = await sql<{ code: string; model: string; market: string; n: string; log_loss: string; brier: string; accuracy: string }[]>`
    select f.competition_code as code, p.model_id as model, p.market, count(*) as n, round(avg(x.log_loss), 4) as log_loss, round(avg(x.brier), 4) as brier,
      round(avg(case when x.correct then 1.0 else 0 end), 3) as accuracy
    from prediction_settlements x join prediction_records p on p.id = x.prediction_id
    join lateral (select competition_code from fixture_snapshots s where s.source_id = p.fixture_source_id and s.natural_key = p.fixture_natural_key limit 1) f on true
    group by 1, 2, 3 order by 1, 2, 3`;
  const skips = await sql<{ code: string; reason: string; count: string }[]>`select competition_code as code, reason, count(*) from prediction_skips group by 1, 2 order by 1, 2`;
  const freshness = await sql<{ code: string; status: string; last_result: string | null; have: number; due: number; reason: string | null; checked: Date }[]>`
    select distinct on (competition_code) competition_code as code, status, last_result_date::text as last_result, have_result as have, expected_played as due, reason, checked_at as checked
    from freshness_checks order by competition_code, checked_at desc`;
  return { totals, byLeague, skips, freshness };
}

export function renderForward(report: Awaited<ReturnType<typeof forwardReport>>) {
  const { totals, byLeague, skips, freshness } = report;
  return [
    "### Forward validation", "",
    `- Predictions: ${totals?.predictions}, on ${totals?.fixtures} fixtures. All made before match day: ${totals?.before}.`,
    `- Settled: ${totals?.settled}. Recorded market gaps: ${totals?.gaps}. Skipped fixtures: ${totals?.skips}.`,
    `- First made ${totals?.first?.toISOString() ?? "never"}, latest ${totals?.last?.toISOString() ?? "never"}.`, "",
    "| League | Status | Newest result | Due with result |", "| --- | --- | --- | ---: |",
    ...freshness.map((row) => `| ${row.code} | ${row.status} | ${row.last_result ?? "none"} | ${row.have} of ${row.due} |`), "",
    ...(byLeague.length
      ? ["| League | Model | Market | Settled | Log loss | Brier | Accuracy |", "| --- | --- | --- | ---: | ---: | ---: | ---: |",
        ...byLeague.map((row) => `| ${row.code} | ${row.model} | ${row.market} | ${row.n}${Number(row.n) < MIN_SAMPLE ? " (too few)" : ""} | ${row.log_loss} | ${row.brier} | ${row.accuracy} |`), ""]
      : ["No settled predictions yet.", ""]),
    ...(skips.length ? ["| League | Skip reason | Fixtures |", "| --- | --- | ---: |", ...skips.map((row) => `| ${row.code} | ${row.reason} | ${row.count} |`), ""] : []),
    "No market comparison exists until a permitted price feed does.", "",
  ].join("\n");
}
