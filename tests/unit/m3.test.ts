import { describe, expect, it } from "vitest";

import { checkLicenses, LICENSE_CHECKS } from "../../src/compliance/licenses.js";
import { teamKey, toCsv } from "../../src/export/modeling.js";
import { SOURCES, SourceBlockedError } from "../../src/registry/sources.js";
import { parseFootballTxt } from "../../src/sources/footballtxt/parser.js";
import { NoOddsSource, requireOddsSource } from "../../src/sources/odds/interface.js";

const FILE = `= English Premier League 2026/27

# Date       Fri Aug 21 2026 - Sun May 30 2027 (282d)

▪ Matchday 1
  Fri Aug 21 2026
    20:00  Arsenal FC              v Coventry City FC         3-0 (2-0)
  Sat Aug 22
    15:00  Ipswich Town FC         v Sunderland AFC           2-1 (1-1)
           Everton FC              v Crystal Palace FC        0-0
           Brighton & Hove Albion FC v Aston Villa FC

▪ Matchday 20
  Sat Jan 2
    12:30  1. FC Köln              v SV 07 Elversberg
`;
const parse = (text = FILE, today = "2026-11-06") => parseFootballTxt(text, { code: "en.1", seasonLabel: "2026-27" }, today);

describe("parseFootballTxt", () => {
  it("reads a score with half-time", () => {
    expect(parse().fixtures[0]).toMatchObject({ homeRaw: "Arsenal FC", awayRaw: "Coventry City FC", ftHome: 3, ftAway: 0, htHome: 2, htAway: 0, status: "finished", round: "Matchday 1", kickoffLocalDate: "2026-08-21" });
  });

  it("carries the year and the time down to lines that omit them", () => {
    expect(parse().fixtures[2]).toMatchObject({ kickoffLocalDate: "2026-08-22", kickoffLocalTime: "15:00" });
  });

  it("reads a score with no half-time and flags it", () => {
    const row = parse().fixtures[2]!;
    expect(row).toMatchObject({ ftHome: 0, ftAway: 0, htHome: null });
    expect(row.qualityFlags).toContain("no_halftime");
  });

  it("does not treat a missing score as a result", () => {
    expect(parse().fixtures[3]).toMatchObject({ status: "result_missing", ftHome: null, awayRaw: "Aston Villa FC" });
  });

  it("rolls the year over at new year", () => {
    expect(parse().fixtures[4]).toMatchObject({ kickoffLocalDate: "2027-01-02", status: "scheduled", homeRaw: "1. FC Köln" });
  });

  it("keeps a team name that contains digits", () => {
    expect(parse().fixtures[4]?.awayRaw).toBe("SV 07 Elversberg");
  });

  it("never invents a UTC kickoff", () => {
    expect(parse().fixtures.every((row) => row.kickoffUtc === null)).toBe(true);
  });

  it("quarantines a line it does not understand", () => {
    const result = parse(`${FILE}    15:00  something odd here\n`);
    expect(result.quarantined[0]?.reason).toBe("unrecognised line");
  });

  it("quarantines an unknown match suffix instead of absorbing it into a name", () => {
    const result = parse(`▪ R\n  Sat Aug 22 2026\n    15:00  A FC  v B FC  [postponed]\n`);
    expect(result.fixtures).toEqual([]);
    expect(result.quarantined[0]?.reason).toBe("unrecognised match suffix");
  });

  it("keeps the country feed from counting a match twice", () => {
    expect(SOURCES.find((source) => source.sourceId === "openfootball-country")?.resultsRole).toBe("cross_check");
  });
});

describe("the odds interface", () => {
  it("has no usable source today", async () => {
    await expect(new NoOddsSource().fetchQuotes()).rejects.toThrow(SourceBlockedError);
  });

  it.each(["the-odds-api", "football-data-uk"])("refuses %s", (sourceId) => {
    const source = { sourceId, fetchQuotes: async () => [] };
    expect(() => requireOddsSource(source, "research")).toThrow(SourceBlockedError);
  });

  it("refuses an unregistered provider", () => {
    expect(() => requireOddsSource({ sourceId: "free-odds.example", fetchQuotes: async () => [] }, "research")).toThrow(SourceBlockedError);
  });
});

