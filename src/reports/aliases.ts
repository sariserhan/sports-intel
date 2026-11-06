import type { Sql } from "postgres";

import { COMPETITION_TO_LEAGUE } from "../sources/openfootball/catalog.js";
import { SOURCE_ID } from "../sources/openfootball/parser.js";
import { normalizeTeamName } from "../resolve/teams.js";
import { TEAM_OVERRIDES } from "../resolve/overrides.js";

/** Words too generic to suggest two names mean one club. */
const GENERIC = new Set(["city", "town", "united", "real", "club", "sporting", "athletic", "atletico", "deportivo", "central", "nacional", "racing", "rovers", "wanderers", "county", "royal", "stade", "olympique", "union", "universidad", "independiente", "new", "york", "san", "santa", "saint", "north", "west", "east", "south"]);

export type AliasAudit = Awaited<ReturnType<typeof auditAliases>>;

/**
 * Looks for evidence an alias is wrong, using facts that cannot both be true:
 * one club cannot be two teams in the same competition season, and a domestic
 * league's clubs share a country. A finding is a question for a person, not a
 * correction. Nothing here changes a mapping.
 */
export async function auditAliases(sql: Sql) {
  const aliases = await sql<{ scope: string; raw_value: string; state: string; canonical_ref: string | null; method: string }[]>`
    select scope, raw_value, state, canonical_ref, method from current_aliases
    where entity_type = 'team' and source_id = ${SOURCE_ID}`;
  const teams = await sql<{ id: string; name: string; country: string | null }[]>`
    select entity_id as id, payload->>'name' as name, payload->>'country' as country from current_canonical where entity_type = 'team'`;
  const leagues = await sql<{ slug: string; country: string; region: string }[]>`
    select payload->>'slug' as slug, payload->>'country' as country, payload->>'region' as region from current_canonical where entity_type = 'league'`;
  const appearances = await sql<{ code: string; season: string; raw: string }[]>`
    select distinct competition_code as code, season_label as season, home_raw as raw from fixture_snapshots where source_id = ${SOURCE_ID}
    union select distinct competition_code, season_label, away_raw from fixture_snapshots where source_id = ${SOURCE_ID}`;

  const team = new Map(teams.map((row) => [row.id, row]));
  const resolved = new Map(aliases.filter((row) => row.canonical_ref).map((row) => [`${row.scope}|${row.raw_value}`, row]));

  // Two names, one club, one season: either a false merge or a source rename.
  const perSeason = new Map<string, Set<string>>();
  for (const row of appearances) {
    const scope = COMPETITION_TO_LEAGUE[row.code];
    const alias = scope ? resolved.get(`${scope}|${row.raw}`) : undefined;
    if (!alias?.canonical_ref) continue;
    const key = `${scope}|${row.season}|${alias.canonical_ref}`;
    perSeason.set(key, (perSeason.get(key) ?? new Set()).add(row.raw));
  }
  const sameSeasonCollisions = [...perSeason].filter(([, names]) => names.size > 1).map(([key, names]) => {
    const [scope, season, id] = key.split("|");
    return { scope: scope!, season: season!, team: team.get(id!)?.name ?? id!, names: [...names].sort() };
  });

  const leagueCountry = new Map(leagues.map((row) => [row.slug, row.country]));
  const CONTINENTAL = new Set(["uefa-champions-league", "copa-libertadores"]);
  const countryMismatches = aliases.flatMap((row) => {
    if (!row.canonical_ref || CONTINENTAL.has(row.scope)) return [];
    const target = team.get(row.canonical_ref);
    const country = leagueCountry.get(row.scope);
    if (!target?.country || !country || target.country === country) return [];
    return [{ scope: row.scope, raw: row.raw_value, team: target.name, teamCountry: target.country, leagueCountry: country, method: row.method }];
  });

  // Overrides also serve Wikidata labels, which are stored against the club's id.
  const wikidataAliases = (await sql<{ raw_value: string }[]>`
    select evidence->>'label' as raw_value from current_aliases where entity_type = 'team' and source_id = 'wikidata'`);

  // Continental names carry a country code, which gives them the same check.
  const CODES: Readonly<Record<string, string>> = {
    ENG: "England", ESP: "Spain", GER: "Germany", ITA: "Italy", FRA: "France", NED: "Netherlands", POR: "Portugal", TUR: "Türkiye", BEL: "Belgium",
    SCO: "Scotland", GRE: "Greece", AUT: "Austria", SUI: "Switzerland", RUS: "Russia", UKR: "Ukraine", CRO: "Croatia", SRB: "Serbia", CZE: "Czech Republic",
    DEN: "Denmark", ARG: "Argentina", BRA: "Brazil", URU: "Uruguay", PAR: "Paraguay", CHI: "Chile", COL: "Colombia", ECU: "Ecuador", PER: "Peru", BOL: "Bolivia", VEN: "Venezuela",
  };
  for (const row of aliases) {
    const code = /\(([A-Z]{3})\)$/.exec(row.raw_value)?.[1];
    const target = row.canonical_ref ? team.get(row.canonical_ref) : undefined;
    const expected = code ? CODES[code] : undefined;
    if (target?.country && expected && target.country !== expected) {
      countryMismatches.push({ scope: row.scope, raw: row.raw_value, team: target.name, teamCountry: target.country, leagueCountry: expected, method: row.method });
    }
  }

  const nameCounts = Map.groupBy(teams, (row) => row.name);
  const overrideTargets = Object.values(TEAM_OVERRIDES).flatMap((map) => Object.values(map));
  const duplicateTargets = [...new Set(overrideTargets)].filter((name) => (nameCounts.get(name)?.length ?? 0) !== 1);

  const seenNames = new Set([...aliases, ...wikidataAliases].map((row) => row.raw_value.replace(/\s*\([A-Z]{3}\)$/, "")));
  const unusedOverrides = Object.values(TEAM_OVERRIDES).flatMap((map) => Object.keys(map)).filter((name) => !seenNames.has(name));

  // An override must change something. One that matches the automatic result is noise.
  const shadowed = Object.entries(TEAM_OVERRIDES["*"] ?? {}).filter(([raw, target]) => normalizeTeamName(raw) === normalizeTeamName(target)).map(([raw]) => raw);

  // One name meaning different clubs in different leagues is sometimes right
  // (Nacional), so it is shown for review rather than counted as an error.
  const byRaw = Map.groupBy(aliases.filter((row) => row.canonical_ref), (row) => row.raw_value);
  const sameNameDifferentTeam = [...byRaw].flatMap(([raw, rows]) => {
    const ids = new Set(rows.map((row) => row.canonical_ref));
    return ids.size > 1 ? [{ raw, teams: [...ids].map((id) => team.get(id!)?.name ?? id!) }] : [];
  });

  const candidates = teams.map((row) => ({ name: row.name, tokens: new Set(normalizeTeamName(row.name).split(" ").filter((token) => token.length > 3 && !GENERIC.has(token))) }));
  const review = aliases.filter((row) => row.state !== "resolved").map((row) => {
    const tokens = normalizeTeamName(row.raw_value).split(" ").filter((token) => token.length > 3 && !GENERIC.has(token));
    return { scope: row.scope, raw: row.raw_value, possible: candidates.filter((candidate) => tokens.some((token) => candidate.tokens.has(token))).map((candidate) => candidate.name) };
  });

  return {
    overrides: overrideTargets.length,
    resolved: aliases.filter((row) => row.state === "resolved").length,
    sameSeasonCollisions,
    countryMismatches,
    duplicateTargets,
    unusedOverrides,
    shadowed,
    sameNameDifferentTeam,
    unresolvedWithCandidate: review.filter((row) => row.possible.length > 0),
    unresolvedNoCandidate: review.filter((row) => row.possible.length === 0),
  };
}
