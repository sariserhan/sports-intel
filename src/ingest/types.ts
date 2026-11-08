import type { Sql } from "postgres";

import type { SourceDefinition } from "../registry/sources.js";
import type { GuardedHttpClient } from "./http.js";

export type FixtureStatus =
  | "scheduled" | "live" | "finished" | "result_missing" | "postponed"
  | "cancelled" | "abandoned" | "awarded" | "suspended" | "unknown";

/** One observation of a match. Every field is what the source said, or null. */
export type FixtureObservation = {
  rightsSourceId: string;
  naturalKey: string;
  competitionCode: string;
  seasonLabel: string;
  stage: string | null;
  round: string | null;
  homeRaw: string;
  awayRaw: string;
  homeTeamRef: string | null;
  awayTeamRef: string | null;
  kickoffLocalDate: string | null;
  kickoffLocalTime: string | null;
  kickoffUtc: string | null;
  status: FixtureStatus;
  sourceStatus: string | null;
  htHome: number | null;
  htAway: number | null;
  ftHome: number | null;
  ftAway: number | null;
  etHome: number | null;
  etAway: number | null;
  penHome: number | null;
  penAway: number | null;
  qualityFlags: string[];
  raw: unknown;
};

export type CanonicalObservation = {
  rightsSourceId: string;
  contractVersion: string;
  entityType: "league" | "season" | "team" | "team_alias" | "membership";
  entityId: string;
  payload: Record<string, unknown>;
};

export type NewsObservation = {
  rightsSourceId: string;
  url: string;
  publisher: string | null;
  headline: string | null;
  language: string | null;
  /** The article's own stated publish time. Null when the source does not give one. */
  publishedAt: string | null;
  /** When the source first recorded the article. */
  seenAt: string;
  raw: unknown;
};

export type OddsObservation = {
  rightsSourceId: string;
  fixtureKey: string;
  providerEventId: string;
  bookmaker: string;
  market: string;
  selection: string;
  decimalOdds: number;
  line: number | null;
  quotedAt: string | null;
  homeRaw: string;
  awayRaw: string;
  commenceTime: string;
  competitionCode: string;
};

export type ClubIdentity = { externalId: string; leagueSlug: string; label: string; officialDomains: string[] };
export type PlayerIdentity = { externalId: string; displayName: string; clubExternalId: string; startedOn: string | null };

export type QuarantinedRow = { rowIndex: number; reason: string; raw: unknown };

export type ParseResult = {
  received: number;
  fixtures: FixtureObservation[];
  canonical: CanonicalObservation[];
  /** The canonical rows are the source's whole catalogue, so an identity missing from them has gone. */
  canonicalComplete?: boolean;
  news: NewsObservation[];
  clubs?: ClubIdentity[];
  players?: PlayerIdentity[];
  odds?: OddsObservation[];
  quarantined: QuarantinedRow[];
};

export type PlannedArtifact = {
  logicalPath: string;
  url: string;
  ref: string;
  publishedAt: Date | null;
  /** Upstream's own content id, when one lets us skip a download. */
  upstreamContentId: string | null;
  inlineBody?: Uint8Array;
  /** Builds the bytes on demand, for sources that filter a large upstream file. */
  load?: () => Promise<Uint8Array>;
};

export type AdapterContext = { sql: Sql; http: GuardedHttpClient | null };

/** A new source is one of these. Dedup, retries and provenance come with the pipeline. */
export interface SourceAdapter {
  readonly source: SourceDefinition;
  readonly job: string;
  readonly parserVersion: string;
  readonly pinnedRef: string | null;
  plan(context: AdapterContext): Promise<PlannedArtifact[]>;
  parse(body: Uint8Array, artifact: PlannedArtifact, observedAt?: Date): ParseResult;
}
