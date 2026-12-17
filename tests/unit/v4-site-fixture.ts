import type { Analyst } from "../../src/dashboard/analyst.js";
import type { Dashboard } from "../../src/dashboard/data.js";
import type { Weekly } from "../../src/dashboard/weekly.js";
import { prepareV4 } from "../../src/dashboard/v4.js";
import { SCOREVANE_ACTIONS } from "../../src/dashboard/site.js";

export function fixture() {
  const issuedAt = "2027-01-12T14:00:00+00:00", kickoff = "2027-01-12T15:00:00.000Z";
  const teams = { home: "North City", away: "East United" };
  const match = { id: "77", kickoff, sport: "soccer", competition: "eng.1", ...teams };
  const p: [number, number, number] = [.61, .23, .16], model = { home: .52, draw: .27, away: .21 };
  const xi = { formation: "4-4-2", out: [], players: [] };
  const analyst: Analyst = { built: issuedAt, record: {}, tested: null, games: { "77": {
    ...match, league: "eng.1", early: { p, goals: [1.5,1], over25: .5, btts: .5, score: "1-0", score_p: .13 },
    xi: { home: xi, away: xi }, style: { home: {}, away: {} }, market: p,
  } } };
  const weekly: Weekly = {
    built: issuedAt, window: ["2027-01-12","2027-01-18"], rules: { min_leg: .6, cap_mix: 4, cap_sport: 8, max_legs: 3 },
    markets: { "soccer/winner": { name: "Winner", usable: true, n: 1100 } },
    board: { history: {}, games: [{ ...match, hold: { home: [], away: [], total: [] },
      legs: [{ m: "winner", s: "home", l: null, t: "North City to win", p: 1.4, f: .66, c: .64, u: true }] }] },
    tabs: { mix: { title: "All sports", games: 1, unpriced: 0, candidates: 1, slips: { best: [], by_size: {} },
      rows: [{ ...match, legs: [{ ...match, market: "winner", side: "home", line: null, pick: "North City to win",
        price: 1.4, priced_chance: .66, chance: .64, market_usable: true, market_note: null, held_because: [] }] }] } },
  };
  const data = {
    loadedAt: new Date("2027-01-12T14:03:00Z"), runs: [], bets: [], leagues: [], transfer: [], leagueLogos: {},
    counts: { usable: 1, fixtures: 1 }, forward: { totals: { fixtures: 1, predictions: 1 }, freshness: [] },
    ledger: { verified: true, forecasts: 1, decisions: 0, bets: 0, oddsRows: 0, artifacts: 0 },
    forecasts: { settled: 0, scores: [], byType: [], underdogs: [], calibration: [] },
    paper: { pause: { status: "paused", recorded_at: new Date(issuedAt) }, paper: null, roiInterval: null, coverage: [], budget: { storageMb: 1, transferMb: 1, computeCuHours: 0, oddsCredits: 1 } },
    predictions: [{ ...teams, key: "fixture-1", code: "en.1", kickoff: new Date(kickoff), day: kickoff.slice(0,10), lightgbm: model,
      over25: .56, btts: .5, decision: null, outcome: null, market: null, elo: null, dixonColes: null, facts: null }],
  } as unknown as Dashboard;
  const side = { rest: 3, load14: 4, minutes14: null, rotation: 2, tactics: .4, replacement: -.12, chemistry: .5 };
  const metrics = { n: 120, acc: .55, loss: .99, brier: .58, streak: "W2", bins: [[.55,.52]] };
  const raw = { version: 1, generatedAt: issuedAt, correlatedLeagues: [["en.1","es.1"]],
    games: [{ id: match.id, fixtureKey: "fixture-1", league: "en.1", kickoff, issuedAt, source: "V4", status: "experimental",
      confirmed: true, heldBack: false, teams: ["1","2"], probabilities: { LightGBM: [.52,.27,.21], Analyst: p, V4: p, Market: p,
        V3: p, "V3.1": p, "V4-LightGBM": p, Bayesian: p, CatBoost: p }, confidence: .61, agreement: { matching: 7, total: 7 },
      history: [{ issuedAt, checkpoints: ["lineups","latest"], confirmed: true, probabilities: p }],
      lineupChanges: { home: { in: ["Player A"], dropped: ["Player B"] }, away: null },
      playerImpact: { home: [{ name: "Player <A>", impact: .22, missing: false }], away: [] }, signals: { home: side, away: side } }],
    performance: { "All leagues": { start: "2026-11-01", end: "2027-01-11", models: { LightGBM: metrics, V4: metrics },
      timings: {}, errors: {}, markets: {} } } };
  const input = { weekly, analyst, review: null, books: null, usPredictions: null, footballPredictions: null, valueRecord: null,
    press: null, usAnalyst: null, myBets: null, actions: SCOREVANE_ACTIONS, v4: prepareV4(raw, data) };
  return { data, input, raw };
}
