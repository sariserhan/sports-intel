import { gunzipSync, gzipSync } from "node:zlib";

import type { Sql, TransactionSql } from "postgres";

import { contentHash, sha256 } from "../canonical.js";
import { assertCollectable } from "../registry/sources.js";
import { AccessDeniedError, BudgetExceededError, GuardedHttpClient, type HttpDeps } from "./http.js";
import type { CanonicalObservation, ClubIdentity, FixtureObservation, NewsObservation, OddsObservation, PlannedArtifact, PlayerIdentity, SourceAdapter } from "./types.js";

/** Below this, the shape probably changed and the file must not be trusted. */
const MIN_UNDERSTOOD_FRACTION = 0.95;
const INSERT_BATCH = 500;
/** Sources whose large JSON files are stored gzipped (migration 0023): Postgres's own squeeze gets
 * LeagueCred's 2.9 MB contract file to 0.93 MB, gzip to 0.54 MB. The audited odds files stay as fetched. */
export const GZIPPED_SOURCES: ReadonlySet<string> = new Set(["leaguecred-contract", "openligadb"]);

/** A stored file as it was fetched, whichever way body holds it. */
export function artifactBody(row: { body: Uint8Array; body_encoding?: string | null }): Uint8Array {
  return row.body_encoding === "gzip" ? new Uint8Array(gunzipSync(row.body)) : row.body;
}

/** Files unused for 14 days are emptied (migration 0024), except the Odds API's, which the paper audit replays. */
export const KEPT_SOURCES: ReadonlySet<string> = new Set(["the-odds-api-free", "the-odds-api-scores"]);

export class ShapeChangedError extends Error {}

export type RunCounts = {
  planned: number;
  downloaded: number;
  reusedContent: number;
  alreadyObserved: number;
  outOfOrder: number;
  fixtureRowsSeen: number;
  fixtureSnapshotsAdded: number;
  canonicalSnapshotsAdded: number;
  newsAdded: number;
  identitiesAdded: number;
  oddsAdded: number;
  quarantined: number;
  faults: string[];
};

export type RunResult = { runId: string; status: "succeeded" | "partial" | "failed"; counts: RunCounts; error?: string };

export function ledgerDeps(sql: Sql, sourceId: string, runId: string, overrides: Partial<HttpDeps> = {}): HttpDeps {
  return {
    fetch: globalThis.fetch,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    requestsToday: async () => {
      const [row] = await sql<{ count: string }[]>`
        select count(*) from request_ledger
        where source_id = ${sourceId} and requested_at > now() - interval '24 hours'`;
      return Number(row?.count ?? 0);
    },
    record: async (entry) => {
      await sql`insert into request_ledger (run_id, source_id, url, host, attempt, http_status, outcome, bytes)
        values (${runId}, ${entry.sourceId}, ${entry.url}, ${entry.host}, ${entry.attempt}, ${entry.httpStatus}, ${entry.outcome}, ${entry.bytes})`;
    },
    ...overrides,
  };
}

