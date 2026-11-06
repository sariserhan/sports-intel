import { describe, expect, it } from "vitest";

import { type Ledger, ledgerDifferences } from "../../src/audit/ledger.js";
import { type MatchRow, type Quote, dixonColes, marketAt, matchType, pairedDifference, renderBenchmark, score, underdogCalibration, underdogSide, weekOf } from "../../src/benchmark/market.js";
import type { Selection } from "../../src/paper/decide.js";

const KICKOFF = new Date("2026-11-07T15:00:00Z");
const at = (time: string) => new Date(`2026-11-07T${time}:00Z`);

function book(name: string, observedAt: Date, prices: Record<Selection, number> = { home: 2, draw: 3.5, away: 4 }, quotedAt: Date | null = observedAt): Quote[] {
  return (Object.entries(prices) as [Selection, number][]).map(([selection, price]) => ({ bookmaker: name, selection, price, observedAt, quotedAt }));
}

describe("marketAt", () => {
  const three = (time: string, prices?: Record<Selection, number>) => ["a", "b", "c"].flatMap((name) => book(name, at(time), prices));

  it("removes the margin and sums to one", () => {
    const market = marketAt(three("10:00"), KICKOFF)!;
    expect(market.books).toBe(3);
    expect(market.probabilities.home + market.probabilities.draw + market.probabilities.away).toBeCloseTo(1, 10);
    expect(market.probabilities.home / market.probabilities.away).toBeCloseTo(2, 10);
  });

  it("never uses a price from kickoff on", () => {
    const market = marketAt([...three("10:00"), ...three("15:00", { home: 9, draw: 9, away: 1.1 })], KICKOFF)!;
    expect(market.observedAt).toEqual(at("10:00"));
  });

  it("refuses a quote the book stamped after kickoff, even if seen before", () => {
    expect(marketAt(["a", "b", "c"].flatMap((name) => book(name, at("14:00"), undefined, at("15:30"))), KICKOFF)).toBeNull();
  });

  it("does not mix books from different snapshots", () => {
    expect(marketAt([...book("a", at("10:00")), ...book("b", at("10:00")), ...book("c", at("12:00"))], KICKOFF)).toBeNull();
  });

  it("needs three complete books", () => {
    expect(marketAt(["a", "b"].flatMap((name) => book(name, at("10:00"))), KICKOFF)).toBeNull();
    expect(marketAt(["a", "b", "c"].flatMap((name) => book(name, at("10:00")).filter((quote) => quote.selection !== "draw")), KICKOFF)).toBeNull();
  });

  it("can stop at the moment of a forecast", () => {
    expect(marketAt([...three("09:00"), ...three("12:00")], KICKOFF, at("10:00"))!.observedAt).toEqual(at("09:00"));
  });
});

const flat = { home: 0.4, draw: 0.3, away: 0.3 };
const snapshot = { probabilities: flat, books: 3, observedAt: at("10:00") };
function row(outcome: Selection | null, lightgbm = flat, day = "2026-11-07"): MatchRow {
  return {
    key: "k", code: "en.1", kickoff: new Date(`${day}T15:00:00Z`), firstCohort: false, outcome, predictedAt: at("05:00"), targetDate: day, featureCutoff: new Date("2026-11-04T00:00:00Z"),
    market: snapshot, aligned: null, forecasts: { lightgbm, elo: flat, dixon_coles: flat }, claims: 0,
  };
}

describe("the scoring", () => {
  it("is a proper score on the stated probability", () => {
    expect(score([row("home")], "market")!.logLoss).toBeCloseTo(-Math.log(0.4), 10);
  });

  it("ignores matches without a result", () => {
    expect(score([row(null)], "market")).toBeNull();
  });

  it("gives a negative difference to the better forecaster", () => {
    const sharp = { home: 0.7, draw: 0.2, away: 0.1 };
    const days = ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09"];
    const result = pairedDifference(days.map((day) => row("home", sharp, day)), "lightgbm", "market")!;
    expect(result.mean).toBeLessThan(0);
    expect(result.high).toBeLessThan(0);
  });

  it("gives no interval on under five weeks", () => {
    expect(pairedDifference([row("home")], "lightgbm", "market")).toMatchObject({ low: null, high: null });
  });

  it("groups a Monday and a Sunday into one week", () => {
    expect(weekOf(new Date("2026-11-02T12:00:00Z"))).toBe(weekOf(new Date("2026-11-08T12:00:00Z")));
    expect(weekOf(new Date("2026-11-08T12:00:00Z"))).not.toBe(weekOf(new Date("2026-11-09T12:00:00Z")));
  });
});

describe("categories", () => {
  it("names match types from the market", () => {
    expect(matchType({ home: 0.6, draw: 0.2, away: 0.2 })).toBe("favourite");
    expect(matchType({ home: 0.2, draw: 0.2, away: 0.6 })).toBe("favourite");
    expect(matchType({ home: 0.4, draw: 0.3, away: 0.3 })).toBe("balanced");
    expect(matchType({ home: 0.5, draw: 0.3, away: 0.2 })).toBe("moderate");
  });

  it("calls the lower-rated team the underdog, never the draw", () => {
    expect(underdogSide({ home: 0.6, draw: 0.3, away: 0.1 })).toBe("away");
    expect(underdogSide({ home: 0.1, draw: 0.2, away: 0.7 })).toBe("home");
  });

  it("counts an underdog win", () => {
    const [bucket] = underdogCalibration([row("away"), row("home")]);
    expect(bucket).toMatchObject({ bucket: "0.25-0.35", n: 2, observed: 0.5 });
  });
});

describe("dixonColes", () => {
  it("normalizes the stored goal model", () => {
    expect(dixonColes({ dc_home: 0.5, dc_draw: 0.25, dc_away: 0.25 })).toEqual({ home: 0.5, draw: 0.25, away: 0.25 });
    expect(dixonColes({ dc_home: 1, dc_draw: 1, dc_away: 2 })).toEqual({ home: 0.25, draw: 0.25, away: 0.5 });
  });

  it("is absent when the feature is", () => {
    expect(dixonColes({ dc_home: null, dc_draw: 0.3, dc_away: 0.3 })).toBeNull();
  });
});

describe("renderBenchmark", () => {
  const counts = { fixtures: 1, unlinked: 0, forecastAfterKickoff: 0, noMarket: 0, incomplete: 0, usable: 1, settled: 0, quotesAfterKickoff: 0 };

  it("scores nothing before a result exists", () => {
    expect(renderBenchmark({ rows: [row(null)], counts })).toContain("nothing is scored");
  });

  it("marks a small sample", () => {
    expect(renderBenchmark({ rows: [row("home")], counts })).toContain("(too few)");
  });

  it("never says a bet or a profit was made", () => {
    expect(renderBenchmark({ rows: [row("home")], counts })).not.toMatch(/profit|ROI|expected value/i);
  });
});

describe("ledgerDifferences", () => {
  const ledger = { cutoff: "c", forecasts: 180, forecastHash: "a", decisions: 44, bets: 16, decisionHash: "b", oddsRows: 1, oddsHash: "c", artifacts: 1, artifactHash: "d", protocolHash: "e", registeredAt: "f" } satisfies Ledger;

  it("is empty for an identical ledger", () => {
    expect(ledgerDifferences(ledger, { ...ledger })).toEqual([]);
  });

  it("names what changed", () => {
    expect(ledgerDifferences(ledger, { ...ledger, oddsHash: "x" })).toEqual(["oddsHash: c became x"]);
  });
});
