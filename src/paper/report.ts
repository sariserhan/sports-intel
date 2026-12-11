import type { Sql } from "postgres";

import { paperResults } from "../forward/market.js";
import { LIMITS, monthlyBudget } from "../reports/budget.js";
import { MONTHLY_CREDIT_CEILING } from "../sources/odds/theoddsapi.js";
import { PROTOCOL_HASH, PROTOCOL_V1 } from "./protocol.js";
import type { Candidate } from "./decide.js";

/** Bets needed to separate a 2% edge from zero, at about 1.2 units of spread per bet. */
export const BETS_FOR_TWO_PERCENT = 13_800;

export function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** A percentile interval on a mean. Null below a few points, where it would mislead. */
export function bootstrapMean(values: readonly number[], draws = 4000, seed = 7) {
  if (values.length < 5) return null;
  const random = seeded(seed);
  const means = Array.from({ length: draws }, () => {
    let total = 0;
    for (let index = 0; index < values.length; index += 1) total += values[Math.floor(random() * values.length)]!;
    return total / values.length;
  }).sort((left, right) => left - right);
  return { low: means[Math.floor(draws * 0.025)]!, high: means[Math.floor(draws * 0.975)]! };
}

export async function paperReport(sql: Sql) {
  const [study] = await sql<{ registered_at: Date; protocol_hash: string; code_ref: string }[]>`select registered_at, protocol_hash, code_ref from paper_studies where id = ${PROTOCOL_V1.study}`;
  const [pause] = await sql<{ status: string; reason: string; recorded_at: Date }[]>`
    select status, reason, recorded_at from paper_study_status where study_id = ${PROTOCOL_V1.study} order by recorded_at desc, id desc limit 1`;
  const decisions = await sql<{ decision: string; count: string }[]>`select decision, count(*) from paper_decisions where study_id = ${PROTOCOL_V1.study} group by 1 order by 1`;
  const bets = await sql<{ code: string; stake: string; decimal_odds: string; won: boolean | null; profit: string | null }[]>`
    select d.competition_code as code, d.stake, d.decimal_odds, x.won, x.profit from paper_decisions d
    left join paper_settlements x on x.decision_id = d.id where d.decision = 'bet' and d.study_id = ${PROTOCOL_V1.study} order by d.commence_time`;
  const decided = await sql<{ decision: string; candidates: Candidate[] }[]>`
    select decision, detail->'candidates' as candidates from paper_decisions where study_id = ${PROTOCOL_V1.study} and jsonb_array_length(detail->'candidates') = 3`;
  const scored = await sql<{ code: string; candidates: Candidate[]; outcome: string }[]>`
    select d.competition_code as code, d.detail->'candidates' as candidates, x.outcome
    from paper_decisions d join prediction_settlements x on x.prediction_id = d.prediction_id
    where d.study_id = ${PROTOCOL_V1.study} and jsonb_array_length(d.detail->'candidates') = 3`;
  const [forecasts] = await sql<{ forecast: string; settled: string; log_loss: string | null; brier: string | null; accuracy: string | null }[]>`
    select count(*) as forecast, count(x.id) as settled, round(avg(x.log_loss), 4) as log_loss, round(avg(x.brier), 4) as brier, round(avg(case when x.correct then 1.0 else 0 end), 3) as accuracy
    from prediction_records p left join prediction_settlements x on x.prediction_id = p.id
    where p.evaluation_kind = 'forward_shadow' and p.model_id = 'lightgbm' and p.market = '1x2'`;
  const coverage = await sql<{ code: string; events: string; matched: string; ambiguous: string; unmatched: string; betmgm: string; books: string | null; latest: Date | null }[]>`
    select l.competition_code as code, count(*) as events, count(*) filter (where l.state = 'matched') as matched, count(*) filter (where l.state = 'ambiguous') as ambiguous,
      count(*) filter (where l.state = 'unmatched') as unmatched,
      count(*) filter (where exists (select 1 from odds_snapshots o where o.provider_event_id = l.provider_event_id and o.bookmaker like 'betmgm%')) as betmgm,
      round(avg((select count(distinct bookmaker) from odds_snapshots o where o.provider_event_id = l.provider_event_id)), 1) as books,
      max((select max(observed_at) from odds_event_runs r where r.provider_event_id = l.provider_event_id)) as latest
    from current_odds_links l group by 1 order by 1`;
  const [provider] = await sql<{ requests: string; failures: string; last: Date | null }[]>`
    select count(*) as requests, count(*) filter (where outcome <> 'ok') as failures, max(requested_at) as last from request_ledger where source_id = 'the-odds-api-free'`;
  const [skips] = await sql<{ stale: string; undated: string }[]>`
    select count(*) filter (where reason = 'stale_results') as stale, count(*) filter (where reason = 'no_fixture_date') as undated from prediction_skips`;

  const settled = bets.filter((bet) => bet.won !== null);
  const paper = paperResults(settled.map((bet) => ({ stake: Number(bet.stake), decimalOdds: Number(bet.decimal_odds), won: bet.won! })));
  const returns = settled.map((bet) => Number(bet.profit) / Number(bet.stake));

  const logLoss = (candidates: Candidate[], outcome: string, key: "model" | "consensus") => -Math.log(Math.max(candidates.find((row) => row.selection === outcome)?.[key] ?? 0, 1e-12));
  const differences = scored.map((row) => logLoss(row.candidates, row.outcome, "model") - logLoss(row.candidates, row.outcome, "consensus"));
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

  const gaps = decided.flatMap((row) => row.candidates.map((candidate) => Math.abs(candidate.advantage)));
  const disagreement = decided.length ? {
    matches: decided.length,
    betRate: decided.filter((row) => row.decision === "bet").length / decided.length,
    meanGap: gaps.reduce((sum, value) => sum + value, 0) / gaps.length,
    extremeBets: decided.filter((row) => row.decision === "bet" && Math.max(...row.candidates.filter((candidate) => candidate.qualifies).map((candidate) => candidate.expectedValue)) > 0.5).length,
  } : null;

  return {
    pause, disagreement, study, decisions, forecasts, coverage, provider, skips, budget: await monthlyBudget(sql), paper, roiInterval: bootstrapMean(returns),
    open: bets.length - settled.length,
    market: differences.length ? { matches: differences.length, modelMinusConsensus: mean(differences), interval: bootstrapMean(differences) } : null,
    byLeague: [...Map.groupBy(settled, (bet) => bet.code)].map(([code, rows]) => ({ code, ...paperResults(rows.map((bet) => ({ stake: Number(bet.stake), decimalOdds: Number(bet.decimal_odds), won: bet.won! })))! })),
  };
}

