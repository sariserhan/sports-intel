import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { evaluate, type GoldRow } from "../../src/news/evaluate.js";
import { type Catalogue, extractEvents, prepareCatalogue } from "../../src/news/extract.js";
import { upcomingFor } from "../../src/news/run.js";
import { decodeEntities, emptyWindow, filterGkg, gdeltTime, parseFilteredWindow, encodeFiltered } from "../../src/sources/gdelt/parser.js";
import { windowsToFetch } from "../../src/sources/gdelt/adapter.js";
import { domainOf, parseClubs, parseSquads, squadQuery } from "../../src/sources/wikidata/adapter.js";

const catalogue: Catalogue = {
  teams: [
    { teamId: "ars", names: ["Arsenal"], officialDomains: ["arsenal.com"] },
    { teamId: "liv", names: ["Liverpool FC", "Liverpool"], officialDomains: ["liverpoolfc.com"] },
    { teamId: "che", names: ["Chelsea"], officialDomains: [] },
    { teamId: "sun", names: ["Sunderland"], officialDomains: [] },
  ],
  players: [
    { playerId: "p1", name: "Bukayo Saka", teamIds: ["ars"] },
    { playerId: "p2", name: "John Smith", teamIds: ["ars"] },
    { playerId: "p3", name: "John Smith", teamIds: ["che"] },
  ],
};
const prepared = prepareCatalogue(catalogue);
const article = (headline: string, publisher = "metro.co.uk", url = "https://metro.co.uk/sport/football/x/") => ({ headline, publisher, url });
const first = (headline: string, publisher?: string, url?: string) => extractEvents(article(headline, publisher, url), prepared)[0];

describe("which club a claim is about", () => {
  it("does not pin a player on another club named in the same headline", () => {
    const events = extractEvents(article("Arsenal's Bukayo Saka on his injury and title rivals Chelsea"), prepared);
    expect(events.map((e) => [e.teamId, e.playerId])).toEqual([["ars", "p1"]]);
  });

  it("keeps a player's claim when his listed club is not in the headline, since squads lag loans", () => {
    expect(first("Sunderland injury update on Bukayo Saka")).toMatchObject({ teamId: "sun", playerId: "p1" });
  });
});

describe("certainty", () => {
  it("never calls a third party's claim confirmed, even if it says so", () => {
    expect(first("Arsenal confirm Bukayo Saka injury, reports Metro")?.certainty).not.toBe("confirmed");
    expect(first("Confirmed: Bukayo Saka ruled out for Arsenal")?.certainty).toBe("reported");
  });

  it("calls an unhedged statement on the club's own site confirmed", () => {
    expect(first("Bukayo Saka ruled out with hamstring injury", "arsenal.com", "https://arsenal.com/news/x")).toMatchObject({ certainty: "confirmed", confidence: "high", teamId: "ars" });
  });

  it("does not let an official site confirm a hedge", () => {
    expect(first("Bukayo Saka could miss the weekend with injury", "arsenal.com", "https://arsenal.com/news/x")?.certainty).toBe("rumored");
  });

  it("marks rumours and denials as such", () => {
    expect(first("Arsenal keeping tabs on Chelsea star")?.certainty).toBe("rumored");
    expect(first("Arsenal boss denies Bukayo Saka injury concern")?.certainty).toBe("disputed");
  });

  it("keeps a wish to sign as a rumour", () => {
    expect(first("Chelsea want to sign Bukayo Saka from Arsenal")?.certainty).toBe("rumored");
    expect(first("Arsenal forced to wait until summer to sign Chelsea defender")?.certainty).toBe("rumored");
  });

  it("reports a completed move without confirming it", () => {
    expect(first("Bukayo Saka signs new contract at Arsenal")?.certainty).toBe("reported");
  });
});

describe("attribution of teams", () => {
  it("does not give the opponent the injury", () => {
    const events = extractEvents(article("Chelsea injury blow ahead of Sunderland Premier League clash"), prepared);
    expect(events.map((event) => event.teamId)).toEqual(["che"]);
  });

  it("lets an official site speak only for its own club", () => {
    const events = extractEvents(article("Manager's pre-Arsenal press conference", "liverpoolfc.com", "https://liverpoolfc.com/news/x"), prepared);
    expect(events.map((event) => event.teamId)).toEqual(["liv"]);
  });

  it("does not treat two players of one name as a match", () => {
    expect(first("Arsenal's John Smith ruled out with injury")?.playerId).toBeDefined();
    expect(extractEvents(article("John Smith ruled out with hamstring injury"), prepared)).toEqual([]);
  });
});

