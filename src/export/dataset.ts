import type { Sql } from "postgres";

import { SOURCES, type Purpose, attributionFor } from "../registry/sources.js";

export type DatasetName = "results" | "news_events";
const OUTBOUND: ReadonlySet<Purpose> = new Set(["research", "ml_training", "commercial", "redistribution"]);

export type DatasetExport = {
  manifest: {
    dataset: DatasetName; purpose: Purpose; mode: string; asOf: string; rows: number;
    rightsSources: string[]; attribution: string[]; excludedSources: Array<{ source: string; rows: number }>;
  };
  rows: Array<Record<string, unknown>>;
};

export class ExportRightsError extends Error {}

/**
 * The one way data leaves this system. It reads through the rights-filtered
 * functions, then re-checks every row, so a bug in one layer cannot leak on its
 * own. A purpose nothing permits gives an empty dataset, with the reasons listed.
 */
export async function exportDataset(sql: Sql, input: { dataset: DatasetName; purpose: Purpose; asOf: Date; mode: "prospective" | "historical_replay" }): Promise<DatasetExport> {
  const { dataset, purpose, asOf, mode } = input;
  if (!OUTBOUND.has(purpose)) throw new ExportRightsError(`${purpose} is not an outbound purpose.`);

  const rows = dataset === "results"
    ? await sql<Record<string, unknown>[]>`
        select source_id, rights_source_id, competition_code, season_label, round, home_raw, away_raw, kickoff_local_date::text, kickoff_utc,
          ft_home, ft_away, ht_home, ht_away, known_at
        from training_results(${asOf}, ${purpose}, ${mode})`
    : await sql<Record<string, unknown>[]>`
        select source_id, rights_source_id, category, certainty, confidence, team_ref, player_ref, url, publisher, evidence,
          source_published_at, first_observed_at, known_at
        from usable_news_events(${asOf}, ${purpose}, ${mode})`;

  const [permitted] = await sql<{ sources: string[] }[]>`
    select coalesce(array_agg(source_id), '{}') as sources from current_sources where source_allows(source_id, ${purpose})`;
  const allowed = new Set(permitted?.sources ?? []);
  for (const row of rows) {
    if (!allowed.has(row.rights_source_id as string)) throw new ExportRightsError(`Row from ${row.rights_source_id} reached a ${purpose} export.`);
  }

  const table = dataset === "results" ? "fixture_snapshots" : "news_events";
  const counts = await sql.unsafe<{ rights_source_id: string; count: string }[]>(`select rights_source_id, count(*) from ${table} group by 1`);
  const rightsSources = [...new Set(rows.map((row) => row.rights_source_id as string))].sort();
  return {
    manifest: {
      dataset, purpose, mode, asOf: asOf.toISOString(), rows: rows.length, rightsSources,
      attribution: attributionFor(rightsSources),
      excludedSources: counts.filter((row) => !allowed.has(row.rights_source_id)).map((row) => ({ source: row.rights_source_id, rows: Number(row.count) })),
    },
    rows,
  };
}

/** Every source and what it may be used for, for the permission matrix. */
export function permissionMatrix() {
  return SOURCES.map((source) => ({
    source: source.sourceId, collection: source.collection, license: source.licenseName, research: source.researchUse, ml: source.mlUse,
    commercial: source.commercialUse, redistribution: source.redistributionUse, costPerRequest: source.costUsdPerRequest,
  }));
}
