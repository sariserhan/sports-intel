import type { FixtureObservation, ParseResult, QuarantinedRow } from "../../ingest/types.js";

export const SOURCE_ID = "wikipedia-results";
export const PARSER_VERSION = "wikipedia-matrix-3";

export type WikiPage = { code: string; seasonLabel: string; title: string };
export type WikiRevision = { title: string; revid: number; timestamp: string; content: string };

function unlink(value: string) {
  return value.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1");
}

/** The article a name links to is the steadiest form: "[[Arsenal F.C.|Arsenal]]" gives "Arsenal F.C.". */
function linkTarget(value: string) {
  const link = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/.exec(value);
  return (link ? link[1]! : value).trim();
}

function strip(value: string) {
  return unlink(value.replace(/<ref[^>]*\/>/g, "").replace(/<ref[^>]*>.*?<\/ref>/gs, "").replace(/<!--.*?-->/gs, "")).replace(/'''?/g, "").trim();
}

/**
 * Reads a season's home-and-away matrix. A cell is one team's home match against
 * another, which is unique in a double round-robin. It says nothing about when
 * the match was played, so the date has to come from a schedule, and a row here
 * carries no date of its own.
 */
export function parseMatrix(revision: WikiRevision, page: WikiPage): ParseResult {
  const names = new Map<string, string>();
  for (const match of revision.content.matchAll(/\|\s*name_([^\s=|]+)\s*=\s*(\[\[[^\]]*\]\]|[^\n|]*)/g)) {
    names.set(match[1]!, linkTarget(match[2]!));
  }
  const stated = /\|\s*update\s*=\s*([^\n|]*)/.exec(revision.content)?.[1]?.trim() ?? null;

  // Keep the pipe inside a date template, including dates linked to a derby.
  // Only a complete day/month placeholder counts as an unplayed fixture.
  const scheduled = /^\{\{small\s*\|\s*(?:0?[1-9]|[12]\d|3[01])\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s*\}\}(?:\s*\}\})?$/i;
  const cells = [...revision.content.matchAll(/\|\s*match_([^\s=_|]+)_([^\s=_|]+)\s*=\s*((?:\[\[[^\]]*\]\]|\{\{[^{}\n]*\}\}|<ref[^>]*>.*?<\/ref>|<ref[^>]*\/>|[^\n|])*)/gs)];
  const fixtures: FixtureObservation[] = [];
  const quarantined: QuarantinedRow[] = [];
  let received = 0;

  cells.forEach((cell, rowIndex) => {
    // "a" marks an upcoming match in this template, and the block's closing braces
    // can follow the last cell. Neither is a result.
    const raw = strip(cell[3]!);
    if (scheduled.test(raw)) return;
    const value = raw.replace(/\}\}.*$/s, "").trim();
    if (!value || value === "a") return;
    received += 1;
    const home = names.get(cell[1]!);
    const away = names.get(cell[2]!);
    const score = /^(\d+)\s*[–—−-]\s*(\d+)$/.exec(value);
    if (!home || !away || !score) {
      quarantined.push({ rowIndex, reason: !home || !away ? "team code has no name" : "cell is not a score", raw: { home: cell[1], away: cell[2], value } });
      return;
    }
    fixtures.push({
      rightsSourceId: SOURCE_ID,
      naturalKey: ["wiki", page.code, page.seasonLabel, home, away].join("|"),
      competitionCode: page.code,
      seasonLabel: page.seasonLabel,
      stage: null,
      round: null,
      homeRaw: home,
      awayRaw: away,
      homeTeamRef: null,
      awayTeamRef: null,
      kickoffLocalDate: null,
      kickoffLocalTime: null,
      kickoffUtc: null,
      status: "finished",
      sourceStatus: null,
      htHome: null,
      htAway: null,
      ftHome: Number(score[1]),
      ftAway: Number(score[2]),
      etHome: null,
      etAway: null,
      penHome: null,
      penAway: null,
      qualityFlags: ["no_match_date", "no_halftime"],
      raw: { cell: value, revid: revision.revid, stated_update: stated },
    });
  });
  return { received, fixtures, canonical: [], news: [], quarantined };
}