describe("the football gate", () => {
  it("drops a place name with no football around it", () => {
    expect(extractEvents(article("Liverpool police officer suspended after inquiry", "liverpoolecho.co.uk", "https://liverpoolecho.co.uk/news/local/x"), prepared)).toEqual([]);
  });

  it("keeps the same words on a football path", () => {
    expect(extractEvents(article("Liverpool defender suspended after red card"), prepared)).not.toEqual([]);
  });

  it("drops a headline with no recognised rule", () => {
    expect(extractEvents(article("Arsenal win the league in style"), prepared)).toEqual([]);
  });

  it("handles an empty headline", () => {
    expect(extractEvents({ url: "u", publisher: null, headline: null }, prepared)).toEqual([]);
  });
});

describe("evidence and determinism", () => {
  it("always says which rule fired and on what text", () => {
    expect(first("Bukayo Saka ruled out for Arsenal")?.evidence).toMatchObject({ rule: "injury.named", matched: "ruled out", official_publisher: false, player_text: "Bukayo Saka" });
  });

  it("gives identical output for identical input", () => {
    const headline = "Arsenal keeping tabs on Chelsea star";
    expect(extractEvents(article(headline), prepared)).toEqual(extractEvents(article(headline), prepared));
  });

  it("has no numeric impact anywhere in an event", () => {
    const event = first("Bukayo Saka ruled out for Arsenal")!;
    expect(Object.keys(event).filter((key) => /impact|score|weight|probab/i.test(key))).toEqual([]);
  });
});

describe("blind evaluation", () => {
  // The first set was blind for rules-2. Rules-3 was tuned on its failures, so it
  // is a regression check now, and only the second set measures rules-3.
  const golden = JSON.parse(readFileSync("tests/fixtures/news-golden.json", "utf8")) as { rows: GoldRow[] };
  const frozen = prepareCatalogue(JSON.parse(readFileSync("tests/fixtures/news-catalogue.json", "utf8")) as Catalogue);
  const result = evaluate(golden.rows, frozen);

  it("never confirms a rumour", () => {
    expect(result.rumoursConfirmed).toBe(0);
  });

  it("holds the measured baseline, so a change cannot quietly make it worse", () => {
    expect(result.truePositives).toBeGreaterThanOrEqual(14);
    expect(result.falsePositives).toBeLessThanOrEqual(1);
    expect(result.categoryCorrect).toBeGreaterThanOrEqual(14);
    expect(result.certaintyCorrect).toBeGreaterThanOrEqual(12);
  });
});

describe("second blind evaluation", () => {
  const golden = JSON.parse(readFileSync("tests/fixtures/news-golden-v2.json", "utf8")) as { rows: GoldRow[] };
  const frozen = prepareCatalogue(JSON.parse(readFileSync("tests/fixtures/news-catalogue.json", "utf8")) as Catalogue);
  const result = evaluate(golden.rows, frozen);

  it("never confirms a rumour", () => {
    expect(result.rumoursConfirmed).toBe(0);
  });

  it("holds the rules-3 blind baseline", () => {
    expect(result.truePositives).toBeGreaterThanOrEqual(21);
    expect(result.falsePositives).toBeLessThanOrEqual(4);
    expect(result.certaintyCorrect).toBeGreaterThanOrEqual(18);
  });
});

describe("fixture links", () => {
  const fixtures = [{ source: "s", key: "past", date: "2026-11-01" }, { source: "s", key: "soon", date: "2026-11-08" }, { source: "s", key: "far", date: "2027-01-01" }];

  it("links only matches in the next two weeks", () => {
    expect(upcomingFor(fixtures, new Date("2026-11-06T12:00:00Z")).map((fixture) => fixture.key)).toEqual(["soon"]);
  });
});

