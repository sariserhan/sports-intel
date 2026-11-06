import type { Sql } from "postgres";

import { COMPETITION_TO_LEAGUE } from "../sources/openfootball/catalog.js";
import { SOURCE_ID } from "../sources/openfootball/parser.js";
import { NEVER_RESOLVE, TEAM_OVERRIDES } from "./overrides.js";

export const METHOD = "normalized_exact_v1";

type AliasAssertion = {
  entity_type: string; source_id: string; scope: string; raw_value: string; state: string;
  canonical_ref: string | null; method: string; evidence: unknown;
};

/** Records an assertion only when it changes what is currently believed. */
export async function assertAliases(sql: Sql, sourceId: string, rows: readonly AliasAssertion[]) {
  const current = await sql<{ scope: string; raw_value: string; state: string; canonical_ref: string | null }[]>`
    select scope, raw_value, state, canonical_ref from current_aliases where entity_type = 'team' and source_id = ${sourceId}`;
  const believed = new Map(current.map((row) => [`${row.scope}|${row.raw_value}`, `${row.state}|${row.canonical_ref}`]));
  const changed = rows.filter((row) => believed.get(`${row.scope}|${row.raw_value}`) !== `${row.state}|${row.canonical_ref}`);
  for (let start = 0; start < changed.length; start += 500) {
    await sql`insert into provider_aliases ${sql(changed.slice(start, start + 500) as never)}`;
  }
  return changed.length;
}

/** Legal-form tokens only. Anything that distinguishes one club from another stays. */
const NOISE = new Set(["fc", "afc", "cf", "sc", "ac", "as", "ssc", "rc", "cd", "ca", "ec", "se", "club", "de", "futbol", "fk", "sk", "sv", "bk", "kv", "krc", "rsc", "vfb", "vfl", "tsg", "fsv", "1", "tsv", "ogc", "ud", "sd", "rcd", "ss", "ssd", "us", "aj", "fbpa", "fr", "cr", "fbc", "cfr", "sad", "calcio"]);

/** openfootball's UEFA and CONMEBOL files append a country code. */
function withoutCountryCode(name: string) {
  return name.replace(/\s*\([A-Z]{3}\)$/, "");
}

export function normalizeTeamName(name: string) {
  const tokens = withoutCountryCode(name)
    .normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\./g, "") // "F.C." is the legal form "fc", not two stray letters.
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((token) => token && !NOISE.has(token) && !/^\d+$/.test(token));
  return tokens.join(" ");
}

/** The reviewed name for a raw value, if there is one. */
export function overrideFor(scope: string, raw: string) {
  const bare = withoutCountryCode(raw);
  return TEAM_OVERRIDES[scope]?.[bare] ?? TEAM_OVERRIDES["*"]?.[bare];
}

type Candidate = { teamId: string; names: Set<string> };

export function matchTeam(raw: string, scoped: Candidate[], everywhere: Candidate[]) {
  if (NEVER_RESOLVE.has(withoutCountryCode(raw))) return { state: "ambiguous" as const, candidates: [] as string[] };
  const key = normalizeTeamName(raw);
  if (!key) return { state: "unresolved" as const, candidates: [] as string[] };
  for (const pool of [scoped, everywhere]) {
    const hits = pool.filter((candidate) => candidate.names.has(key)).map((candidate) => candidate.teamId);
    if (hits.length === 1) return { state: "resolved" as const, candidates: hits };
    if (hits.length > 1) return { state: "ambiguous" as const, candidates: hits };
  }
  return { state: "unresolved" as const, candidates: [] as string[] };
}

/**
 * Maps openfootball team names to LeagueCred teams, only where exactly one club
 * fits. A club LeagueCred has never heard of stays unresolved and is reported;
 * a guess here would silently attach history to the wrong team.
 */
export async function resolveTeams(sql: Sql) {
  const teams = await sql<{ id: string; name: string; short_name: string }[]>`
    select entity_id as id, payload->>'name' as name, payload->>'short_name' as short_name
    from current_canonical where entity_type = 'team'`;
  if (teams.length === 0) throw new Error("No LeagueCred identities on record. Run ingest:leaguecred first.");

  const aliases = await sql<{ team_id: string; source_name: string }[]>`
    select payload->>'team_id' as team_id, payload->>'source_name' as source_name
    from current_canonical where entity_type = 'team_alias'`;
  const memberships = await sql<{ slug: string; team_id: string }[]>`
    select l.payload->>'slug' as slug, m.payload->>'team_id' as team_id
    from current_canonical m join current_canonical l
      on l.entity_type = 'league' and l.entity_id = m.payload->>'league_id'
    where m.entity_type = 'membership'`;
  const leagueSlugs = new Set((await sql<{ slug: string }[]>`
    select payload->>'slug' as slug from current_canonical where entity_type = 'league'`).map((row) => row.slug));

  const byTeam = new Map(teams.map((team) => [team.id, { teamId: team.id, names: new Set([normalizeTeamName(team.name)]) }]));
  for (const alias of aliases) byTeam.get(alias.team_id)?.names.add(normalizeTeamName(alias.source_name));
  const everywhere = [...byTeam.values()];
  const scopedBySlug = new Map<string, Candidate[]>();
  for (const { slug, team_id } of memberships) {
    const candidate = byTeam.get(team_id);
    if (!candidate) continue;
    scopedBySlug.set(slug, [...(scopedBySlug.get(slug) ?? []), candidate]);
  }

  const seen = await sql<{ code: string; raw: string }[]>`
    select distinct competition_code as code, home_raw as raw from fixture_snapshots where source_id = ${SOURCE_ID}
    union select distinct competition_code, away_raw from fixture_snapshots where source_id = ${SOURCE_ID}`;

  const counts = { names: seen.length, resolved: 0, ambiguous: 0, unresolved: 0, missingLeagues: [] as string[], brokenOverrides: [] as string[] };
  const rows = seen.flatMap(({ code, raw }) => {
    const scope = COMPETITION_TO_LEAGUE[code];
    if (!scope) return [];
    if (!leagueSlugs.has(scope) && !counts.missingLeagues.includes(scope)) counts.missingLeagues.push(scope);

    const override = overrideFor(scope, raw);
    const overriddenId = override ? teams.find((team) => team.name === override)?.id : undefined;
    if (override && !overriddenId && !counts.brokenOverrides.includes(override)) counts.brokenOverrides.push(override);
    const match = overriddenId
      ? { state: "resolved" as const, candidates: [overriddenId] }
      : matchTeam(raw, scopedBySlug.get(scope) ?? [], everywhere);
    counts[match.state] += 1;
    return [{
      entity_type: "team",
      source_id: SOURCE_ID,
      scope,
      raw_value: raw,
      state: match.state,
      canonical_ref: match.state === "resolved" ? match.candidates[0]! : null,
      method: overriddenId ? "manual_override_v1" : METHOD,
      evidence: sql.json({ normalized: normalizeTeamName(raw), candidates: match.candidates }),
    }];
  });

  if (counts.brokenOverrides.length) throw new Error(`Overrides point at unknown teams: ${counts.brokenOverrides.join(", ")}`);
  await assertAliases(sql, SOURCE_ID, rows);
  return counts;
}
