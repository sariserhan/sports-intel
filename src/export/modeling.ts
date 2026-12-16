import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Sql } from "postgres";

import { assertUse } from "../registry/sources.js";
import { normalizeTeamName } from "../resolve/teams.js";
import { COMPETITION_TO_LEAGUE, STUDY_COMPETITIONS } from "../sources/openfootball/catalog.js";

/** Matches on or after this date are the final holdout. Mirrors src/evaluation/splits.ts. */
export const HOLDOUT_FROM = "2025-07-01";

export class HoldoutSealedError extends Error {}

/**
 * Clubs a source writes two ways across seasons. Left apart, each looks like a new
 * team with no history. Each pair was checked by hand; a shared word is not enough.
 */
export const SAME_CLUB: Readonly<Record<string, string>> = {
  "Gazişehir Gaziantep FK": "Gaziantep FK",
  "UC Sampdoria": "Sampdoria",
  "SBV Vitesse": "Vitesse",
  "Ceará CE": "Ceará SC",
  "Fortaleza CE": "Fortaleza EC",
  "Sport Recife PE": "SC Recife",
  "FC Trenkwalder Admira": "FC Admira Wacker",
  "1. Wiener Neustädter SC": "SC Magna Wiener Neustadt",
};

type Row = {
  natural_key: string; code: string; season: string; round: string | null; stage: string | null; date: string; time: string | null;
  home: string; away: string; ft_home: number; ft_away: number; ht_home: number | null; ht_away: number | null;
};

function header(rows: readonly Record<string, unknown>[]) {
  return Object.keys(rows[0] ?? {});
}

function csvCell(value: unknown) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(rows: readonly Record<string, unknown>[]) {
  const columns = header(rows);
  return [columns.join(","), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(","))].join("\n") + "\n";
}

/** A stable team key: the LeagueCred id where one is linked, else the cleaned name. */
export function teamKey(raw: string, resolved: string | undefined) {
  if (resolved) return `t:${resolved}`;
  const bare = raw.replace(/\s*\([A-Z]{3}\)$/, "");
  return `n:${normalizeTeamName(SAME_CLUB[bare] ?? bare)}`;
}

async function modelingRows(sql: Sql, asOf: Date, from?: string) {
  const aliases = await sql<{ scope: string; raw_value: string; canonical_ref: string }[]>`
    select scope, raw_value, canonical_ref from current_aliases
    where entity_type = 'team' and source_id = 'openfootball-football-json' and state = 'resolved'`;
  const resolved = new Map(aliases.map((alias) => [`${alias.scope}|${alias.raw_value}`, alias.canonical_ref]));

  const rows = await sql<Row[]>`
    select natural_key, competition_code as code, season_label as season, round, stage, kickoff_local_date::text as date, kickoff_local_time::text as time,
      home_raw as home, away_raw as away, ft_home, ft_away, ht_home, ht_away
    from training_results(${asOf}, 'ml_training', 'historical_replay')
    where kickoff_local_date >= ${from ?? "1900-01-01"} and competition_code <> all(${sql.array([...STUDY_COMPETITIONS], 25)})
    order by kickoff_local_date, natural_key`;

  return rows.map((row) => {
    const scope = COMPETITION_TO_LEAGUE[row.code] ?? "";
    return {
      ...row,
      home_key: teamKey(row.home, resolved.get(`${scope}|${row.home}`)),
      away_key: teamKey(row.away, resolved.get(`${scope}|${row.away}`)),
    };
  });
}

/** Everything before the holdout. Reads through the rights boundary, so only ML-cleared rows appear. */
export async function exportDevelopment(sql: Sql, directory: string) {
  assertUse("openfootball-football-json", "ml_training");
  const rows = await modelingRows(sql, new Date(`${HOLDOUT_FROM}T00:00:00Z`));
  const leaked = rows.filter((row) => row.date >= HOLDOUT_FROM);
  if (leaked.length) throw new HoldoutSealedError(`${leaked.length} holdout rows reached the development export.`);
  await mkdir(directory, { recursive: true });
  const path = join(directory, "development.csv");
  await writeFile(path, toCsv(rows));
  return { path, rows: rows.length, last: rows.at(-1)?.date };
}

/**
 * Opens the holdout. It needs a frozen config, and each config gets exactly one
 * opening, recorded before any row is written. Changing a model after seeing
 * these results means a new hash, which leaves a visible second opening.
 */
export async function unsealHoldout(sql: Sql, input: { configHash: string; codeRef: string; purpose: string; directory: string }) {
  const { configHash, codeRef, purpose, directory } = input;
  if (!/^[0-9a-f]{64}$/.test(configHash)) throw new HoldoutSealedError("A frozen config hash is required.");
  const [opened] = await sql<{ id: string }[]>`
    insert into holdout_access (config_hash, code_ref, purpose) values (${configHash}, ${codeRef}, ${purpose})
    on conflict (config_hash) do nothing returning id`;
  if (!opened) throw new HoldoutSealedError("This config has already opened the holdout.");

  const rows = await modelingRows(sql, new Date("9999-01-01T00:00:00Z"), HOLDOUT_FROM);
  await mkdir(directory, { recursive: true });
  const path = join(directory, "holdout.csv");
  await writeFile(path, toCsv(rows));
  const [count] = await sql<{ count: string }[]>`select count(*) from holdout_access`;
  return { path, rows: rows.length, totalOpenings: Number(count?.count ?? 0) };
}
