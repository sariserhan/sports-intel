import type { FixtureObservation, FixtureStatus, ParseResult, QuarantinedRow } from "../../ingest/types.js";

export const SOURCE_ID = "openfootball-country";
export const PARSER_VERSION = "football-txt-1";

const MONTHS: Readonly<Record<string, number>> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const DATE_LINE = /^\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})(?: (\d{4}))?\s*$/;
const MATCH_LINE = /^\s+(?:(\d{1,2}):(\d{2})\s+)?(\S.*?)\s+v\s+(\S.*)$/;
const TRAILING_SCORE = /\s+(\d+)-(\d+)(?:\s+\((\d+)-(\d+)\))?\s*$/;
const ROUND_LINE = /^[▪»]\s*(.+?)\s*$/;

export type TxtFile = { code: string; seasonLabel: string };

function iso(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Reads the Football.TXT schedules that football.json is generated from. Anything
 * unrecognised is quarantined, never guessed at: the format has no schema, so an
 * unexpected line is the first sign of a change.
 */
export function parseFootballTxt(text: string, file: TxtFile, publishedDate: string): ParseResult {
  const fixtures = new Map<string, FixtureObservation>();
  const quarantined: QuarantinedRow[] = [];
  let received = 0;
  let round: string | null = null;
  let date: string | null = null;
  let time: string | null = null;
  let year = Number(file.seasonLabel.slice(0, 4));
  let lastMonth = 0;

  text.split("\n").forEach((line, rowIndex) => {
    if (!line.trim() || line.startsWith("#") || line.startsWith("=")) return;

    const roundMatch = ROUND_LINE.exec(line);
    if (roundMatch) {
      round = roundMatch[1]!;
      return;
    }

    const dateMatch = DATE_LINE.exec(line);
    if (dateMatch) {
      const month = MONTHS[dateMatch[1]!]!;
      if (dateMatch[3]) year = Number(dateMatch[3]);
      else if (month < lastMonth) year += 1;
      lastMonth = month;
      date = iso(year, month, Number(dateMatch[2]));
      time = null;
      return;
    }

    received += 1;
    const match = MATCH_LINE.exec(line);
    if (!match || !date) {
      quarantined.push({ rowIndex, reason: match ? "match before any date" : "unrecognised line", raw: { line } });
      return;
    }
    if (match[1]) time = `${match[1].padStart(2, "0")}:${match[2]}`;

    const homeRaw = match[3]!.trim();
    const score = TRAILING_SCORE.exec(match[4]!);
    const awayRaw = (score ? match[4]!.slice(0, score.index) : match[4]!).trim();
    if (/[\[\]]/.test(awayRaw) || /\d-\d/.test(awayRaw)) {
      quarantined.push({ rowIndex, reason: "unrecognised match suffix", raw: { line } });
      return;
    }

    const played = Boolean(score);
    const status: FixtureStatus = played ? "finished" : date < publishedDate ? "result_missing" : "scheduled";
    const flags = [...(time ? [] : ["no_kickoff_time"]), ...(played && !score?.[3] ? ["no_halftime"] : [])];
    const observation: FixtureObservation = {
      rightsSourceId: SOURCE_ID,
      naturalKey: ["txt", file.code, file.seasonLabel, round ?? "", homeRaw, awayRaw].join("|"),
      competitionCode: file.code,
      seasonLabel: file.seasonLabel,
      stage: null,
      round,
      homeRaw,
      awayRaw,
      homeTeamRef: null,
      awayTeamRef: null,
      kickoffLocalDate: date,
      kickoffLocalTime: time,
      kickoffUtc: null,
      status,
      sourceStatus: null,
      htHome: score?.[3] ? Number(score[3]) : null,
      htAway: score?.[4] ? Number(score[4]) : null,
      ftHome: score ? Number(score[1]) : null,
      ftAway: score ? Number(score[2]) : null,
      etHome: null,
      etAway: null,
      penHome: null,
      penAway: null,
      qualityFlags: flags,
      raw: { line: line.trim() },
    };
    if (fixtures.has(observation.naturalKey)) {
      quarantined.push({ rowIndex, reason: "repeated fixture key", raw: { line } });
      return;
    }
    fixtures.set(observation.naturalKey, observation);
  });

  return { received, fixtures: [...fixtures.values()], canonical: [], news: [], quarantined };
}
