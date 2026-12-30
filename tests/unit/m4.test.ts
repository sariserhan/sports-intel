import { describe, expect, it, vi } from "vitest";

import { judgeFreshness } from "../../src/forward/dataset.js";
import { closingLineValue, impliedProbabilities, paperResults } from "../../src/forward/market.js";
import { actualClass, scoreProbabilities } from "../../src/forward/settle.js";
import { GuardedHttpClient, type LedgerEntry } from "../../src/ingest/http.js";
import { SOURCES, SourceBlockedError, assertUse, getSource } from "../../src/registry/sources.js";
import { parseFootballTxt } from "../../src/sources/footballtxt/parser.js";
import { requireOddsSource } from "../../src/sources/odds/interface.js";
import { MONTHLY_CREDIT_CEILING, ODDS_SPORTS, leagueOrder, dailyCreditsLeft, parseOdds, selectionFor } from "../../src/sources/odds/theoddsapi.js";
import { parseMatrix } from "../../src/sources/wikipedia/parser.js";

const PAGE = { code: "en.1", seasonLabel: "2026-27", title: "t" };
const revision = (content: string) => ({ title: "t", revid: 5, timestamp: "2026-11-03T06:56:37Z", content });
const MATRIX = `
|update=2 November 2026
|name_ARS=[[Arsenal F.C.|Arsenal]]
|name_CHE=[[Chelsea F.C.]]
|name_COV = Coventry City
|match_ARS_CHE=[[Arsenal F.C.–Chelsea F.C. rivalry|2–1]]
|match_ARS_COV=3–0
|match_CHE_ARS=a
|match_CHE_COV=
|match_COV_ARS = 0−0 | match_COV_CHE = 1-2<ref name="x">note</ref>
}}</onlyinclude>`;

describe("parseMatrix", () => {
  const parsed = parseMatrix(revision(MATRIX), PAGE);

  it("reads plain, linked, spaced and minus-sign scores", () => {
    expect(parsed.fixtures.map((row) => [row.homeRaw, row.awayRaw, row.ftHome, row.ftAway])).toEqual([
      ["Arsenal F.C.", "Chelsea F.C.", 2, 1], ["Arsenal F.C.", "Coventry City", 3, 0], ["Coventry City", "Arsenal F.C.", 0, 0], ["Coventry City", "Chelsea F.C.", 1, 2],
    ]);
  });

  it("treats a blank cell and the upcoming marker as no result", () => {
    expect(parsed.fixtures.some((row) => row.homeRaw === "Chelsea F.C.")).toBe(false);
    expect(parsed.quarantined).toEqual([]);
  });

  it("has no match date of its own, and never takes one from the page", () => {
    expect(parsed.fixtures.every((row) => row.kickoffLocalDate === null && row.kickoffUtc === null)).toBe(true);
    expect(parsed.fixtures[0]?.qualityFlags).toContain("no_match_date");
  });

  it("skips scheduled dates without swallowing scores or unknown templates", () => {
    const result = parseMatrix(revision(`|name_A=A
|name_B=B
|match_A_B={{small|5 Feb}} |match_B_A=2–1
|match_A_C={{small|awarded}}
|match_B_C=[[Rotterdam derby|{{small|16 Jan}}]]}}`), PAGE);
    expect(result.received).toBe(2);
    expect(result.fixtures).toMatchObject([{ homeRaw: "B", awayRaw: "A", ftHome: 2, ftAway: 1 }]);
    expect(result.quarantined).toHaveLength(1);
  });

  it("does not read the closing braces as a cell", () => {
    expect(parseMatrix(revision("|name_A=A\n|name_B=B\n|match_A_B=}}<noinclude>"), PAGE).quarantined).toEqual([]);
  });

  it("quarantines a cell it cannot read, and a code with no name", () => {
    const odd = parseMatrix(revision("|name_A=A\n|name_B=B\n|match_A_B=awarded\n|match_A_C=1–0"), PAGE);
    expect(odd.fixtures).toEqual([]);
    expect(odd.quarantined.map((row) => row.reason)).toEqual(["cell is not a score", "team code has no name"]);
  });
});

