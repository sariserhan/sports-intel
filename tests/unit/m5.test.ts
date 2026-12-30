import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { type BookQuotes, buildConsensus, decide, settleBet } from "../../src/paper/decide.js";
import { PROTOCOL_HASH, PROTOCOL_V1 } from "../../src/paper/protocol.js";
import { bootstrapMean } from "../../src/paper/report.js";
import { budgetBreaches } from "../../src/reports/budget.js";
import { linkEvent } from "../../src/sources/odds/link.js";
import { MONTHLY_CREDIT_CEILING, MARKETS, ODDS_SPORTS, REGIONS, oddsUrl } from "../../src/sources/odds/theoddsapi.js";

const book = (bookmaker: string, home: number, draw: number, away: number): BookQuotes => ({ bookmaker, prices: { home, draw, away } });
const books = [book("a", 2, 3.5, 4), book("b", 2.05, 3.4, 3.9), book("c", 1.95, 3.6, 4.1)];
const fair = { home: 0.47, draw: 0.28, away: 0.25 };

describe("the registered protocol", () => {
  it("states the rules the study was approved with", () => {
    expect(PROTOCOL_V1.model).toEqual({ id: "lightgbm", version: "m3-1", market: "1x2" });
    expect(PROTOCOL_V1.selection.minimumAdvantage).toBe(0.05);
    expect(PROTOCOL_V1.staking.stakeUsd).toBe(10);
    expect(PROTOCOL_V1.competitions).toEqual(["en.1", "es.1", "it.1", "de.1", "fr.1"]);
    expect(PROTOCOL_V1.competitions).not.toContain("tr.1");
  });

  it("has a hash that cannot drift unnoticed", () => {
    expect(PROTOCOL_HASH).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync("docs/PAPER_STUDY.md", "utf8")).toContain(PROTOCOL_HASH);
  });
});

describe("buildConsensus", () => {
  it("removes each book's margin, and sums to one", () => {
    const consensus = buildConsensus(books)!;
    expect(consensus.books).toBe(3);
    expect(Object.values(consensus.probabilities).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1);
    expect(consensus.medianPrices.home).toBe(2);
  });

  it("ignores a book missing an outcome, since its margin cannot be removed", () => {
    expect(buildConsensus([...books, { bookmaker: "partial", prices: { home: 9 } }])?.books).toBe(3);
  });

  it("has no consensus without a price", () => {
    expect(buildConsensus([])).toBeNull();
  });
});

describe("decide", () => {
  it("makes no bet without enough books, whatever the model says", () => {
    expect(decide({ home: 0.9, draw: 0.05, away: 0.05 }, books.slice(0, 2)).decision).toBe("insufficient_books");
  });

  it("makes no bet when the model roughly agrees with the market", () => {
    expect(decide(fair, books).decision).toBe("no_edge");
  });

  it("bets when the advantage clears the line and value is positive", () => {
    const result = decide({ home: 0.56, draw: 0.24, away: 0.2 }, books);
    expect(result.decision).toBe("bet");
    if (result.decision === "bet") expect(result.pick).toMatchObject({ selection: "home", price: 2 });
  });

  it("does not bet just under the line", () => {
    const consensus = buildConsensus(books)!;
    const model = { home: consensus.probabilities.home + 0.0499, draw: 0.2, away: 0.2 };
    expect(decide(model, books).decision).toBe("no_edge");
  });

  it("takes only one selection, the highest expected value", () => {
    const wide = [book("a", 4, 4, 2), book("b", 4, 4, 2), book("c", 4, 4, 2)];
    const result = decide({ home: 0.34, draw: 0.32, away: 0.34 }, wide);
    expect(result.decision).toBe("bet");
    if (result.decision === "bet") {
      expect(result.pick.selection).toBe("home");
      expect(result.candidates.filter((row) => row.qualifies)).toHaveLength(2);
    }
  });

  it("refuses an advantage with no value at the price", () => {
    const tight = [book("a", 1.5, 4, 7), book("b", 1.5, 4, 7), book("c", 1.5, 4, 7)];
    const consensus = buildConsensus(tight)!;
    const result = decide({ home: consensus.probabilities.home + 0.05, draw: 0.1, away: 0.1 }, tight);
    expect(result.decision === "bet" ? result.pick.expectedValue : 1).toBeGreaterThan(0);
  });
});

describe("settleBet", () => {
  it("pays the stake times the odds less one", () => {
    expect(settleBet("home", 2.5, 10, 2, 1)).toEqual({ outcome: "home", won: true, profit: 15 });
  });

  it("loses the stake", () => {
    expect(settleBet("away", 3, 10, 1, 1)).toEqual({ outcome: "draw", won: false, profit: -10 });
  });
});

