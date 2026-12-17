import { describe, expect, it } from "vitest";

import { contracts, coverage, domestic, homeClub, plain, seasonOf, section, tableRows } from "../../src/dashboard/broadcasters.js";
import { coachesQuery, parseCoaches } from "../../src/dashboard/coaches.js";
import { SCORES_SCRIPT, renderScores, scoreExtras } from "../../src/dashboard/scores.js";

const L = new Function(`${SCORES_SCRIPT}; return SCORES_LOGIC;`)() as {
  clubKey(name: string): string; coachFor(name: string, clubs: [string[], string][]): string | null;
  flagFor(country: string): string; wikiLink(title: string): string;
  sides(sport: string): [string, string]; pinFirst<T extends { s: string; l: string }>(leagues: T[], starred: Set<string>): T[]; readStars(raw: string | null): Set<string>;
};

// Shaped like the Premier League and Champions League articles: rowspans across countries,
// references, footnotes, links with labels and list templates inside a cell.
const PAGE = `Intro.
==Europe==
{| class="wikitable sortable"
|-
!Country !! Broadcasters
|-
| rowspan=2| [[Sky Deutschland|Sky Sport]]<ref>{{cite web|url=x}}</ref>
|-
| Germany
| Wrong way round, skipped
|-
| Ghana
| rowspan=2| SportyTV{{efn|name=ENG}}<ref name=a/>
|-
| Kenya
|-
| Ireland
|{{flatlist|
*[[RTÉ]]{{Efn|name=SuperCup}}
*[[Prime Video]]{{efn|First pick Tuesday match|name=Tuesday}}
}}
|}
===2027-31===
{| class="wikitable"
!Territory
!Rights holder
!Ref
|-
|Ireland
|[[Disney+]]
|<ref>x</ref>
|}
`;

describe("the broadcaster lists", () => {
  it("reads a cell's text: link labels, list items, no references or footnotes", () => {
    expect(plain("[[Sky Italia|Sky]]<ref>{{cite|x}}</ref><br/>DAZN <small>(three matches)</small>")).toBe("Sky\nDAZN");
    expect(plain("{{flatlist|\n*[[TVP]]{{efn|x}}\n*[[Canal+ Polska|Canal+]]\n}}")).toBe("TVP\nCanal+");
    expect(plain("{{ill|GOLT|es|Gol Televisión}}")).toBe("GOLT");
  });

  it("fills rowspans down the column", () => {
    const rows = tableRows(`{|\n!A!!B\n|-\n|rowspan="2"|x\n|y\n|-\n|z\n|}`);
    expect(rows.map((r) => r.cells)).toEqual([["A", "B"], ["x", "y"], ["x", "z"]]);
  });

  it("pairs each country with its broadcasters across the article's tables", () => {
    const all = new Map(coverage(PAGE));
    expect(all.get("Ghana")).toEqual(["SportyTV"]);
    expect(all.get("Kenya")).toEqual(["SportyTV"]);
    expect(all.get("Ireland")).toEqual(["RTÉ", "Prime Video", "Disney+"]);
  });

  it("lets a cell across columns keep the later columns in place", () => {
    const rows = tableRows(`{|\n!A!!B!!C\n|-\n| colspan="2" |x\n|y\n|}`);
    expect(rows[1]!.cells).toEqual(["x", "x", "y"]);
  });

  it("reads the home country's broadcasters from the row of the season, by name or by a column of counts", () => {
    // Shaped like the Premier League's domestic table: Sky's column holds counts, the others names.
    const pl = `\n{| class="wikitable"\n!Seasons\n![[Sky Sports|Sky]]\n! colspan="2" |Others\n!Total\n|-\n|2019–2022\n|128\n| rowspan="2" |[[Amazon Prime Video]]\n|20\n|200\n|-\n|2022–2025\n|128\n|20\n|200\n|-\n|2025–2029\n|At least 215\n|[[TNT Sports]]\n| –\n|At least 267\n|}`;
    expect(domestic(pl, 2026)).toEqual(["Sky", "TNT Sports"]);
    expect(domestic(pl, 2023)).toEqual(["Sky", "Amazon Prime Video"]);
    expect(domestic(pl, 2031)).toEqual([]);
    const it2 = `\n{| class="wikitable"\n! Stagione\n! Pay TV\n! Free-to-air\n|-\n|[[2025-26 Serie A|2025-2026]]\n|rowspan="2"|[[DAZN]] <small>(all)</small><br/>[[Sky Italia|Sky]]\n|rowspan="2"|[[Mediaset]]<br/>[[RAI|Rai]]\n|-\n|[[2026-27 Serie A|2026-2027]]\n|}`;
    expect(domestic(it2, 2026)).toEqual(["DAZN", "Sky", "Mediaset", "Rai"]);
    expect(seasonOf(new Date("2026-12-13T00:00:00Z"))).toBe(2026);
    expect(seasonOf(new Date("2027-05-01T00:00:00Z"))).toBe(2026);
  });

  it("reads an article laid out by contract (MLS), leaving the United States to ESPN", () => {
    const mls = `== Current broadcasting contracts ==\n=== Global ===\n{| class="wikitable"\n|-\n! Network\n! Current contract\n|-\n|[[Apple TV (streaming service)|Apple TV]]\n|2023–2029\n|}\n=== United States ===\n{| class="wikitable"\n|-\n! Network\n|-\n|[[Fox Sports (United States)|Fox]]\n|}\n=== Canada ===\n{| class="wikitable"\n|-\n! Network\n|-\n| [[The Sports Network|TSN]]\n| 2023–2026\n|-\n| [[Réseau des sports|RDS]]\n|}\n===Rest of the world===\n* '''[[South Korea]]'''\n** [[Sky Sports (South Korean TV channel)|ENA Sports]]{{efn|x}} (''Sunday'' matches only)\n== Ratings ==`;
    expect(contracts(mls)).toEqual([["Worldwide", ["Apple TV"]], ["Canada", ["TSN", "RDS"]], ["South Korea", ["ENA Sports"]]]);
  });

  it("can read one rights period only", () => {
    expect(coverage(section(PAGE, "2027-31"))).toEqual([["Ireland", ["Disney+"]]]);
    expect(section(PAGE, "Not there")).toBe("");
  });
});

