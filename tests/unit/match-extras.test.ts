import { describe, expect, it } from "vitest";

import { coverage, plain, section, tableRows } from "../../src/dashboard/broadcasters.js";
import { coachesQuery, parseCoaches } from "../../src/dashboard/coaches.js";
import { SCORES_SCRIPT, renderScores, scoreExtras } from "../../src/dashboard/scores.js";

const L = new Function(`${SCORES_SCRIPT}; return SCORES_LOGIC;`)() as {
  clubKey(name: string): string; coachFor(name: string, clubs: [string[], string][]): string | null;
  flagFor(country: string): string; wikiLink(title: string): string;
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

  it("links the credited article", () => {
    expect(L.wikiLink("List of Serie A broadcasters")).toBe("https://en.wikipedia.org/wiki/List_of_Serie_A_broadcasters");
  });

  it("embeds the lists so no name can end the script element", () => {
    const html = renderScores(true, { fetched: "2026-12-13T05:00:00Z", faults: [], leagues: { "ita.1": { page: "P", revision: 1, countries: [["Italy", ["</script><b>x"]]] } } }, { fetched: "", faults: [], clubs: [{ names: ["Napoli"], coach: "Allegri", since: null }] });
    const json = /<script type="application\/json" id="sc-extras">(.*?)<\/script>/.exec(html)![1]!;
    expect(json).not.toContain("</");
    expect(JSON.parse(json)).toEqual(scoreExtras({ fetched: "2026-12-13T05:00:00Z", faults: [], leagues: { "ita.1": { page: "P", revision: 1, countries: [["Italy", ["</script><b>x"]]] } } }, { fetched: "", faults: [], clubs: [{ names: ["Napoli"], coach: "Allegri", since: null }] }));
  });
});
