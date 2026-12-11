import type { FootballPredictions } from "../../src/dashboard/football-predictions.js";

/** Two Champions League games: one played (2-1), one to come. */
export const data: FootballPredictions = {
  built: "2026-12-09T12:00Z", leagues: ["uefa.champions"], since: "2026-12-08T20:00Z",
  games: [
    { id: "1", league: "uefa.champions", kickoff: "2026-12-08T20:00Z", home: "Liverpool", away: "FC Porto", analyst: [0.6, 0.2, 0.2], market: [0.55, 0.25, 0.2], engine: null, hs: 2, as_: 1, won: 0 },
    { id: "2", league: "uefa.champions", kickoff: "2026-12-09T20:00Z", home: "Inter", away: "Benfica", analyst: null, market: [0.5, 0.27, 0.23], engine: [0.49, 0.27, 0.24] },
  ],
  record: { all: { n: 1, analyst: { n: 1, hit: 1, logloss: 0.511 }, market: { n: 1, hit: 1, logloss: 0.598 } }, "uefa.champions": { n: 1, analyst: { n: 1, hit: 1, logloss: 0.511 } } },
};