describe("the coaches", () => {
  const b = (club: string, label: string, coach: string, start?: string, aliases = "") => ({ club: { value: club }, clubLabel: { value: label }, coachLabel: { value: coach }, start: start ? { value: `${start}T00:00:00Z` } : undefined, aliases: { value: aliases } });

  it("keeps the latest-started coach of each club, with its names", () => {
    const clubs = parseCoaches([b("Q1", "SSC Napoli", "Old Coach", "2024-07-01"), b("Q1", "SSC Napoli", "Massimiliano Allegri", "2026-07-03", "Napoli|S.S.C. Napoli"), b("Q2", "Q2", "Nobody"), b("Q3", "Arsenal F.C.", "Q99")]);
    expect(clubs).toEqual([{ names: ["SSC Napoli", "Napoli", "S.S.C. Napoli"], coach: "Massimiliano Allegri", since: "2026-07-03" }]);
  });

  it("converts a stadium point to latitude and longitude and rejects out-of-range values", () => {
    const club = b("Q1", "Club", "Coach");
    expect(parseCoaches([{ ...club, ground: { value: "Point(-1.4 52.3)" } }])[0]?.ground).toEqual([52.3, -1.4]);
    expect(parseCoaches([{ ...club, ground: { value: "Point(-1.4 92)" } }])[0]?.ground).toBeUndefined();
  });

  it("asks for the head coach (P286) with no end date, in the given leagues", () => {
    const q = coachesQuery(["Q9448"]);
    expect(q).toContain("wd:Q9448");
    expect(q).toContain("ps:P286");
    expect(q).toContain("FILTER NOT EXISTS { ?st pq:P582 ?end }");
  });

  it("matches ESPN's club names to Wikidata's", () => {
    const clubs: [string[], string][] = [[["SSC Napoli", "Napoli"], "Allegri"], [["AC Milan", "Milan"], "Amorim"], [["Inter Milan", "Internazionale"], "Chivu"], [["FC Bayern Munich"], "Kompany"], [["Brighton & Hove Albion F.C."], "Hürzeler"]];
    expect(L.coachFor("Napoli", clubs)).toBe("Allegri");
    expect(L.coachFor("AC Milan", clubs)).toBe("Amorim");
    expect(L.coachFor("Internazionale", clubs)).toBe("Chivu");
    expect(L.coachFor("Bayern Munich", clubs)).toBe("Kompany");
    expect(L.coachFor("Brighton & Hove Albion", clubs)).toBe("Hürzeler");

    expect(L.coachFor("Milano", clubs)).toBeNull();
    expect(L.coachFor("Arsenal", clubs)).toBeNull();
    expect(L.clubKey("S.S.C. Napoli")).toBe("napoli");
  });
});

