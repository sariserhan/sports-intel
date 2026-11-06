import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Sql } from "postgres";

import { type BookQuotes, type Selection, SELECTIONS, decide } from "../paper/decide.js";
import { PROTOCOL_HASH, PROTOCOL_V1 } from "../paper/protocol.js";
import { SOURCE_ID, parseOdds } from "../sources/odds/theoddsapi.js";

type Stored = {
  id: string; fixture_natural_key: string; competition_code: string; prediction_id: string; decision: string; selection: Selection | null;
  decimal_odds: string | null; model_probability: string | null; consensus_probability: string | null; advantage: string | null; expected_value: string | null;
  commence_time: Date; odds_observed_at: Date; decided_at: Date; detail: { books: number; candidates: { selection: Selection; price: number; advantage: number; expectedValue: number; model: number; consensus: number }[]; bookmakers: string[] };
  home_raw: string; away_raw: string; provider_event_id: string; probabilities: Record<Selection, number>;
};

export type ReplayedQuote = { event: string; bookmaker: string; selection: Selection; price: number; observedAt: Date; quotedAt: string };

/** The newest quote each book had for each outcome at the moment the decision was made. */
export function quotesAsOf(quotes: readonly ReplayedQuote[], event: string, decidedAt: Date, registeredAt: Date, commence: Date) {
  const latest = new Map<string, ReplayedQuote>();
  for (const quote of quotes) {
    if (quote.event !== event || quote.observedAt < registeredAt || quote.observedAt >= commence || quote.observedAt > decidedAt) continue;
    const key = `${quote.bookmaker}|${quote.selection}`;
    const held = latest.get(key);
    if (!held || quote.observedAt > held.observedAt) latest.set(key, quote);
  }
  return [...latest.values()];
}

function asBooks(quotes: readonly ReplayedQuote[]): BookQuotes[] {
  return [...Map.groupBy(quotes, (quote) => quote.bookmaker)].map(([bookmaker, rows]) => ({
    bookmaker, prices: Object.fromEntries(rows.map((row) => [row.selection, row.price])),
  }));
}

const CLOSE = 1e-9;
function same(left: number | null | undefined, right: number | null | undefined) {
  if (left == null || right == null) return left == right;
  return Math.abs(left - right) <= CLOSE;
}

/** Everything that differs between a stored decision and the same rule run again. */
export function compareDecision(stored: Pick<Stored, "decision" | "selection" | "decimal_odds" | "model_probability" | "consensus_probability" | "advantage" | "expected_value" | "detail">, books: readonly BookQuotes[], probabilities: Record<Selection, number>) {
  const result = decide(probabilities, books);
  const differences: string[] = [];
  if (result.decision !== stored.decision) differences.push(`decision ${stored.decision} became ${result.decision}`);
  if (result.books !== stored.detail.books) differences.push(`books ${stored.detail.books} became ${result.books}`);
  if ("candidates" in result) {
    for (const selection of SELECTIONS) {
      const fresh = result.candidates.find((candidate) => candidate.selection === selection)!;
      const held = stored.detail.candidates.find((candidate) => candidate.selection === selection);
      for (const field of ["model", "consensus", "price", "advantage", "expectedValue"] as const) {
        if (!same(held?.[field], fresh[field])) differences.push(`${selection}.${field} ${held?.[field]} became ${fresh[field]}`);
      }
    }
  }
  const pick = result.decision === "bet" ? result.pick : null;
  if ((pick?.selection ?? null) !== stored.selection) differences.push(`selection ${stored.selection} became ${pick?.selection ?? null}`);
  if (!same(pick?.price, stored.decimal_odds === null ? null : Number(stored.decimal_odds))) differences.push("stored odds differ");
  if (!same(pick?.model, stored.model_probability === null ? null : Number(stored.model_probability))) differences.push("stored model probability differs");
  if (!same(pick?.consensus, stored.consensus_probability === null ? null : Number(stored.consensus_probability))) differences.push("stored consensus differs");
  if (!same(pick?.advantage, stored.advantage === null ? null : Number(stored.advantage))) differences.push("stored advantage differs");
  if (!same(pick?.expectedValue, stored.expected_value === null ? null : Number(stored.expected_value))) differences.push("stored expected value differs");
  return { result, differences };
}

/**
 * Rebuilds every decision from the provider's stored response bytes, not the rows
 * parsed from them, and writes the evidence for the analysis. Reads only.
 */