describe("the licence watch", () => {
  const recording = () => {
    const rows: unknown[][] = [];
    const sql = ((_strings: TemplateStringsArray, ...values: unknown[]) => { rows.push(values); return Promise.resolve([]); }) as never as import("postgres").Sql;
    (sql as unknown as { array: (value: unknown) => unknown }).array = (value) => value;
    return { sql, rows };
  };
  const pages = (text: string) => (async () => new Response(text)) as unknown as typeof fetch;

  it("covers every enabled third-party source", () => {
    const enabled = SOURCES.filter((source) => source.collection === "enabled" && source.kind !== "first_party_contract").map((source) => source.sourceId).sort();
    expect(LICENSE_CHECKS.map((check) => check.sourceId).sort()).toEqual(enabled);
  });

  it("fails when a licence sentence disappears", async () => {
    const { sql } = recording();
    const result = await checkLicenses(sql, pages("We have changed our terms."));
    expect(result.status).toBe("failed");
    expect(result.failed).toContain("gdelt");
  });

  it("requires both unauthenticated access and the Kalshi events read host", async () => {
    const { sql } = recording();
    const statement = "The requests in this guide do not require authentication.";
    const events = "https://external-api-read.kalshi.com/trade-api/v2/events/{event_ticker}";
    const check = async (text: string) => (await checkLicenses(sql, pages(text))).failed.includes("kalshi-public");
    expect(await check(statement + "\n" + events)).toBe(false);
    expect(await check("Authentication required. " + events)).toBe(true);
    expect(await check(statement)).toBe(true);
  });

  it("checks both GDELT grants on the terms page, not the www redirect to Data & Tools", async () => {
    const { sql } = recording();
    const url = "https://gdeltproject.org/about.html";
    const source = SOURCES.find((entry) => entry.sourceId === "gdelt");
    expect(source).toMatchObject({ licenseUrl: url, termsUrl: url });
    expect(LICENSE_CHECKS.find((entry) => entry.sourceId === "gdelt")?.url).toBe(url);
    const check = async (text: string) => (await checkLicenses(sql, pages(text))).failed.includes("gdelt");
    const grant = "unlimited and unrestricted use";
    const scope = "any academic, commercial, or governmental use";
    expect(await check(grant + " for " + scope)).toBe(false);
    expect(await check(grant)).toBe(true);
    expect(await check(scope)).toBe(true);
  });

  it("passes when the sentences are still there", async () => {
    const { sql } = recording();
    const text = LICENSE_CHECKS.flatMap((check) => check.phrases).join(" ");
    expect((await checkLicenses(sql, pages(text))).status).toBe("succeeded");
  });

  it("does not call an outage a licence change", async () => {
    const { sql } = recording();
    const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    const result = await checkLicenses(sql, down);
    expect(result.status).toBe("succeeded");
    expect(result.unreachable).toBe(LICENSE_CHECKS.length);
  });
});

describe("team keys", () => {
  it("prefers a LeagueCred link", () => {
    expect(teamKey("Arsenal FC", "abc")).toBe("t:abc");
  });

  it("gives a renamed club one key", () => {
    expect(teamKey("UC Sampdoria", undefined)).toBe(teamKey("Sampdoria", undefined));
    expect(teamKey("Ceará CE", undefined)).toBe(teamKey("Ceará SC", undefined));
  });

  it("keeps different clubs apart, and ignores a country code", () => {
    expect(teamKey("Brescia Calcio", undefined)).not.toBe(teamKey("Calcio Catania", undefined));
    expect(teamKey("Spartak Moskva (RUS)", undefined)).toBe(teamKey("Spartak Moskva", undefined));
  });
});

describe("CSV", () => {
  it("quotes what needs quoting and leaves nulls empty", () => {
    expect(toCsv([{ a: 'x,"y"', b: null }])).toBe('a,b\n"x,""y""",\n');
  });
});
