import { readFile, writeFile } from "node:fs/promises";

import type { Sql } from "postgres";

import { PROTOCOL_V1 } from "../paper/protocol.js";
import { SOURCE_ID as ODDS } from "../sources/odds/theoddsapi.js";

/** Everything before this belongs to the first study and can never change. */
export const LEDGER_CUTOFF = "2026-11-07T00:00:00Z";
const STAMP = `'YYYY-MM-DD"T"HH24:MI:SS.US'`;

export type Ledger = {
  cutoff: string; forecasts: number; forecastHash: string; decisions: number; bets: number; decisionHash: string;
  oddsRows: number; oddsHash: string; artifacts: number; artifactHash: string; protocolHash: string; registeredAt: string;
};

/** Hashed inside Postgres, so checking costs almost no transfer however large the tables grow. */
export async function computeLedger(sql: Sql): Promise<Ledger> {
  const digest = (expression: string, order: string) => sql.unsafe(`encode(sha256(convert_to(coalesce(string_agg(${expression}, E'\\n' order by ${order}), ''), 'UTF8')), 'hex')`);
  const [forecasts] = await sql<{ n: string; hash: string }[]>`
    select count(*) as n, ${digest(`id::text || '|' || model_id || '|' || market || '|' || probabilities::text || '|' || to_char(predicted_at at time zone 'UTC', ${STAMP})`, "id")} as hash
    from prediction_records where evaluation_kind = 'forward_shadow' and predicted_at < ${LEDGER_CUTOFF}`;
  const [decisions] = await sql<{ n: string; bets: string; hash: string }[]>`
    select count(*) as n, count(*) filter (where decision = 'bet') as bets,
      ${digest(`id::text || '|' || decision || '|' || coalesce(selection, '') || '|' || coalesce(decimal_odds::text, '') || '|' || coalesce(expected_value::text, '') || '|' || to_char(decided_at at time zone 'UTC', ${STAMP}) || '|' || to_char(odds_observed_at at time zone 'UTC', ${STAMP})`, "id")} as hash
    from paper_decisions where study_id = ${PROTOCOL_V1.study}`;
  const [odds] = await sql<{ n: string; hash: string }[]>`
    select count(*) as n, ${digest(`id::text || '|' || bookmaker || '|' || selection || '|' || decimal_odds::text || '|' || to_char(observed_at at time zone 'UTC', ${STAMP})`, "id")} as hash
    from odds_snapshots where observed_at < ${LEDGER_CUTOFF}`;
  const [artifacts] = await sql<{ n: string; hash: string }[]>`
    select count(*) as n, ${digest(`encode(sha256(body), 'hex')`, "id")} as hash from source_artifacts where source_id = ${ODDS} and first_fetched_at < ${LEDGER_CUTOFF}`;
  const [study] = await sql<{ protocol_hash: string; registered_at: Date }[]>`select protocol_hash, registered_at from paper_studies where id = ${PROTOCOL_V1.study}`;
  return {
    cutoff: LEDGER_CUTOFF, forecasts: Number(forecasts!.n), forecastHash: forecasts!.hash, decisions: Number(decisions!.n), bets: Number(decisions!.bets), decisionHash: decisions!.hash,
    oddsRows: Number(odds!.n), oddsHash: odds!.hash, artifacts: Number(artifacts!.n), artifactHash: artifacts!.hash,
    protocolHash: study?.protocol_hash ?? "", registeredAt: study?.registered_at.toISOString() ?? "",
  };
}

export function ledgerDifferences(baseline: Ledger, current: Ledger) {
  return (Object.keys(baseline) as (keyof Ledger)[]).filter((field) => baseline[field] !== current[field])
    .map((field) => `${field}: ${baseline[field]} became ${current[field]}`);
}

class ProbeFinished extends Error {}

/** Tries to make a decision, in a transaction that always rolls back, and asks whether it was refused. */
export async function probePause(sql: Sql) {
  try {
    await sql.begin(async (tx) => {
      await tx`insert into paper_decisions (study_id, fixture_source_id, fixture_natural_key, competition_code, prediction_id, decision, commence_time, odds_observed_at, detail)
        select study_id, fixture_source_id, 'pause-probe', competition_code, prediction_id, 'no_edge', now() + interval '1 day', now(), '{}' from paper_decisions where study_id = ${PROTOCOL_V1.study} limit 1`;
      throw new ProbeFinished();
    });
  } catch (error) {
    if (error instanceof ProbeFinished) return { refused: false, message: "a decision was accepted, then rolled back" };
    return { refused: /is paused/.test((error as Error).message), message: (error as Error).message };
  }
  return { refused: false, message: "the probe did not run" };
}

export class LedgerChangedError extends Error {}

/** Fails loudly if anything before the cutoff changed, or if the pause is not in force. */
export async function verifyLedger(sql: Sql, baselinePath: string, options: { probe: boolean }) {
  const baseline = JSON.parse(await readFile(baselinePath, "utf8")) as Ledger;
  const current = await computeLedger(sql);
  const differences = ledgerDifferences(baseline, current);
  const [pause] = await sql<{ paused: boolean; trigger: boolean }[]>`select paper_study_is_paused(${PROTOCOL_V1.study}) as paused,
    exists (select 1 from pg_trigger where tgname = 'refuse_paused_decision' and tgenabled = 'O') as trigger`;
  if (!pause?.paused) differences.push("the study is not paused");
  if (!pause?.trigger) differences.push("the pause trigger is missing or disabled");
  const probe = options.probe ? await probePause(sql) : null;
  if (probe && !probe.refused) differences.push(`pause probe: ${probe.message}`);
  if (differences.length) throw new LedgerChangedError(`The ledger does not verify:\n${differences.join("\n")}`);
  return { verified: true, ...current, paused: true, trigger: true, probe: probe?.message ?? "skipped in a read-only session" };
}

export async function writeBaseline(sql: Sql, path: string) {
  await writeFile(path, `${JSON.stringify(await computeLedger(sql), null, 2)}\n`, { flag: "wx" });
}