describe("linkEvent", () => {
  const fixture = (key: string, home: string, away: string, date: string | null) => ({ source: "s", key, home, away, date });
  const event = { id: "e", code: "en.1", home: "Arsenal", away: "Chelsea", commence: new Date("2026-11-07T15:00:00Z") };

  it("matches both clubs and a nearby date", () => {
    expect(linkEvent(event, [fixture("k", "Arsenal FC", "Chelsea FC", "2026-11-07")])).toMatchObject({ state: "matched", fixture: { key: "k" } });
  });

  it("allows for local and UTC dates differing by a day", () => {
    expect(linkEvent({ ...event, commence: new Date("2026-11-08T00:30:00Z") }, [fixture("k", "Arsenal FC", "Chelsea FC", "2026-11-07")]).state).toBe("matched");
  });

  it("does not match the return fixture", () => {
    expect(linkEvent(event, [fixture("k", "Chelsea FC", "Arsenal FC", "2026-11-07")]).state).toBe("unmatched");
  });

  it("matches a moved fixture and says so, since a pairing happens once a season", () => {
    expect(linkEvent(event, [fixture("k", "Arsenal FC", "Chelsea FC", "2026-11-15")])).toMatchObject({ state: "matched", moved: true });
    expect(linkEvent(event, [fixture("k", "Arsenal FC", "Chelsea FC", "2026-11-07")])).toMatchObject({ moved: false });
  });

  it("uses the reviewed spellings", () => {
    const bayern = { ...event, code: "de.1", home: "Bayern Munich", away: "Borussia Dortmund" };
    expect(linkEvent(bayern, [fixture("k", "FC Bayern München", "Borussia Dortmund", "2026-11-07")]).state).toBe("matched");
    const lyon = { ...event, code: "fr.1", home: "Brest", away: "Lyon" };
    expect(linkEvent(lyon, [fixture("k", "Stade Brestois 29", "Olympique Lyonnais", "2026-11-07")]).state).toBe("matched");
  });

  it("does not match the same pairing on a far date", () => {
    expect(linkEvent(event, [fixture("k", "Arsenal FC", "Chelsea FC", "2027-02-01")]).state).toBe("unmatched");
  });

  it("quarantines two candidates, never choosing", () => {
    const two = [fixture("a", "Arsenal FC", "Chelsea FC", "2026-11-07"), fixture("b", "Arsenal", "Chelsea", "2026-11-07")];
    expect(linkEvent(event, two)).toMatchObject({ state: "ambiguous", candidates: 2 });
  });

  it("never fuzzy-matches a similar club", () => {
    expect(linkEvent({ ...event, home: "Manchester City", away: "Liverpool" }, [fixture("k", "Manchester United FC", "Liverpool FC", "2026-11-07")]).state).toBe("unmatched");
  });
});

describe("odds requests", () => {
  it("asks only for live 1X2 prices, never paid history", () => {
    for (const sport of Object.values(ODDS_SPORTS)) expect(oddsUrl(sport)).not.toContain("historical");
    expect(MARKETS).toBe("h2h");
  });

  it("lets several runs a day through, leaving the monthly ceiling as the real limit", async () => {
    const { getSource } = await import("../../src/registry/sources.js");
    expect(getSource("the-odds-api-free").quota.maxRequestsPerDay).toBeGreaterThanOrEqual(Object.keys(ODDS_SPORTS).length * 6);
  });

  it("sizes every collected source's daily cap for repeated runs", async () => {
    const { SOURCES } = await import("../../src/registry/sources.js");
    const perRun: Readonly<Record<string, number>> = { "wikipedia-results": 7, "openfootball-country": 7, openligadb: 3, "the-odds-api-free": 5 };
    for (const [sourceId, requests] of Object.entries(perRun)) {
      expect(SOURCES.find((source) => source.sourceId === sourceId)!.quota.maxRequestsPerDay, sourceId).toBeGreaterThanOrEqual(requests * 8);
    }
  });

  it("costs 10 credits a run, so a month stays under the ceiling", () => {
    expect(REGIONS.split(",").length * MARKETS.split(",").length * Object.keys(ODDS_SPORTS).length * 31).toBeLessThan(MONTHLY_CREDIT_CEILING);
  });
});

describe("budget", () => {
  const safe = { storageMb: 100, transferMb: 100, computeCuHours: 1, oddsCredits: 0 };

  it("passes inside the limits", () => {
    expect(budgetBreaches(safe)).toEqual([]);
  });

  it.each([["storage", { storageMb: 801 }], ["transfer", { transferMb: 4001 }], ["compute", { computeCuHours: 81 }]])("stops on %s", (name, change) => {
    expect(budgetBreaches({ ...safe, ...change })[0]).toContain(name);
  });
});

describe("bootstrapMean", () => {
  it("gives nothing for a handful of points", () => {
    expect(bootstrapMean([1, 2])).toBeNull();
  });

  it("brackets the true mean and is repeatable", () => {
    const values = Array.from({ length: 400 }, (_, index) => (index % 2 ? 1 : -1));
    const interval = bootstrapMean(values)!;
    expect(interval.low).toBeLessThan(0);
    expect(interval.high).toBeGreaterThan(0);
    expect(bootstrapMean(values)).toEqual(interval);
  });
});
