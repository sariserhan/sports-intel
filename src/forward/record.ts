import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Sql } from "postgres";

import { SOURCE_ID as COUNTRY } from "../sources/footballtxt/parser.js";
import { FORWARD_MODEL_VERSION } from "./export.js";
import type { LeagueFreshness } from "./dataset.js";

type Line = {
  key: string; code: string; model: string; market: string; date: string; training_cutoff: string; data_cutoff: string;
  probabilities: Record<string, number>; features: Record<string, unknown>;
};

type Context = {
  asOf: string; configHash: string; freshness: LeagueFreshness[];
  skips: Array<{ source: string; key: string; code: string; date: string | null; reason: string; detail: Record<string, unknown> }>;
  kickoffs?: Record<string, unknown>;
};

/**
 * A cutoff adds nominal days to the newest result, which can pass the moment of export.
 * Nothing the forecast used can be newer than that moment, so the claim stops there.
 */
function knownBy(claimed: string, asOf: string) {
  return new Date(Math.min(new Date(claimed).getTime(), new Date(asOf).getTime()));
}

/**
 * Stores forward predictions. Each model gets one prediction per match and market,
 * and the first one stands, so a rerun cannot replace an earlier forecast. A match
 * on or after today is refused by the database, and skips are kept as outcomes.
 */
export async function recordForward(sql: Sql, directory: string) {
  const context = JSON.parse(await readFile(join(directory, "forward-context.json"), "utf8")) as Context;
  const frozen = JSON.parse(await readFile("research/frozen_config.json", "utf8")) as { code_ref: string; configs: unknown };
  const lines = (await readFile(join(directory, "forward-predictions.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Line);
  const freshness = new Map(context.freshness.map((entry) => [entry.code, entry]));

  const versions = new Map<string, string>();
  for (const model of new Set(lines.map((line) => line.model))) {
    await sql`insert into model_versions (model_id, model_version, code_ref, config, config_hash)
      values (${model}, ${FORWARD_MODEL_VERSION}, ${frozen.code_ref}, ${sql.json(frozen.configs as never)}, ${context.configHash}) on conflict do nothing`;
    const [row] = await sql<{ id: string }[]>`select id from model_versions where model_id = ${model} and model_version = ${FORWARD_MODEL_VERSION} and config_hash = ${context.configHash}`;
    versions.set(model, row!.id);
  }

  // The first forecast stands, and a match moved past the schedule's date would be refused anyway.
  const stored = await sql<{ key: string; model: string; market: string }[]>`select fixture_natural_key as key, model_id as model, market from prediction_records
    where evaluation_kind = 'forward_shadow' and model_version = ${FORWARD_MODEL_VERSION} and model_version_ref = any(${[...versions.values()]}::uuid[])`;
  const already = new Set(stored.map((row) => `${row.key}|${row.model}|${row.market}`));

  let added = 0;
  for (const line of lines) {
    if (already.has(`${line.key}|${line.model}|${line.market}`)) continue;
    const inserted = await sql`insert into prediction_records ${sql({
      fixture_source_id: COUNTRY, fixture_natural_key: line.key, model_id: line.model, model_version: FORWARD_MODEL_VERSION, code_ref: frozen.code_ref,
      evaluation_kind: "forward_shadow", market: line.market, probabilities: sql.json(line.probabilities), feature_cutoff_at: knownBy(line.data_cutoff, context.asOf),
      input_snapshot_ids: sql.array([], 2950), model_version_ref: versions.get(line.model)!, target_date: line.date, features: sql.json(line.features as never),
      training_cutoff_at: knownBy(line.training_cutoff, context.asOf), source_freshness: sql.json({ ...freshness.get(line.code), kickoff: context.kickoffs?.[line.key] ?? { source: "schedule" } } as never),
    } as never)} on conflict (model_version_ref, fixture_source_id, fixture_natural_key, market) where evaluation_kind = 'forward_shadow' do nothing`;
    added += inserted.count;
  }

  let skipped = 0;
  for (const skip of context.skips) {
    skipped += (await sql`insert into prediction_skips (fixture_source_id, fixture_natural_key, competition_code, target_date, reason, detail)
      values (${skip.source}, ${skip.key}, ${skip.code}, ${skip.date}, ${skip.reason}, ${sql.json(skip.detail as never)}) on conflict do nothing`).count;
  }

  // With no permitted price feed, every forward prediction is a recorded gap.
  const gaps = await sql`insert into market_gaps (prediction_id, reason)
    select p.id, 'no_permitted_price_at_prediction' from prediction_records p
    where p.evaluation_kind = 'forward_shadow' and not exists (select 1 from odds_snapshots o where o.fixture_natural_key = p.fixture_natural_key and o.observed_at <= p.predicted_at)
    on conflict do nothing`;
  return { lines: lines.length, added, unchanged: lines.length - added, skipped, gaps: gaps.count };
}
