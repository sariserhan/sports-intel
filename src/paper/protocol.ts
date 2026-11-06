import { contentHash } from "../canonical.js";

/**
 * The registered rules. Never edit this after registration: its hash is stored,
 * and a changed rule fails the check. A new rule is a new study with a new id.
 */
export const PROTOCOL_V1 = {
  study: "paper-1x2-v1",
  purpose: "Prospective test of whether the frozen model finds value against recorded pre-kickoff prices. No money is staked.",
  model: { id: "lightgbm", version: "m3-1", market: "1x2" },
  competitions: ["en.1", "es.1", "it.1", "de.1", "fr.1"],
  prices: {
    source: "the-odds-api-free",
    observedBeforeKickoff: true,
    observedAfterRegistration: true,
    decisionTiming: "One decision per match, at the first run where its forecast and prices both exist. A match is never re-examined.",
    minimumBooks: 3,
    consensus: "Mean across books of each book's proportionally de-vigged probabilities, renormalized.",
    priceTaken: "Median decimal odds across books for the selection.",
    betmgm: "Recorded for every decision and reported separately. It does not affect selection.",
  },
  selection: {
    minimumAdvantage: 0.05,
    advantage: "Model probability minus consensus probability.",
    expectedValue: "Model probability times the price taken, minus one.",
    rule: "Among outcomes with advantage at or above the minimum and positive expected value, take the one with the highest expected value. At most one per match.",
  },
  staking: { kind: "flat", stakeUsd: 10, currency: "simulated" },
  exclusions: [
    "No forecast before kickoff.",
    "Match began before registration.",
    "No price observed before kickoff.",
    "Fewer books than the minimum.",
    "Ambiguous or unmatched odds event.",
  ],
  frozen: "No threshold, rule, or scope changes during the cohort. Selections are never generated retroactively. News never alters a probability.",
} as const;

export const PROTOCOL_HASH = contentHash(PROTOCOL_V1);
