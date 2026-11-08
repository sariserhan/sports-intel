import postgres from "postgres";
import { z } from "zod";

import { canonicalJson, sha256 } from "../../canonical.js";
import type { AdapterContext, CanonicalObservation, FixtureObservation, FixtureStatus, ParseResult, PlannedArtifact, QuarantinedRow, SourceAdapter } from "../../ingest/types.js";
import { SOURCES, getSource } from "../../registry/sources.js";

export const SOURCE_ID = "leaguecred-contract";
export const CONTRACT_MAJOR = "1";
const CONTRACT_SCHEMA = "intel_contract_v1";

export class ContractSafetyError extends Error {}

/** LeagueCred's `provider` value to the registry entry holding that provider's rights. */
export const UPSTREAM_RIGHTS: Readonly<Record<string, string>> = {
  "espn-web": "espn-web",
  seed: "leaguecred-seed",
  "football-data-uk": "football-data-uk",
  "football-data-org": "football-data-org",
  "api-football": "api-football",
};

const STATUSES = new Set<FixtureStatus>(["scheduled", "live", "finished", "postponed", "cancelled", "abandoned", "suspended", "unknown"]);

/** The approved fields, and only those. An extra column fails here rather than being carried along. */
export const snapshotSchema = z.object({
  contractVersion: z.string(),
  leagues: z.array(z.object({
    id: z.string(), slug: z.string(), name: z.string(), short_name: z.string(), sport: z.string(), region: z.string(), country: z.string(),
    enabled: z.boolean(), upstream_provider: z.string(), upstream_id: z.string(), logo_url: z.string().nullable().optional(),
  }).strict()),
  seasons: z.array(z.object({
    id: z.string(), league_id: z.string(), provider_season: z.string(), name: z.string(), start_date: z.string(), end_date: z.string(), is_current: z.boolean(),
  }).strict()),
  teams: z.array(z.object({
    id: z.string(), slug: z.string(), name: z.string(), short_name: z.string(), country: z.string().nullable(), upstream_provider: z.string(), upstream_id: z.string(),
    logo_url: z.string().nullable().optional(),
  }).strict()),
  teamAliases: z.array(z.object({ provider: z.string(), provider_external_id: z.string(), team_id: z.string(), source_name: z.string() }).strict()),
  memberships: z.array(z.object({ league_id: z.string(), season_id: z.string(), team_id: z.string() }).strict()),
  fixtures: z.array(z.object({
    id: z.string(), upstream_provider: z.string(), upstream_id: z.string(), league_id: z.string(), season_id: z.string(),
    home_team_id: z.string(), away_team_id: z.string(), kickoff_at: z.string(), status: z.string(),
    home_score: z.number().nullable(), away_score: z.number().nullable(), winner_team_id: z.string().nullable(),
  }).strict()),
}).strict();
export type ContractSnapshot = z.infer<typeof snapshotSchema>;

/**
 * Refuses to read through anything broader than the contract role. If someone
 * puts the owner's connection string here, this stops it rather than quietly
 * working, which is the failure a read-only promise needs caught.
 */
export async function assertReaderIsolated(sql: postgres.TransactionSql) {
  const [state] = await sql<{ read_only: string; superuser: boolean; bypass: boolean; visible: string; meta: string | null }[]>`
    select current_setting('transaction_read_only') as read_only,
      r.rolsuper as superuser,
      r.rolbypassrls as bypass,
      (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'v', 'm', 'p') and n.nspname not in ('pg_catalog', 'information_schema', ${CONTRACT_SCHEMA})
          and has_table_privilege(current_user, c.oid, 'select, insert, update, delete, truncate')) as visible,
      to_regclass(${`${CONTRACT_SCHEMA}.meta`})::text as meta
    from pg_roles r where r.rolname = current_user`;
  if (!state) throw new ContractSafetyError("Could not inspect the current role.");
  if (state.read_only !== "on") throw new ContractSafetyError("The contract session is not read-only.");
  if (state.superuser || state.bypass) throw new ContractSafetyError("The contract role is privileged.");
  if (Number(state.visible) > 0) throw new ContractSafetyError(`The contract role can reach ${state.visible} relation(s) outside the contract. Use sports_intel_reader.`);
  if (!state.meta) throw new ContractSafetyError(`${CONTRACT_SCHEMA} is not installed.`);
}

export async function readContract(connectionUrl: string): Promise<ContractSnapshot> {
  const sql = postgres(connectionUrl, { max: 1, idle_timeout: 5, connect_timeout: 10, prepare: false, onnotice: () => {} });
  try {
    return await sql.begin("read only", async (tx) => {
      await assertReaderIsolated(tx);
      const [meta] = await tx<{ contract_version: string }[]>`select contract_version from intel_contract_v1.meta`;
      if (!meta?.contract_version.startsWith(`${CONTRACT_MAJOR}.`)) {
        throw new ContractSafetyError(`Contract ${meta?.contract_version ?? "missing"} is not compatible with major version ${CONTRACT_MAJOR}.`);
      }
      // Logos arrived in 1.1; a 1.0 install is still read, without them.
      const logo = Number(meta.contract_version.split(".")[1]) >= 1 ? tx`, logo_url` : tx``;
      // Named columns and a stable order, so unchanged data gives unchanged bytes.
      // updated_at stays out on purpose: it moves on every sync with no new fact.
      return snapshotSchema.parse({
        contractVersion: meta.contract_version,
        leagues: await tx`select id::text, slug, name, short_name, sport, region, country, enabled, upstream_provider, upstream_id${logo} from intel_contract_v1.leagues order by id`,
        seasons: await tx`select id::text, league_id::text, provider_season, name, start_date::text, end_date::text, is_current from intel_contract_v1.seasons order by id`,
        teams: await tx`select id::text, slug, name, short_name, country, upstream_provider, upstream_id${logo} from intel_contract_v1.teams order by id`,
        teamAliases: await tx`select provider, provider_external_id, team_id::text, source_name from intel_contract_v1.team_aliases order by provider, provider_external_id`,
        memberships: await tx`select league_id::text, season_id::text, team_id::text from intel_contract_v1.memberships order by league_id, season_id, team_id`,
        fixtures: await tx`select id::text, upstream_provider, upstream_id, league_id::text, season_id::text, home_team_id::text, away_team_id::text,
          to_char(kickoff_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as kickoff_at, status, home_score, away_score, winner_team_id::text
          from intel_contract_v1.fixtures order by id`,
      });
    }) as ContractSnapshot;
  } finally {
    await sql.end({ timeout: 2 });
  }
}