export async function auditPaperStudy(sql: Sql, directory: string) {
  const [study] = await sql<{ registered_at: Date; protocol_hash: string; protocol: unknown }[]>`select registered_at, protocol_hash, protocol from paper_studies where id = ${PROTOCOL_V1.study}`;
  if (!study) throw new Error("The study is not registered.");

  const artifacts = await sql<{ id: string; logical_path: string; sha256: string; body: Uint8Array; observed_at: Date; code: string }[]>`
    select a.id, a.logical_path, a.sha256, a.body, o.observed_at, split_part(a.logical_path, '/', 1) as code
    from source_artifacts a join artifact_observations o on o.artifact_id = a.id where a.source_id = ${SOURCE_ID} order by o.observed_at`;
  const quotes: ReplayedQuote[] = [];
  const raw: unknown[] = [];
  const hashMismatches: string[] = [];
  for (const artifact of artifacts) {
    if (createHash("sha256").update(artifact.body).digest("hex") !== artifact.sha256) hashMismatches.push(artifact.logical_path);
    const parsed = parseOdds(artifact.body, artifact.code);
    for (const odds of parsed.odds ?? []) {
      quotes.push({ event: odds.providerEventId!, bookmaker: odds.bookmaker, selection: odds.selection as Selection, price: odds.decimalOdds, observedAt: artifact.observed_at, quotedAt: odds.quotedAt! });
    }
    raw.push({ path: artifact.logical_path, sha256: artifact.sha256, observedAt: artifact.observed_at, events: JSON.parse(new TextDecoder().decode(artifact.body)) });
  }

  const decisions = await sql<Stored[]>`
    select d.*, l.home_raw, l.away_raw, l.provider_event_id, p.probabilities
    from paper_decisions d join prediction_records p on p.id = d.prediction_id
    join current_odds_links l on l.fixture_natural_key = d.fixture_natural_key and l.state = 'matched'
    where d.study_id = ${PROTOCOL_V1.study} order by d.commence_time, d.fixture_natural_key`;
  const replay = decisions.map((stored) => {
    // Quotes arrive just before the decision, so decided_at sets exactly what was visible.
    const visible = quotesAsOf(quotes, stored.provider_event_id, stored.decided_at, study.registered_at, stored.commence_time);
    const { differences } = compareDecision(stored, asBooks(visible), stored.probabilities);
    return { key: stored.fixture_natural_key, event: stored.provider_event_id, decision: stored.decision, quotes: visible.length, differences };
  });

  const forecasts = await sql`
    select id, fixture_source_id, fixture_natural_key, model_id, model_version, code_ref, market, probabilities, feature_cutoff_at, predicted_at, target_date, training_cutoff_at, features, source_freshness
    from prediction_records where evaluation_kind = 'forward_shadow' order by fixture_natural_key, model_id, market`;
  const links = await sql`select * from current_odds_links order by commence_time`;
  const settledForecasts = await sql`select prediction_id, ft_home, ft_away, outcome from prediction_settlements`;
  const settledBets = await sql`select decision_id, ft_home, ft_away, outcome, won, profit from paper_settlements`;
  const ledger = {
    forecasts: forecasts.length,
    forecastHash: createHash("sha256").update(JSON.stringify(forecasts.map((row) => [row.id, row.probabilities, row.predicted_at]))).digest("hex"),
    decisions: decisions.length,
    bets: decisions.filter((row) => row.decision === "bet").length,
    decisionHash: createHash("sha256").update(JSON.stringify(decisions.map((row) => [row.id, row.selection, row.decimal_odds, row.decided_at, row.odds_observed_at]))).digest("hex"),
    protocolHash: study.protocol_hash, protocolUnchanged: study.protocol_hash === PROTOCOL_HASH, registeredAt: study.registered_at,
  };

  await mkdir(directory, { recursive: true });
  const write = (name: string, value: unknown) => writeFile(join(directory, name), JSON.stringify(value));
  await write("decisions.json", decisions);
  await write("forecasts.json", forecasts);
  await write("links.json", links);
  await write("settled.json", { forecasts: settledForecasts, bets: settledBets });
  await write("artifacts.json", raw);
  await write("replay.json", { ledger, replay });
  return {
    ...ledger, artifacts: artifacts.length, hashMismatches, quotes: quotes.length,
    replayed: replay.length, exact: replay.filter((row) => row.differences.length === 0).length,
    differences: replay.filter((row) => row.differences.length > 0),
  };
}