export function renderPaper(report: Awaited<ReturnType<typeof paperReport>>) {
  const { pause, disagreement, study, decisions, forecasts, coverage, provider, skips, budget, paper, roiInterval, market, byLeague, open } = report;
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
  return [
    "### Paper study", "",
    study ? `Study \`${PROTOCOL_V1.study}\`, registered ${study.registered_at.toISOString()}, rules \`${study.protocol_hash.slice(0, 16)}\`${study.protocol_hash === PROTOCOL_HASH ? "" : " **DOES NOT MATCH THE CODE**"}. Simulated only.` : "**Study not registered.**", "",
    ...(pause?.status === "paused" ? [`**New decisions are paused** since ${pause.recorded_at.toISOString()}. ${pause.reason}`, ""] : []),
    `- Decisions: ${decisions.length ? decisions.map((row) => `${row.decision} ${row.count}`).join(", ") : "none"}. Open bets: ${open}.`,
    `- LightGBM forecasts: ${forecasts?.forecast}, settled ${forecasts?.settled}${forecasts?.log_loss ? `, log loss ${forecasts.log_loss}, Brier ${forecasts.brier}, accuracy ${forecasts.accuracy}` : ""}.`,
    `- Excluded for stale results: ${skips?.stale}. Undated fixtures: ${skips?.undated}.`,
    `- Budget: storage ${budget.storageMb} of ${LIMITS.storageMb} MB, transfer about ${budget.transferMb} of ${LIMITS.transferMb} MB, compute about ${budget.computeCuHours} of ${LIMITS.computeCuHours} CU-hours, odds credits ${budget.oddsCredits} of ${MONTHLY_CREDIT_CEILING}.`,
    `- Odds requests: ${provider?.requests}, failed ${provider?.failures}, last ${provider?.last?.toISOString() ?? "never"}.`, "",
    ...(coverage.length
      ? ["| League | Events | Matched | Ambiguous | Unmatched | With BetMGM | Mean books | Newest price |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
        ...coverage.map((row) => `| ${row.code} | ${row.events} | ${row.matched} | ${row.ambiguous} | ${row.unmatched} | ${row.betmgm} | ${row.books} | ${row.latest?.toISOString() ?? "none"} |`), ""]
      : ["No odds observed, so no forecast has a price and no paper bet exists.", ""]),
    ...(disagreement ? [`Model against market: ${disagreement.matches} matches, mean gap ${(disagreement.meanGap * 100).toFixed(1)} points, ${percent(disagreement.betRate)} qualify as bets, ${disagreement.extremeBets} with stated value above 50%. Large gaps from a many-book consensus usually mean the model is wrong, so these are not evidence of value.`, ""] : []),
    ...(market ? [`Model minus de-vigged consensus log loss on ${market.matches} matches: ${market.modelMinusConsensus.toFixed(4)}${market.interval ? ` (${market.interval.low.toFixed(4)} to ${market.interval.high.toFixed(4)})` : ""}. Negative favours the model.`, ""] : []),
    ...(paper
      ? [`Simulated: ${paper.bets} settled bets, $${paper.staked.toFixed(0)} staked, $${paper.profit.toFixed(2)} profit, ROI ${percent(paper.roi)}${roiInterval ? ` (${percent(roiInterval.low)} to ${percent(roiInterval.high)})` : ""}, max drawdown $${paper.maxDrawdown.toFixed(2)}.`,
        `About ${BETS_FOR_TWO_PERCENT.toLocaleString("en-US")} bets are needed to separate a 2% edge from zero, so this does not show an edge.`, "",
        ...(byLeague.length ? ["| League | Bets | Profit | ROI |", "| --- | ---: | ---: | ---: |", ...byLeague.map((row) => `| ${row.code} | ${row.bets} | $${row.profit.toFixed(2)} | ${percent(row.roi)} |`), ""] : [])]
      : ["No settled paper bets.", ""]),
  ].join("\n");
}