describe("the Watch tab's countries", () => {
  it("gives a flag for a country and none for a region", () => {
    expect(L.flagFor("Germany")).toBe("🇩🇪");
    expect(L.flagFor("Turkey")).toBe("🇹🇷");
    expect(L.flagFor("Türkiye")).toBe("🇹🇷");
    expect(L.flagFor("Ivory Coast")).toBe("🇨🇮");
    expect(L.flagFor("Bosnia and Herzegovina")).toBe("🇧🇦");
    expect(L.flagFor("Sub-Saharan Africa")).toBe("");
    expect(L.flagFor("England")).toMatch(/^🏴/);
  });

  it("never gives a retired code's missing flag for a country that shares its name", () => {
    expect(L.flagFor("Serbia")).toBe("🇷🇸"); // not YU or CS
    expect(L.flagFor("France")).toBe("🇫🇷"); // not FX
    expect(L.flagFor("United Kingdom")).toBe("🇬🇧"); // not UK
    expect(L.flagFor("Burkina Faso")).toBe("🇧🇫"); // not HV
    expect(L.flagFor("Benin")).toBe("🇧🇯"); // not DY
    expect(L.flagFor("Timor-Leste")).toBe("🇹🇱"); // not TP
    expect(L.flagFor("Russia")).toBe("🇷🇺"); // not SU
  });

  it("links the credited article", () => {
    expect(L.wikiLink("List of Serie A broadcasters")).toBe("https://en.wikipedia.org/wiki/List_of_Serie_A_broadcasters");
  });

  it("embeds the lists so no name can end the script element", () => {
    const html = renderScores(true, { fetched: "2026-12-13T05:00:00Z", faults: [], leagues: { "ita.1": { page: "P", revision: 1, countries: [["Italy", ["</script><b>x"]]] } } }, { fetched: "", faults: [], clubs: [{ names: ["Napoli"], coach: "Allegri", since: null }] });
    const json = /<script type="application\/json" id="sc-extras">(.*?)<\/script>/.exec(html)![1]!;
    expect(json).not.toContain("</");
    expect(JSON.parse(json)).toEqual(scoreExtras({ fetched: "2026-12-13T05:00:00Z", faults: [], leagues: { "ita.1": { page: "P", revision: 1, countries: [["Italy", ["</script><b>x"]]] } } }, { fetched: "", faults: [], clubs: [{ names: ["Napoli"], coach: "Allegri", since: null }] }));
  });
  it("passes Portugal's channel by home club to the page", () => {
    const byHome = { country: "Portugal", clubs: [["SL Benfica", "BTV"]] as [string, string][], other: "Sport TV" };
    const out = scoreExtras({ fetched: "x", faults: [], leagues: { "por.1": { page: "Primeira Liga", revision: 1, countries: [["Portugal", ["BTV (SL Benfica home games)"]]], home: "Portugal", byHome } } }, null);
    expect(out.tv["por.1"]!.byHome).toEqual(byHome);
  });

});

describe("starred leagues", () => {
  const leagues = [{ s: "soccer", l: "eng.1" }, { s: "soccer", l: "esp.1" }, { s: "basketball", l: "nba" }, { s: "soccer", l: "ita.1" }];
  it("puts the starred leagues first, each group in the page's order", () => {
    const keys = L.pinFirst(leagues, new Set(["soccer/ita.1", "basketball/nba"])).map((l) => l.l);
    expect(keys).toEqual(["nba", "ita.1", "eng.1", "esp.1"]);
    expect(L.pinFirst(leagues, new Set()).map((l) => l.l)).toEqual(["eng.1", "esp.1", "nba", "ita.1"]);
  });
  it("reads only a saved list of names, and nothing from anything else", () => {
    expect([...L.readStars('["soccer/eng.1","basketball/nba"]')]).toEqual(["soccer/eng.1", "basketball/nba"]);
    expect(L.readStars(null).size).toBe(0);
    expect(L.readStars("not json").size).toBe(0);
    expect(L.readStars('{"a":1}').size).toBe(0);
    expect([...L.readStars('["soccer/eng.1", 3, null]')]).toEqual(["soccer/eng.1"]);
  });
});

describe("which team is drawn first", () => {
  it("puts the home side first in football and the away side first in the US sports (X @ Y)", () => {
    expect(L.sides("soccer")).toEqual(["home", "away"]);
    for (const sport of ["basketball", "football", "hockey", "baseball"]) expect(L.sides(sport)).toEqual(["away", "home"]);
  });
});

describe("a country whose channel goes by the home club", () => {
  // The Primeira Liga article's Media coverage section, as it read on 14 Dec 2026.
  const media = `
===Portugal===
*[[Televisão Independente|TVI]] (Moreirense home matches)
*[[Benfica TV|BTV]] (SL Benfica home matches)
*[[Sport TV]] (every match, excluding Moreirense and Benfica home matches)
`;
  it("reads each club's channel and the one for every other game", () => {
    expect(homeClub(media, "Portugal")).toEqual({ country: "Portugal", clubs: [["Moreirense", "TVI"], ["SL Benfica", "BTV"]], other: "Sport TV" });
  });
  it("finds nothing for a country the section does not list", () => {
    expect(homeClub(media, "Spain")).toBeNull();
  });
});
