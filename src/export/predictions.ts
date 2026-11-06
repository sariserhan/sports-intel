import { readFile } from "node:fs/promises";
import type { Sql } from "postgres";

import { contentHash } from "../canonical.js";
import { SOURCE_ID as OPENFOOTBALL } from "../sources/openfootball/parser.js";

type Line = { key: string; model: string; market: string; date: string; cutoff: string; probabilities: Record<string, number> };

/** Keeps a run's results and its predictions, each with the code and config behind it. */
export async function recordRun(sql: Sql, input: { resultsPath: string; predictionsPath: string; frozenPath: string; scope: "holdout" }) {
  const frozen = JSON.parse(await readFile(input.frozenPath, "utf8")) as { code_ref: string; configs: unknown };
  const results = JSON.parse(await readFile(input.resultsPath, "utf8")) as { config_hash: string; matches: number };
  const lines = (await readFile(input.predictionsPath, "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Line);

  const versions = new Map<string, string>();
  for (const model of new Set(lines.map((line) => line.model))) {
    await sql`insert into model_versions (model_id, model_version, code_ref, config, config_hash)
      values (${model}, 'm3-1', ${frozen.code_ref}, ${sql.json(frozen.configs as never)}, ${results.config_hash}) on conflict do nothing`;
    const [row] = await sql<{ id: string }[]>`select id from model_versions where model_id = ${model} and model_version = 'm3-1' and config_hash = ${results.config_hash}`;
    versions.set(model, row!.id);
  }
  await sql`insert into evaluation_runs (scope, code_ref, config_hash, results, matches)
    values (${input.scope}, ${frozen.code_ref}, ${results.config_hash}, ${sql.json(results as never)}, ${results.matches})`;

  for (let start = 0; start < lines.length; start += 500) {
    const batch = lines.slice(start, start + 500).map((line) => ({
      fixture_source_id: OPENFOOTBALL, fixture_natural_key: line.key, model_id: line.model, model_version: "m3-1", code_ref: frozen.code_ref,
      evaluation_kind: "backtest", market: line.market, probabilities: sql.json(line.probabilities), feature_cutoff_at: new Date(line.cutoff),
      input_snapshot_ids: sql.array([], 2950), model_version_ref: versions.get(line.model)!, target_date: line.date,
    }));
    await sql`insert into prediction_records ${sql(batch as never)}`;
  }
  return { predictions: lines.length, models: [...versions.keys()], digest: contentHash(lines.map((line) => line.key)) };
}
