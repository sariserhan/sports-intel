import { describe, expect, it } from "vitest";

import { type ReplayedQuote, compareDecision, quotesAsOf } from "../../src/audit/paper.js";
import { type BookQuotes, type Selection, decide } from "../../src/paper/decide.js";
import { parseOdds } from "../../src/sources/odds/theoddsapi.js";

const BOOKS: BookQuotes[] = ["a", "b", "c"].map((bookmaker) => ({ bookmaker, prices: { home: 2.2, draw: 3.4, away: 3.3 } }));
const MODEL: Record<Selection, number> = { home: 0.55, draw: 0.25, away: 0.2 };

function stored() {
  const result = decide(MODEL, BOOKS);
  if (result.decision !== "bet") throw new Error("The fixture should bet.");
  const { pick } = result;
  return {
    decision: "bet", selection: pick.selection, decimal_odds: String(pick.price), model_probability: String(pick.model), consensus_probability: String(pick.consensus),
    advantage: String(pick.advantage), expected_value: String(pick.expectedValue), detail: { books: result.books, candidates: result.candidates, bookmakers: ["a", "b", "c"] },
  };
}

describe("compareDecision", () => {
  it("finds nothing when the stored decision is exact", () => {
    expect(compareDecision(stored(), BOOKS, MODEL).differences).toEqual([]);
  });

  it("notices a stored price that was changed", () => {
    expect(compareDecision({ ...stored(), decimal_odds: "2.3" }, BOOKS, MODEL).differences).toContain("stored odds differ");
  });

  it("notices when a different forecast would change the bet", () => {
    expect(compareDecision(stored(), BOOKS, { home: 0.4, draw: 0.3, away: 0.3 }).differences[0]).toMatch(/decision bet became/);
  });
});

describe("quotesAsOf", () => {
  const at = (time: string) => new Date(`2026-11-06T${time}:00Z`);
  const quote = (price: number, time: string, event = "e"): ReplayedQuote => ({ event, bookmaker: "a", selection: "home", price, observedAt: at(time), quotedAt: "" });

  it("takes the newest quote seen by the decision, and nothing after it", () => {
    const quotes = [quote(2, "19:00"), quote(2.1, "19:30"), quote(2.2, "20:30")];
    expect(quotesAsOf(quotes, "e", at("20:00"), at("18:00"), at("22:00")).map((row) => row.price)).toEqual([2.1]);
  });

  it("ignores other events, prices before registration, and prices from kickoff on", () => {
    const quotes = [quote(2, "17:00"), quote(2.1, "19:00", "other"), quote(2.2, "22:00")];
    expect(quotesAsOf(quotes, "e", at("23:00"), at("18:00"), at("22:00"))).toEqual([]);
  });
});

describe("the odds parser", () => {
  it("keeps rows only for matches within a week, and everything when replaying raw bytes", () => {
    const market = { key: "h2h", outcomes: [{ name: "A", price: 2 }, { name: "B", price: 3 }, { name: "Draw", price: 3.1 }] };
    const event = (id: string, commence_time: string) => ({ id, commence_time, home_team: "A", away_team: "B", bookmakers: [{ key: "x", last_update: "2026-11-07T10:00:00Z", markets: [market] }] });
    const body = new TextEncoder().encode(JSON.stringify([event("near", "2026-11-10T15:00:00Z"), event("far", "2026-11-30T15:00:00Z")]));
    expect(new Set((parseOdds(body, "en.1", new Date("2026-11-07T05:00:00Z")).odds ?? []).map((row) => row.providerEventId))).toEqual(new Set(["near"]));
    expect(new Set((parseOdds(body, "en.1").odds ?? []).map((row) => row.providerEventId))).toEqual(new Set(["near", "far"]));
  });

  it("keeps back prices and drops the lay market the provider sends unasked", () => {
    const outcomes = [{ name: "A", price: 2 }, { name: "B", price: 3 }, { name: "Draw", price: 3.1 }];
    const body = new TextEncoder().encode(JSON.stringify([{
      id: "e", commence_time: "2026-11-07T15:00:00Z", home_team: "A", away_team: "B",
      bookmakers: [{ key: "betfair_ex_eu", last_update: "2026-11-07T10:00:00Z", markets: [{ key: "h2h", outcomes }, { key: "h2h_lay", outcomes: outcomes.map((row) => ({ ...row, price: 9 })) }] }],
    }]));
    const parsed = parseOdds(body, "en.1").odds ?? [];
    expect(parsed).toHaveLength(3);
    expect(parsed.every((row) => row.decimalOdds < 9)).toBe(true);
  });
});