export async function runIngest(sql: Sql, adapter: SourceAdapter, httpOverrides: Partial<HttpDeps> = {}): Promise<RunResult> {
  assertCollectable(adapter.source);
  const [run] = await sql<{ id: string }[]>`
    insert into ingest_runs (source_id, job, pinned_ref, parser_version)
    values (${adapter.source.sourceId}, ${adapter.job}, ${adapter.pinnedRef}, ${adapter.parserVersion}) returning id`;
  if (!run) throw new Error("Could not start an ingest run.");

  const counts: RunCounts = {
    planned: 0, downloaded: 0, reusedContent: 0, alreadyObserved: 0, outOfOrder: 0,
    fixtureRowsSeen: 0, fixtureSnapshotsAdded: 0, canonicalSnapshotsAdded: 0, newsAdded: 0, identitiesAdded: 0, oddsAdded: 0, quarantined: 0, faults: [],
  };
  const http = adapter.source.allowedHosts.length
    ? new GuardedHttpClient(adapter.source, ledgerDeps(sql, adapter.source.sourceId, run.id, httpOverrides))
    : null;

  let fatal: string | null = null;
  try {
    const planned = await adapter.plan({ sql, http });
    counts.planned = planned.length;
    for (const artifact of planned) {
      try {
        await processArtifact(sql, adapter, http, artifact, run.id, counts);
      } catch (error) {
        // One bad file costs only itself. Denied access or an exhausted budget
        // ends the run, because carrying on would mean pressing past a limit.
        if (error instanceof AccessDeniedError || error instanceof BudgetExceededError) throw error;
        counts.faults.push(`${artifact.logicalPath}: ${message(error)}`);
      }
    }
  } catch (error) {
    fatal = message(error);
  }

  const status = fatal ? "failed" : counts.faults.length ? "partial" : "succeeded";
  await sql`insert into ingest_run_outcomes (run_id, status, counts, error)
    values (${run.id}, ${status}, ${sql.json(counts as never)}, ${fatal ?? (counts.faults.join(" | ") || null)})`;
  return { runId: run.id, status, counts, ...(fatal ? { error: fatal } : {}) };
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function processArtifact(
  sql: Sql,
  adapter: SourceAdapter,
  http: GuardedHttpClient | null,
  planned: PlannedArtifact,
  runId: string,
  counts: RunCounts,
) {
  const sourceId = adapter.source.sourceId;
  const artifact = await obtainArtifact(sql, sourceId, http, planned, runId, counts);

  await sql.begin(async (tx) => {
    const [seen] = await tx`select 1 from artifact_observations where artifact_id = ${artifact.id} and ref = ${planned.ref}`;
    if (seen) {
      counts.alreadyObserved += 1;
      return;
    }

    // Snapshots dedupe against their predecessor, so histories must be written
    // forwards. Refusing an older ref keeps the same inputs producing the same rows.
    if (planned.publishedAt) {
      const [latest] = await tx<{ latest: Date | null }[]>`
        select max(o.source_published_at) as latest from artifact_observations o
        join source_artifacts a on a.id = o.artifact_id
        where a.source_id = ${sourceId} and a.logical_path = ${planned.logicalPath}`;
      if (latest?.latest && latest.latest > planned.publishedAt) {
        counts.outOfOrder += 1;
        counts.faults.push(`${planned.logicalPath}: ${planned.ref} is older than data already ingested`);
        return;
      }
    }

    const [observation] = await tx<{ id: string; observed_at: Date }[]>`
      insert into artifact_observations (artifact_id, run_id, ref, url, source_published_at)
      values (${artifact.id}, ${runId}, ${planned.ref}, ${planned.url}, ${planned.publishedAt}) returning id, observed_at`;
    if (!observation) throw new Error("Could not record the observation.");

    const parsed = adapter.parse(artifact.body, planned, observation.observed_at);
    const understood = parsed.fixtures.length + parsed.canonical.length + parsed.news.length + (parsed.clubs?.length ?? 0) + (parsed.players?.length ?? 0) + (parsed.odds?.length ?? 0);
    if (parsed.received > 0 && understood / parsed.received < MIN_UNDERSTOOD_FRACTION && parsed.quarantined.length > parsed.received * (1 - MIN_UNDERSTOOD_FRACTION)) {
      throw new ShapeChangedError(`${parsed.quarantined.length} of ${parsed.received} rows could not be read; the shape may have changed.`);
    }

    const knownAt = planned.publishedAt ?? observation.observed_at;
    const context = { tx, sourceId, artifactId: artifact.id, observationId: observation.id, knownAt, parserVersion: adapter.parserVersion, publishedAt: planned.publishedAt };
    counts.fixtureRowsSeen += parsed.fixtures.length;
    counts.fixtureSnapshotsAdded += await insertFixtures(context, parsed.fixtures);
    counts.canonicalSnapshotsAdded += await insertCanonical(context, parsed.canonical, parsed.canonicalComplete ?? false);
    counts.newsAdded += await insertNews(context, parsed.news);
    counts.identitiesAdded += await insertIdentities(context, parsed.clubs ?? [], parsed.players ?? []);
    counts.oddsAdded += await insertOdds(context, parsed.odds ?? []);

    for (const row of parsed.quarantined) {
      await tx`insert into ingest_quarantine (artifact_id, parser_version, row_index, reason, raw)
        values (${artifact.id}, ${adapter.parserVersion}, ${row.rowIndex}, ${row.reason}, ${tx.json(row.raw as never)})
        on conflict do nothing`;
      counts.quarantined += 1;
    }
  });
}

async function obtainArtifact(sql: Sql, sourceId: string, http: GuardedHttpClient | null, planned: PlannedArtifact, runId: string, counts: RunCounts) {
  if (planned.upstreamContentId) {
    const [known] = await sql<{ id: string; body: Uint8Array | null; body_encoding: string | null }[]>`
      select id, body, body_encoding from source_artifacts
      where source_id = ${sourceId} and logical_path = ${planned.logicalPath} and upstream_content_id = ${planned.upstreamContentId} limit 1`;
    // An emptied file (migration 0024) is fetched again below and filled back in.
    if (known?.body) {
      counts.reusedContent += 1;
      return { id: known.id, body: artifactBody({ body: known.body, body_encoding: known.body_encoding }) };
    }
  }

  let body = planned.inlineBody;
  let contentType: string | null = null;
  if (!body && planned.load) {
    body = await planned.load();
    counts.downloaded += 1;
  }
  if (!body) {
    if (!http) throw new Error(`${sourceId} has nowhere to fetch ${planned.url} from.`);
    const response = await http.get(planned.url);
    body = response.body;
    contentType = response.contentType;
    counts.downloaded += 1;
  }

  const hash = sha256(body);
  const gzipped = GZIPPED_SOURCES.has(sourceId);
  await sql`insert into source_artifacts ${sql({
    source_id: sourceId,
    logical_path: planned.logicalPath,
    sha256: hash,
    upstream_content_id: planned.upstreamContentId,
    byte_size: body.byteLength,
    content_type: contentType,
    body: gzipped ? gzipSync(body, { level: 9 }) : Buffer.from(body),
    body_encoding: gzipped ? "gzip" : null,
    first_run_id: runId,
  } as never)} on conflict (source_id, logical_path, sha256) do nothing`;
  const [artifact] = await sql<{ id: string; body: Uint8Array | null; body_encoding: string | null }[]>`
    select id, body, body_encoding from source_artifacts where source_id = ${sourceId} and logical_path = ${planned.logicalPath} and sha256 = ${hash}`;
  if (!artifact) throw new Error("Could not store the artifact.");
  if (!artifact.body) {
    // The same file was stored before and emptied; it is in use again, so its bytes go back (checked against sha256).
    await sql`update source_artifacts set body = ${Buffer.from(body)}, body_encoding = null, body_emptied_at = null where id = ${artifact.id}`;
    return { id: artifact.id, body };
  }
  return { id: artifact.id, body: artifactBody({ body: artifact.body, body_encoding: artifact.body_encoding }) };
}

type InsertContext = {
  tx: TransactionSql;
  sourceId: string;
  artifactId: string;
  observationId: string;
  knownAt: Date;
  parserVersion: string;
  publishedAt: Date | null;
};

export function fixtureHash(row: FixtureObservation) {
  return contentHash({ ...row, raw: undefined });
}

async function insertFixtures(context: InsertContext, rows: FixtureObservation[]) {
  const { tx, sourceId, knownAt } = context;
  if (rows.length === 0) return 0;

  const latest = await tx<{ natural_key: string; content_hash: string }[]>`
    select distinct on (natural_key) natural_key, content_hash from fixture_snapshots
    where source_id = ${sourceId} and natural_key = any(${tx.array(rows.map((row) => row.naturalKey), 25)}) and known_at <= ${knownAt}
    order by natural_key, known_at desc`;
  const previous = new Map(latest.map((row) => [row.natural_key, row.content_hash]));

  const fresh = rows
    .map((row) => ({ row, hash: fixtureHash(row) }))
    .filter(({ row, hash }) => previous.get(row.naturalKey) !== hash)
    .map(({ row, hash }) => ({
      source_id: sourceId,
      rights_source_id: row.rightsSourceId,
      artifact_id: context.artifactId,
      observation_id: context.observationId,
      parser_version: context.parserVersion,
      natural_key: row.naturalKey,
      content_hash: hash,
      competition_code: row.competitionCode,
      season_label: row.seasonLabel,
      stage: row.stage,
      round: row.round,
      home_raw: row.homeRaw,
      away_raw: row.awayRaw,
      home_team_ref: row.homeTeamRef,
      away_team_ref: row.awayTeamRef,
      kickoff_local_date: row.kickoffLocalDate,
      kickoff_local_time: row.kickoffLocalTime,
      kickoff_utc: row.kickoffUtc,
      status: row.status,
      source_status: row.sourceStatus,
      ht_home: row.htHome,
      ht_away: row.htAway,
      ft_home: row.ftHome,
      ft_away: row.ftAway,
      et_home: row.etHome,
      et_away: row.etAway,
      pen_home: row.penHome,
      pen_away: row.penAway,
      quality_flags: tx.array(row.qualityFlags, 25),
      raw: tx.json(row.raw as never),
      source_published_at: context.publishedAt,
      known_at: knownAt,
    }));

  for (let start = 0; start < fresh.length; start += INSERT_BATCH) {
    await tx`insert into fixture_snapshots ${tx(fresh.slice(start, start + INSERT_BATCH) as never)} on conflict do nothing`;
  }
  return fresh.length;
}

async function insertCanonical(context: InsertContext, rows: CanonicalObservation[], complete: boolean) {
  const { tx, sourceId, knownAt } = context;
  if (rows.length === 0) return 0;

  const latest = await tx<{ entity_type: CanonicalObservation["entityType"]; entity_id: string; content_hash: string; source_id: string; rights_source_id: string; payload: Record<string, unknown> }[]>`
    select distinct on (entity_type, entity_id) entity_type, entity_id, content_hash, source_id, rights_source_id, payload from canonical_snapshots
    where known_at <= ${knownAt} order by entity_type, entity_id, known_at desc`;
  const previous = new Map(latest.map((row) => [`${row.entity_type}:${row.entity_id}`, row.content_hash]));

  // A complete catalogue retires what it no longer lists, such as identities read from
  // another LeagueCred database, with a new snapshot; the old ones stay on record.
  const listed = new Set(rows.map((row) => `${row.entityType}:${row.entityId}`));
  const retired: CanonicalObservation[] = complete
    ? latest
      .filter((row) => row.source_id === sourceId && row.payload.retired !== true && !listed.has(`${row.entity_type}:${row.entity_id}`))
      .map((row) => ({ rightsSourceId: row.rights_source_id, contractVersion: rows[0]!.contractVersion, entityType: row.entity_type, entityId: row.entity_id, payload: { ...row.payload, retired: true } }))
    : [];

  const fresh = [...rows, ...retired]
    .map((row) => ({ row, hash: contentHash(row.payload) }))
    .filter(({ row, hash }) => previous.get(`${row.entityType}:${row.entityId}`) !== hash)
    .map(({ row, hash }) => ({
      source_id: sourceId,
      rights_source_id: row.rightsSourceId,
      artifact_id: context.artifactId,
      observation_id: context.observationId,
      contract_version: row.contractVersion,
      entity_type: row.entityType,
      entity_id: row.entityId,
      content_hash: hash,
      payload: tx.json(row.payload as never),
      known_at: knownAt,
    }));

  for (let start = 0; start < fresh.length; start += INSERT_BATCH) {
    await tx`insert into canonical_snapshots ${tx(fresh.slice(start, start + INSERT_BATCH) as never)} on conflict do nothing`;
  }
  return fresh.length;
}

async function insertNews(context: InsertContext, rows: NewsObservation[]) {
  const { tx, sourceId } = context;
  if (rows.length === 0) return 0;
  // Unique on URL and content: a re-crawl adds nothing, but a changed headline is
  // a new fact and keeps its own first-seen time.
  const fresh = rows.map((row) => ({
    source_id: sourceId,
    rights_source_id: row.rightsSourceId,
    artifact_id: context.artifactId,
    observation_id: context.observationId,
    url: row.url,
    publisher: row.publisher,
    headline: row.headline,
    language: row.language,
    content_hash: contentHash({ url: row.url, headline: row.headline, publisher: row.publisher }),
    source_published_at: row.publishedAt,
    known_at: row.seenAt,
  }));
  let added = 0;
  for (let start = 0; start < fresh.length; start += INSERT_BATCH) {
    added += (await tx`insert into news_evidence ${tx(fresh.slice(start, start + INSERT_BATCH) as never)} on conflict do nothing`).count;
  }
  return added;
}

/** Stores a price only when it differs from the newest one stored for the same game, book, market,
 * selection and line (or the game's kickoff or names moved), and records in odds_event_runs which books
 * quoted each game at this run, so a book that stopped quoting is never read as unchanged (migration 0023). */
async function insertOdds(context: InsertContext, rows: OddsObservation[]) {
  const { tx, sourceId, knownAt } = context;
  if (rows.length === 0) return 0;
  const slot = (row: { key: string; bookmaker: string; market: string; selection: string; line: number | string | null }) =>
    `${row.key}|${row.bookmaker}|${row.market}|${row.selection}|${row.line === null ? "" : Number(row.line)}`;
  const keys = [...new Set(rows.map((row) => row.fixtureKey))];
  const previous = new Map<string, string>();
  for (let start = 0; start < keys.length; start += INSERT_BATCH) {
    const stored = await tx<{ key: string; bookmaker: string; market: string; selection: string; line: string | null; price: string; commence: Date | null; home: string | null; away: string | null }[]>`
      select distinct on (fixture_natural_key, bookmaker, market, selection, line) fixture_natural_key as key, bookmaker, market, selection, line,
        decimal_odds as price, commence_time as commence, home_raw as home, away_raw as away
      from odds_snapshots where source_id = ${sourceId} and fixture_natural_key in ${tx(keys.slice(start, start + INSERT_BATCH))}
      order by fixture_natural_key, bookmaker, market, selection, line, known_at desc, observed_at desc`;
    for (const row of stored) previous.set(slot(row), stateOf(Number(row.price), row.commence, row.home, row.away));
  }

  const fresh = [];
  for (const row of rows) {
    const key = slot({ key: row.fixtureKey, bookmaker: row.bookmaker, market: row.market, selection: row.selection, line: row.line });
    const state = stateOf(Math.round(row.decimalOdds * 10_000) / 10_000, row.commenceTime, row.homeRaw, row.awayRaw);
    if (previous.get(key) === state) continue;
    previous.set(key, state);
    fresh.push({
      source_id: sourceId, rights_source_id: row.rightsSourceId, artifact_id: context.artifactId, observation_id: context.observationId,
      fixture_natural_key: row.fixtureKey, provider_event_id: row.providerEventId, bookmaker: row.bookmaker, market: row.market, selection: row.selection,
      decimal_odds: row.decimalOdds, line: row.line, quoted_at: row.quotedAt, known_at: knownAt, home_raw: row.homeRaw, away_raw: row.awayRaw,
      commence_time: row.commenceTime, competition_code: row.competitionCode,
      content_hash: contentHash({ key: row.fixtureKey, bookmaker: row.bookmaker, selection: row.selection, price: row.decimalOdds, quoted: row.quotedAt }),
    });
  }
  let added = 0;
  for (let start = 0; start < fresh.length; start += INSERT_BATCH) {
    added += (await tx`insert into odds_snapshots ${tx(fresh.slice(start, start + INSERT_BATCH) as never)} on conflict do nothing`).count;
  }

  const quoted = Map.groupBy(rows, (row) => `${row.fixtureKey}|${row.market}`);
  const runs = [...quoted.values()].map((group) => ({
    source_id: sourceId, observation_id: context.observationId, fixture_natural_key: group[0]!.fixtureKey, provider_event_id: group[0]!.providerEventId ?? null,
    market: group[0]!.market, bookmakers: tx.array([...new Set(group.map((row) => row.bookmaker))].sort()), known_at: knownAt,
  }));
  for (let start = 0; start < runs.length; start += INSERT_BATCH) {
    await tx`insert into odds_event_runs ${tx(runs.slice(start, start + INSERT_BATCH) as never)} on conflict do nothing`;
  }
  return added;
}

function stateOf(price: number, commence: Date | string | null | undefined, home: string | null | undefined, away: string | null | undefined) {
  return `${price.toFixed(4)}|${commence ? new Date(commence).getTime() : ""}|${home ?? ""}|${away ?? ""}`;
}

async function insertIdentities(context: InsertContext, clubs: ClubIdentity[], players: PlayerIdentity[]) {
  const { tx, sourceId, knownAt, artifactId } = context;
  let added = 0;
  for (let start = 0; start < clubs.length; start += INSERT_BATCH) {
    const rows = clubs.slice(start, start + INSERT_BATCH).map((club) => ({
      source_id: sourceId, rights_source_id: sourceId, artifact_id: artifactId, external_id: club.externalId, league_slug: club.leagueSlug,
      label: club.label, official_domains: tx.array(club.officialDomains, 25), content_hash: contentHash(club), known_at: knownAt,
    }));
    added += (await tx`insert into external_team_identities ${tx(rows as never)} on conflict do nothing`).count;
  }
  for (let start = 0; start < players.length; start += INSERT_BATCH) {
    const batch = players.slice(start, start + INSERT_BATCH);
    const identities = [...new Map(batch.map((player) => [player.externalId, player])).values()].map((player) => ({
      source_id: sourceId, rights_source_id: sourceId, artifact_id: artifactId, external_id: player.externalId,
      display_name: player.displayName, content_hash: contentHash({ name: player.displayName }),
    }));
    added += (await tx`insert into players ${tx(identities as never)} on conflict do nothing`).count;
    const links = batch.map((player) => ({
      source_id: sourceId, rights_source_id: sourceId, artifact_id: artifactId, player_external_id: player.externalId,
      club_external_id: player.clubExternalId, started_on: player.startedOn, content_hash: contentHash({ club: player.clubExternalId, start: player.startedOn }), known_at: knownAt,
    }));
    await tx`insert into player_memberships ${tx(links as never)} on conflict do nothing`;
  }
  return added;
}

/** Re-parses every stored artifact and checks the rows match what is on record. */
export async function verifyReplay(sql: Sql, adapter: SourceAdapter) {
  const sourceId = adapter.source.sourceId;
  const observations = await sql<{ logical_path: string; ref: string; url: string; source_published_at: Date | null; observed_at: Date; body: Uint8Array | null; body_encoding: string | null; id: string }[]>`
    select a.logical_path, o.ref, o.url, o.source_published_at, o.observed_at, a.body, a.body_encoding, o.id from artifact_observations o
    join source_artifacts a on a.id = o.artifact_id where a.source_id = ${sourceId}
    order by a.logical_path, o.source_published_at nulls first`;

  let rows = 0;
  let mismatched = 0;
  let emptied = 0;
  for (const observation of observations) {
    // A file emptied after 14 days unused (migration 0024) cannot be replayed; it is counted, not hidden.
    if (!observation.body) {
      emptied += 1;
      continue;
    }
    const parsed = adapter.parse(artifactBody({ body: observation.body, body_encoding: observation.body_encoding }), {
      logicalPath: observation.logical_path, url: observation.url, ref: observation.ref,
      publishedAt: observation.source_published_at, upstreamContentId: null,
    }, observation.observed_at);
    const hashes = new Set([
      ...parsed.fixtures.map(fixtureHash),
      ...parsed.news.map((row) => contentHash({ url: row.url, headline: row.headline, publisher: row.publisher })),
    ]);
    const stored = await sql<{ content_hash: string }[]>`
      select content_hash from fixture_snapshots where observation_id = ${observation.id}
      union all select content_hash from news_evidence where observation_id = ${observation.id}`;
    rows += stored.length;
    mismatched += stored.filter((row) => !hashes.has(row.content_hash)).length;
  }
  return { observations: observations.length, rows, mismatched, emptied };
}
