import type { Sql } from "postgres";

import { contentHash } from "../canonical.js";

/**
 * Asks whether a frozen model adds anything to the market. Registered before any
 * of its data exists, and never edited: a changed rule is a new study. It places no
 * bets and says nothing about profit.
 */
export const MARKET_INFO_V1 = {
  study: "market-info-v1",
  question: "Does adding the frozen LightGBM forecast to bookmaker consensus improve 1X2 probabilities on future matches, compared with consensus alone?",
  forecast: { model: "lightgbm", version: "m3-1", market: "1x2", issued: "before kickoff" },
  market: {
    snapshot: "the newest complete snapshot observed before kickoff",
    quotes: "back prices observed and quoted before kickoff",
    minimumBooks: 3,
    consensus: "mean of proportionally de-vigged book probabilities, renormalized",
  },
  excluded: { holdoutFrom: "2025-07-01", holdoutReason: "spent", firstCohortBefore: "2026-11-07T00:00:00Z", firstCohortReason: "its 45 matches inspired this study" },
  order: "kickoff time, among settled matches with a corroborated result",
  split: { fitMatches: 300, validationMatches: 100, testMatches: 800, testRule: "the first 800 eligible matches kicking off after the freeze" },
  combination: {
    form: "softmax(a log market + b log model)",
    ridge: "penalty lambda((a - 1)^2 + b^2), which pulls toward market alone",
    lambdaCandidates: [1, 10, 100],
    selection: "fit on the fit set, choose lambda by validation log loss, refit on both, freeze",
  },
  primary: {
    metric: "mean paired 1X2 log loss, combined minus market, on the test set",
    interval: "95% percentile bootstrap, resampling calendar weeks, 10000 draws",
    claim: "Improvement is claimed only if the whole interval is below zero",
    otherwise: "An interval reaching zero is reported as no established improvement",
  },
  secondary: ["model alone minus market", "Brier difference", "the same by league, without any claim"],
  rules: ["The test set is scored once, after it is complete", "No weight, lambda or split changes after freezing", "Every outcome is reported, including a null or negative one"],
} as const;

export const MARKET_INFO_HASH = contentHash(MARKET_INFO_V1);

export class StudyChangedError extends Error {}

/** Idempotent, and it refuses to run on rules that differ from those registered. */
export async function registerMarketInfo(sql: Sql, codeRef: string) {
  await sql`insert into forecast_studies (id, protocol, protocol_hash, code_ref)
    values (${MARKET_INFO_V1.study}, ${sql.json(MARKET_INFO_V1 as never)}, ${MARKET_INFO_HASH}, ${codeRef}) on conflict do nothing`;
  const [study] = await sql<{ protocol_hash: string; registered_at: Date }[]>`select protocol_hash, registered_at from forecast_studies where id = ${MARKET_INFO_V1.study}`;
  if (study!.protocol_hash !== MARKET_INFO_HASH) throw new StudyChangedError(`${MARKET_INFO_V1.study} was registered with different rules.`);
  return study!;
}