export function parseContractSnapshot(body: Uint8Array): ParseResult {
  const snapshot = snapshotSchema.parse(JSON.parse(new TextDecoder().decode(body)));
  const contractVersion = snapshot.contractVersion;
  const identity = (entityType: CanonicalObservation["entityType"], entityId: string, payload: Record<string, unknown>): CanonicalObservation =>
    ({ rightsSourceId: SOURCE_ID, contractVersion, entityType, entityId, payload });

  const canonical = [
    ...snapshot.leagues.map((row) => identity("league", row.id, row)),
    ...snapshot.seasons.map((row) => identity("season", row.id, row)),
    ...snapshot.teams.map((row) => identity("team", row.id, row)),
    ...snapshot.teamAliases.map((row) => identity("team_alias", `${row.provider}:${row.provider_external_id}`, row)),
    ...snapshot.memberships.map((row) => identity("membership", `${row.league_id}:${row.season_id}:${row.team_id}`, row)),
  ];

  const leagues = new Map(snapshot.leagues.map((row) => [row.id, row.slug]));
  const seasons = new Map(snapshot.seasons.map((row) => [row.id, row.provider_season]));
  const teams = new Map(snapshot.teams.map((row) => [row.id, row.name]));
  const known = new Set(SOURCES.map((source) => source.sourceId));
  const quarantined: QuarantinedRow[] = [];
  const fixtures: FixtureObservation[] = [];

  snapshot.fixtures.forEach((row, index) => {
    const rights = UPSTREAM_RIGHTS[row.upstream_provider];
    if (!rights || !known.has(rights)) {
      // Rows of unknown origin have no rights owner to check against.
      quarantined.push({ rowIndex: index, reason: `no registered rights source for upstream ${row.upstream_provider}`, raw: row });
      return;
    }
    const finished = row.status === "finished";
    fixtures.push({
      rightsSourceId: rights,
      naturalKey: row.id,
      competitionCode: leagues.get(row.league_id) ?? row.league_id,
      seasonLabel: seasons.get(row.season_id) ?? row.season_id,
      stage: null,
      round: null,
      homeRaw: teams.get(row.home_team_id) ?? row.home_team_id,
      awayRaw: teams.get(row.away_team_id) ?? row.away_team_id,
      homeTeamRef: row.home_team_id,
      awayTeamRef: row.away_team_id,
      kickoffLocalDate: null,
      kickoffLocalTime: null,
      kickoffUtc: row.kickoff_at,
      status: STATUSES.has(row.status as FixtureStatus) ? (row.status as FixtureStatus) : "unknown",
      sourceStatus: row.status,
      htHome: null,
      htAway: null,
      ftHome: finished ? row.home_score : null,
      ftAway: finished ? row.away_score : null,
      etHome: null,
      etAway: null,
      penHome: null,
      penAway: null,
      qualityFlags: [],
      raw: row,
    });
  });

  // Every read is the whole contract, so an identity it no longer lists has left LeagueCred.
  return { received: canonical.length + snapshot.fixtures.length, fixtures, canonical, canonicalComplete: true, news: [], quarantined };
}

function planSnapshot(snapshot: ContractSnapshot): PlannedArtifact[] {
  const body = new TextEncoder().encode(canonicalJson(snapshot));
  return [{
    logicalPath: "leaguecred/contract-v1.json",
    url: "postgres://intel_contract_v1",
    ref: `contract-${snapshot.contractVersion}@${sha256(body)}`,
    publishedAt: null,
    upstreamContentId: null,
    inlineBody: body,
  }];
}

export class LeagueCredContractAdapter implements SourceAdapter {
  readonly source = getSource(SOURCE_ID);
  readonly job = "leaguecred-contract-snapshot";
  readonly parserVersion = "leaguecred-contract-1";
  readonly pinnedRef = null;

  constructor(private readonly connectionUrl: string) {}

  async plan(_context: AdapterContext): Promise<PlannedArtifact[]> {
    return planSnapshot(await readContract(this.connectionUrl));
  }

  parse(body: Uint8Array): ParseResult {
    return parseContractSnapshot(body);
  }
}

/** Reads a verified one-way export, for runs that hold no database credential. */
export class LeagueCredExportAdapter extends LeagueCredContractAdapter {
  constructor(private readonly snapshot: ContractSnapshot) {
    super("");
  }

  override async plan(_context: AdapterContext): Promise<PlannedArtifact[]> {
    return planSnapshot(this.snapshot);
  }
}