describe("GDELT parsing", () => {
  const dictionary = { pattern: /arsenal/i, officialDomains: new Set(["arsenal.com"]), hash: "h" };
  const row = (domain: string, url: string, title: string, collection = "1") => {
    const columns = Array.from({ length: 27 }, () => "");
    columns[2] = collection;
    columns[3] = domain;
    columns[4] = url;
    columns[26] = `<PAGE_LINKS>x</PAGE_LINKS><PAGE_TITLE>${title}</PAGE_TITLE><PAGE_PRECISEPUBTIMESTAMP>20261105093000</PAGE_PRECISEPUBTIMESTAMP>`;
    return columns.join("\t");
  };
  const meta = { url: "u", sha256: "s", bytes: 1, window: "2026-11-05T09:30:00.000Z" };

  it("decodes the entities GDELT leaves in titles", () => {
    expect(decodeEntities("M&#xF6;nchengladbach &amp; K&#246;ln")).toBe("Mönchengladbach & Köln");
  });

  it("keeps matching titles and official domains, sorted, and drops the rest", () => {
    const text = [row("b.com", "https://b.com/2", "Arsenal news"), row("a.com", "https://a.com/1", "Arsenal again"), row("c.com", "https://c.com", "Weather"), row("arsenal.com", "https://arsenal.com/x", "Club notes"), row("d.com", "https://d.com", "Arsenal print", "2")].join("\n");
    const filtered = filterGkg(text, dictionary, meta);
    expect(filtered.rows.map((kept) => kept.url)).toEqual(["https://a.com/1", "https://arsenal.com/x", "https://b.com/2"]);
    expect(filtered.upstream.rows).toBe(5);
  });

  it("uses the page's own publish time when given, and the window as first seen", () => {
    const parsed = parseFilteredWindow(encodeFiltered(filterGkg(row("a.com", "https://a.com", "Arsenal"), dictionary, meta)));
    expect(parsed.news[0]).toMatchObject({ publishedAt: "2026-11-05T09:30:00.000Z", seenAt: meta.window, rightsSourceId: "gdelt" });
  });

  it("does not invent a time", () => {
    expect(gdeltTime(null)).toBeNull();
    expect(gdeltTime("notatime")).toBeNull();
  });

  it("represents a missing window as empty, not as an error", () => {
    expect(parseFilteredWindow(encodeFiltered(emptyWindow("u", meta.window, "h"))).news).toEqual([]);
  });

  it("gives identical bytes for identical input", () => {
    const text = row("a.com", "https://a.com", "Arsenal");
    expect(encodeFiltered(filterGkg(text, dictionary, meta))).toEqual(encodeFiltered(filterGkg(text, dictionary, meta)));
  });
});

describe("GDELT catch-up", () => {
  const now = new Date("2026-11-06T12:00:00Z");

  it("resumes straight after the last window", () => {
    const windows = windowsToFetch(new Date("2026-11-06T10:00:00Z"), now, 100);
    expect(windows[0]?.toISOString()).toBe("2026-11-06T10:15:00.000Z");
    expect(windows.at(-1)?.toISOString()).toBe("2026-11-06T11:30:00.000Z");
  });

  it("caps a long gap and leaves the rest for the next run", () => {
    const windows = windowsToFetch(new Date("2026-10-01T00:00:00Z"), now, 10);
    expect(windows).toHaveLength(10);
    expect(windows[0]?.toISOString()).toBe("2026-10-01T00:15:00.000Z");
  });

  it("takes a day on the first run", () => {
    expect(windowsToFetch(null, now, 500)).toHaveLength(96);
  });

  it("does nothing when already current", () => {
    expect(windowsToFetch(new Date("2026-11-06T11:30:00Z"), now, 100)).toEqual([]);
  });
});

describe("Wikidata parsing", () => {
  const bindings = (rows: unknown[]) => new TextEncoder().encode(JSON.stringify({ results: { bindings: rows } }));
  const uri = (id: string) => ({ value: `http://www.wikidata.org/entity/${id}` });

  it("merges a club's several websites and normalizes domains", () => {
    const parsed = parseClubs(bindings([
      { club: uri("Q9617"), clubLabel: { value: "Arsenal F.C." }, site: { value: "https://www.arsenal.com/" } },
      { club: uri("Q9617"), clubLabel: { value: "Arsenal F.C." }, site: { value: "https://arsenal.com/en" } },
    ]), "premier-league");
    expect(parsed.clubs).toEqual([{ externalId: "Q9617", leagueSlug: "premier-league", label: "Arsenal F.C.", officialDomains: ["arsenal.com"] }]);
  });

  it("drops an item with no English label instead of inventing a name", () => {
    expect(parseClubs(bindings([{ club: uri("Q1"), clubLabel: { value: "Q1" } }]), "x").clubs).toEqual([]);
    expect(parseSquads(bindings([{ player: uri("Q2"), playerLabel: { value: "Q2" }, club: uri("Q1") }])).players).toEqual([]);
  });

  it("reads a player link with its start date", () => {
    const parsed = parseSquads(bindings([{ player: uri("Q2"), playerLabel: { value: "Name" }, club: uri("Q1"), start: { value: "2021-07-01T00:00:00Z" } }]));
    expect(parsed.players).toEqual([{ externalId: "Q2", displayName: "Name", clubExternalId: "Q1", startedOn: "2021-07-01" }]);
  });

  it("rejects a malformed website", () => {
    expect(domainOf("not a url")).toBeNull();
  });

  it("never asks for a date of birth back", () => {
    expect(squadQuery(["Q1"])).not.toMatch(/SELECT[^\n]*\?dob/);
  });
});