describe("Football.TXT variants", () => {
  const TURKEY = `▪ Regular Season - 3
Fri Aug 28
  21:30   Gençlerbirligi  1-1 (0-0)  BB Erzurumspor
                  (Adama TRAORE 66'; Eren Tozlu 55')
Sat Aug 29
  19:00   Atiker Konyaspor  1-2 (1-0)  Kocaelispor
                  (Marko Jevtovic 12';
                   Darko Churlinov 50', 90')
  20:00   Göztepe  2-4  Gaziantep FK

▪ Regular Season - 20
          Amed   v   Fenerbahçe
`;
  const parsed = parseFootballTxt(TURKEY, { code: "tr.1", seasonLabel: "2026-27" }, "2026-11-06");

  it("reads a score between the teams", () => {
    expect(parsed.fixtures[0]).toMatchObject({ homeRaw: "Gençlerbirligi", awayRaw: "BB Erzurumspor", ftHome: 1, ftAway: 1, htHome: 0, kickoffLocalDate: "2026-08-28", kickoffLocalTime: "21:30" });
  });

  it("reads a middle score with no half-time", () => {
    expect(parsed.fixtures[2]).toMatchObject({ ftHome: 2, ftAway: 4, htHome: null });
  });

  it("skips scorer lines instead of reading them as matches", () => {
    expect(parsed.fixtures).toHaveLength(4);
    expect(parsed.quarantined).toEqual([]);
  });

  it("does not carry a date into an undated round", () => {
    expect(parsed.fixtures[3]).toMatchObject({ homeRaw: "Amed", kickoffLocalDate: null, status: "scheduled" });
    expect(parsed.fixtures[3]?.qualityFlags).toContain("no_fixture_date");
  });
});

describe("judgeFreshness", () => {
  const match = (date: string, hasResult = true) => ({ date, hasResult });

  it("passes when results are recent and complete", () => {
    expect(judgeFreshness("x", "2026-11-06", [match("2026-11-02"), match("2026-10-30")])).toMatchObject({ status: "fresh", lastResultDate: "2026-11-02" });
  });

  it("calls old results stale, whatever else is true", () => {
    expect(judgeFreshness("x", "2026-11-06", [match("2026-09-20")])).toMatchObject({ status: "stale", reason: "newest result is 2026-09-20" });
  });

  it("calls a feed with gaps stale, even with a recent result", () => {
    const played = [match("2026-11-02"), ...Array.from({ length: 9 }, () => match("2026-11-01", false))];
    expect(judgeFreshness("x", "2026-11-06", played).status).toBe("stale");
  });

  it("does not count yesterday's match as overdue", () => {
    expect(judgeFreshness("x", "2026-11-06", [match("2026-11-02"), match("2026-11-05", false)]).status).toBe("fresh");
  });

  it("calls no results stale", () => {
    expect(judgeFreshness("x", "2026-11-06", []).status).toBe("stale");
  });
});

describe("settlement scoring", () => {
  it("derives the outcome for each market", () => {
    expect(actualClass("1x2", 2, 2)).toBe("draw");
    expect(actualClass("over25", 2, 1)).toBe("yes");
    expect(actualClass("over25", 1, 1)).toBe("no");
    expect(actualClass("btts", 1, 0)).toBe("no");
  });

  it("scores against known values", () => {
    const score = scoreProbabilities("1x2", { home: 0.5, draw: 0.25, away: 0.25 }, "home");
    expect(score.logLoss).toBeCloseTo(Math.log(2));
    expect(score.brier).toBeCloseTo(0.375);
    expect(score.correct).toBe(true);
  });

  it("marks a wrong favourite", () => {
    expect(scoreProbabilities("1x2", { home: 0.5, draw: 0.25, away: 0.25 }, "away").correct).toBe(false);
  });
});

describe("market arithmetic", () => {
  it("removes the bookmaker margin", () => {
    const { probabilities, margin } = impliedProbabilities([{ selection: "home", decimalOdds: 2 }, { selection: "away", decimalOdds: 2 }, { selection: "draw", decimalOdds: 4 }]);
    expect(margin).toBeCloseTo(0.25);
    expect(probabilities.home).toBeCloseTo(0.4);
    expect(Object.values(probabilities).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1);
  });

  it("measures closing-line value", () => {
    expect(closingLineValue(2.2, 2)).toBeGreaterThan(0);
    expect(closingLineValue(1.9, 2)).toBeLessThan(0);
  });

  it("reports no return from no bets, instead of zero", () => {
    expect(paperResults([])).toBeNull();
  });

  it("tracks profit, ROI and drawdown", () => {
    const result = paperResults([{ stake: 1, decimalOdds: 3, won: true }, { stake: 1, decimalOdds: 2, won: false }, { stake: 1, decimalOdds: 2, won: false }, { stake: 1, decimalOdds: 2, won: true }]);
    expect(result).toMatchObject({ bets: 4, staked: 4, profit: 1, roi: 0.25, maxDrawdown: 2 });
  });
});

