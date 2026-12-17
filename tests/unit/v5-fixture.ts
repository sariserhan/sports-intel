import { fixture } from "./v4-site-fixture.js";
import { prepareV5 } from "../../src/dashboard/v5.js";

export function v5Fixture() {
  const { data, input, raw } = fixture();
  const { id, fixtureKey, league, kickoff, issuedAt, teams } = raw.games[0]!;
  const p = [0.53, 0.24, 0.23];
  const game = {
    id,
    fixtureKey,
    league,
    competition: "eng.1",
    sport: "soccer",
    teams,
    home: "North City",
    away: "East United",
    kickoff,
    issuedAt,
    confirmed: true,
    source: "V5",
    status: "experimental",
    probabilities: { V5: p },
    confidence: 0.74,
    reliability: "high",
    agreement: 0.83,
    dataCompleteness: 0.9,
    uncertainty: 0.04,
    abstain: false,
    components: { core: p, lightgbm: p, catboost: p, draw: p, bayes: p, elo: p, V3: p, Market: p, V4: [0.61, 0.23, 0.16] },
    warnings: [],
    factors: ["Elo gap +45"],
    history: [{ issuedAt, market: p, confirmed: true, probabilities: p, reasons: ["Initial forecast"] }],
    market: { opening: p, current: p, observedAt: issuedAt, books: 5, movement: [0, 0, 0], pinnacle: null },
  };
  const payload = {
    version: 1,
    model: "V5",
    status: "experimental",
    generatedAt: issuedAt,
    games: [game],
    performance: { forward: { models: {} }, replay: { models: {} } },
    coverage: { issued: 1, settled: 0 },
    training: { version: "5.1", seed: 57, fingerprint: "a".repeat(64), through: "2026-10-01T00:00:00Z" },
    calibration: { method: "raw", validation: { raw: 1.0 } },
    correlatedLeagues: [],
  };
  const details = {
    "77": {
      signals: { h_rest: 4 },
      offers: [],
      playerImpact: { home: [{ name: "Private player", impact: 0.31, missing: true }], away: [] },
    },
  };
  const v5 = prepareV5({ payload, details }, data, input.v4)!;
  return { data, input, game, payload, details, v5 };
}
