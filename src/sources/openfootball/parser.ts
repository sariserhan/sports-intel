import { z } from "zod";

import { canonicalJson } from "../../canonical.js";
import type { FixtureObservation, FixtureStatus, ParseResult, QuarantinedRow } from "../../ingest/types.js";

export const SOURCE_ID = "openfootball-football-json";
export const PARSER_VERSION = "openfootball-1";

const pair = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]);
const scoreObject = z.object({ ft: pair.optional(), ht: pair.optional(), et: pair.optional(), p: pair.optional() }).strict();

const rowSchema = z.object({
  round: z.string().optional(),
  stage: z.string().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
  team1: z.string().min(1),
  team2: z.string().min(1),
  // A bare [home, away] is how the upstream writes a final score with no
  // half-time detail, which is why most of them are 0-0. Cross-checked in reconcile.
  score: z.union([scoreObject, pair]).optional(),
  status: z.string().optional(),
}).strict();

const fileSchema = z.object({ name: z.string(), matches: z.array(z.unknown()) });

const PATH = /^(\d{4}(?:-\d{2})?)\/([a-z0-9.]+)\.json$/;

export function parsePath(logicalPath: string) {
  const match = PATH.exec(logicalPath);
  return match ? { seasonLabel: match[1]!, code: match[2]! } : null;
}

/**
 * Wide on purpose: it catches wrong-year typos, not tight calendars. Covid pushed
 * the 2020 Brasileirão into February 2021, so a calendar season runs past new year.
 */
export function seasonWindow(seasonLabel: string) {
  const start = Number(seasonLabel.slice(0, 4));
  return seasonLabel.includes("-")
    ? { from: `${start}-06-01`, to: `${start + 1}-09-15` }
    : { from: `${start}-01-01`, to: `${start + 1}-03-31` };
}

function isRealDate(date: string) {
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function normalizeStatus(sourceStatus: string | undefined, hasResult: boolean, date: string, publishedDate: string): FixtureStatus {
  switch (sourceStatus) {
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "postponed":
      return "postponed";
    case "abandoned":
      return "abandoned";
    case "awarded":
      return "awarded";
    case undefined:
      if (hasResult) return "finished";
      // Decided from the commit date and not the clock, so a replay agrees.
      return date < publishedDate ? "result_missing" : "scheduled";
    default:
      return "unknown";
  }
}

export function parseOpenfootball(body: Uint8Array, logicalPath: string, publishedAt: Date): ParseResult {
  const path = parsePath(logicalPath);
  if (!path) throw new Error(`Unrecognised openfootball path: ${logicalPath}`);
  const file = fileSchema.parse(JSON.parse(new TextDecoder().decode(body)));

  const window = seasonWindow(path.seasonLabel);
  const publishedDate = publishedAt.toISOString().slice(0, 10);
  const quarantined: QuarantinedRow[] = [];
  const byKey = new Map<string, FixtureObservation>();

  file.matches.forEach((rawRow, rowIndex) => {
    const parsed = rowSchema.safeParse(rawRow);
    if (!parsed.success) {
      quarantined.push({ rowIndex, reason: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "), raw: rawRow });
      return;
    }
    const row = parsed.data;
    if (!isRealDate(row.date)) {
      quarantined.push({ rowIndex, reason: `not a real date: ${row.date}`, raw: rawRow });
      return;
    }
    if (row.team1 === row.team2) {
      quarantined.push({ rowIndex, reason: "a team cannot play itself", raw: rawRow });
      return;
    }

    const score = Array.isArray(row.score) ? { ft: row.score } : (row.score ?? {});
    const flags: string[] = [];
    if (Array.isArray(row.score)) flags.push("score_list_form");
    if (!row.time) flags.push("no_kickoff_time");
    if (score.ft && !score.ht) flags.push("no_halftime");
    if (row.date < window.from || row.date > window.to) flags.push("date_outside_season");
    if (row.status === "canceled") flags.push("status_spelling_normalized");

    const status = normalizeStatus(row.status, Boolean(score.ft), row.date, publishedDate);
    const observation: FixtureObservation = {
      rightsSourceId: SOURCE_ID,
      naturalKey: [path.code, path.seasonLabel, row.stage ?? "", row.round ?? "", row.team1, row.team2].join("|"),
      competitionCode: path.code,
      seasonLabel: path.seasonLabel,
      stage: row.stage ?? null,
      round: row.round ?? null,
      homeRaw: row.team1,
      awayRaw: row.team2,
      homeTeamRef: null,
      awayTeamRef: null,
      kickoffLocalDate: row.date,
      kickoffLocalTime: row.time ? row.time.padStart(5, "0") : null,
      kickoffUtc: null,
      status,
      sourceStatus: row.status ?? null,
      htHome: score.ht?.[0] ?? null,
      htAway: score.ht?.[1] ?? null,
      ftHome: score.ft?.[0] ?? null,
      ftAway: score.ft?.[1] ?? null,
      etHome: score.et?.[0] ?? null,
      etAway: score.et?.[1] ?? null,
      penHome: score.p?.[0] ?? null,
      penAway: score.p?.[1] ?? null,
      qualityFlags: flags,
      raw: rawRow,
    };

    const existing = byKey.get(observation.naturalKey);
    if (!existing) {
      byKey.set(observation.naturalKey, observation);
    } else if (canonicalJson(existing.raw) === canonicalJson(rawRow)) {
      if (!existing.qualityFlags.includes("exact_duplicate_row")) existing.qualityFlags.push("exact_duplicate_row");
    } else {
      if (!existing.qualityFlags.includes("conflicting_duplicate")) existing.qualityFlags.push("conflicting_duplicate");
      quarantined.push({ rowIndex, reason: "same fixture key with different content", raw: rawRow });
    }
  });

  return { received: file.matches.length, fixtures: [...byKey.values()], canonical: [], news: [], quarantined };
}