describe("the odds adapter", () => {
  const events = [{
    id: "abc", sport_key: "soccer_epl", commence_time: "2026-11-07T15:00:00Z", home_team: "Arsenal", away_team: "Chelsea",
    bookmakers: [{ key: "betmgm", title: "BetMGM", last_update: "2026-11-06T10:00:00Z", markets: [{ key: "h2h", outcomes: [{ name: "Arsenal", price: 2.1 }, { name: "Chelsea", price: 3.4 }, { name: "Draw", price: 3.3 }] }] }],
  }];

  it("reads a provider event into quotes, keeping the bookmaker's own time", () => {
    const parsed = parseOdds(new TextEncoder().encode(JSON.stringify(events)), "en.1");
    expect(parsed.odds).toHaveLength(3);
    expect(parsed.odds?.[0]).toMatchObject({ bookmaker: "betmgm", selection: "home", decimalOdds: 2.1, quotedAt: "2026-11-06T10:00:00Z", competitionCode: "en.1", fixtureKey: "oddsapi|abc" });
  });

  it("ignores an outcome it cannot place, instead of guessing", () => {
    expect(selectionFor("Someone else", "Arsenal", "Chelsea")).toBeNull();
  });

  it("prices imminent leagues first, defers known breaks and retains unknown schedules", () => {
    const now = new Date("2026-12-30T05:00Z");
    const order = leagueOrder({ "en.1": +now + 48 * 3600000, "de.1": +now + 90 * 3600000, "it.1": +now + 3600000 }, now);
    expect(order.map(([code]) => code)).toEqual(["it.1", "en.1", "es.1", "fr.1"]);
  });

  it.each(["2027-02", "2028-02", "2027-04", "2027-01"])("paces the entire free allowance through %s", month => {
    let used = 0;
    const day = new Date(month + "-01T00:00Z");
    while (day.toISOString().startsWith(month)) {
      const share = dailyCreditsLeft(day, used, used);
      expect(share).toBeGreaterThanOrEqual(16);
      expect(dailyCreditsLeft(day, used, used + share)).toBe(0);
      used += share;
      day.setUTCDate(day.getUTCDate() + 1);
    }
    expect(used).toBe(500);
  });

  it("covers the five study leagues and stays under the free allowance", () => {
    expect(Object.keys(ODDS_SPORTS)).toHaveLength(5);
    expect(MONTHLY_CREDIT_CEILING).toBe(500);
  });

  it("never lets the key reach a log, a stored URL, or an error", async () => {
    const ledger: LedgerEntry[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain("apiKey=SECRET");
      return new Response("[]", { headers: { "x-requests-used": "2" } });
    });
    const source = getSource("the-odds-api-free");
    const client = new GuardedHttpClient(source, { fetch: fetchMock as never, sleep: async () => {}, now: () => 0, requestsToday: async () => 0, record: async (entry) => { ledger.push(entry); } });
    const response = await client.get("https://api.the-odds-api.com/v4/sports/soccer_epl/odds?regions=us", "application/json", { apiKey: "SECRET" });
    expect(JSON.stringify(ledger)).not.toContain("SECRET");
    expect(response.url).not.toContain("SECRET");
    expect(response.headers["x-requests-used"]).toBe("2");
  });

  it("does not put a network error's text, which can hold the URL, in a failure", async () => {
    const failing = vi.fn(async () => { throw new Error("connect failed for ...apiKey=SECRET"); });
    const client = new GuardedHttpClient(getSource("the-odds-api-free"), { fetch: failing as never, sleep: async () => {}, now: () => 0, requestsToday: async () => 0, record: async () => {} });
    await expect(client.get("https://api.the-odds-api.com/x", "application/json", { apiKey: "SECRET" })).rejects.not.toThrow(/SECRET/);
  });

  it("passes the gate for the free plan, and still refuses the paid one", () => {
    expect(() => requireOddsSource({ sourceId: "the-odds-api-free", fetchQuotes: async () => [] }, "ml_training")).not.toThrow();
    expect(() => requireOddsSource({ sourceId: "the-odds-api", fetchQuotes: async () => [] }, "research")).toThrow(SourceBlockedError);
  });

  it("is barred from redistribution by its terms", () => {
    expect(() => assertUse("the-odds-api-free", "redistribution")).toThrow(SourceBlockedError);
  });

  it("keeps Football-Data.co.uk quarantined", () => {
    expect(SOURCES.find((source) => source.sourceId === "football-data-uk")?.collection).toBe("blocked");
  });
});
