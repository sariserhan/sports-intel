import type { Sql } from "postgres";

import { contentHash } from "../canonical.js";
import { COMPETITION_TO_LEAGUE } from "../sources/openfootball/catalog.js";
import { EXTRACTOR_VERSION, type Catalogue, extractEvents, prepareCatalogue } from "./extract.js";

const LINK_WINDOW_DAYS = 14;
const DAY_MS = 86_400_000;

export async function loadCatalogue(sql: Sql): Promise<Catalogue> {
  const teams = await sql<{ id: string; name: string; short_name: string }[]>`
    select distinct t.entity_id as id, t.payload->>'name' as name, t.payload->>'short_name' as short_name
    from current_canonical m
    join current_canonical l on l.entity_type = 'league' and l.entity_id = m.payload->>'league_id' and l.payload->>'sport' = 'football'
    join current_canonical t on t.entity_type = 'team' and t.entity_id = m.payload->>'team_id'
    where m.entity_type = 'membership'`;
  const aliases = await sql<{ team_id: string; source_name: string }[]>`
    select payload->>'team_id' as team_id, payload->>'source_name' as source_name from current_canonical where entity_type = 'team_alias'`;
  const identities = await sql<{ team_id: string; label: string; official_domains: string[] }[]>`
    select a.canonical_ref as team_id, i.label, i.official_domains from current_team_identities i
    join current_aliases a on a.source_id = i.source_id and a.raw_value = i.external_id and a.scope = i.league_slug and a.state = 'resolved'`;
  // A player's newest link only. Missing end dates would otherwise leave them
  // attached to every club they have passed through.
  const players = await sql<{ id: string; name: string; team_id: string }[]>`
    select distinct p.id, p.display_name as name, a.canonical_ref as team_id
    from players p
    join (
      select distinct on (source_id, player_external_id) source_id, player_external_id, club_external_id
      from player_memberships order by source_id, player_external_id, started_on desc nulls last, club_external_id
    ) m on m.source_id = p.source_id and m.player_external_id = p.external_id
    join current_aliases a on a.source_id = m.source_id and a.raw_value = m.club_external_id and a.state = 'resolved'`;

  const names = new Map<string, Set<string>>();
  const domains = new Map<string, Set<string>>();
  for (const team of teams) names.set(team.id, new Set([team.name]));
  for (const alias of aliases) names.get(alias.team_id)?.add(alias.source_name);
  for (const identity of identities) {
    names.get(identity.team_id)?.add(identity.label);
    const set = domains.get(identity.team_id) ?? new Set();
    identity.official_domains.forEach((domain) => set.add(domain));
    domains.set(identity.team_id, set);
  }
  // Provider codes and ids are not names a headline would use.
  const usable = (name: string) => !/^\d+$/.test(name) && /\p{L}{3}/u.test(name);

  // A domain shared by two clubs cannot speak for either.
  const owners = new Map<string, number>();
  for (const set of domains.values()) for (const domain of set) owners.set(domain, (owners.get(domain) ?? 0) + 1);

  // News scope is clubs with a verified identity. LeagueCred also holds Uruguay's
  // Liverpool and Colombia's Junior, which must not match English headlines.
  const verified = new Set(identities.map((identity) => identity.team_id));

  return {
    teams: teams.filter((team) => verified.has(team.id)).map((team) => ({
      teamId: team.id,
      names: [...(names.get(team.id) ?? [])].filter(usable),
      officialDomains: [...(domains.get(team.id) ?? [])].filter((domain) => owners.get(domain) === 1),
    })),
    players: [...Map.groupBy(players, (player) => player.id)].map(([playerId, rows]) => ({
      playerId, name: rows[0]!.name, teamIds: rows.map((row) => row.team_id),
    })),
  };
}

type UpcomingFixture = { source: string; key: string; date: string };

async function loadUpcoming(sql: Sql) {
  const codes = Object.keys(COMPETITION_TO_LEAGUE);
  const slugs = Object.values(COMPETITION_TO_LEAGUE);
  const leagueOf = new Map(Object.entries(COMPETITION_TO_LEAGUE));
  const aliases = await sql<{ scope: string; raw_value: string; canonical_ref: string }[]>`
    select scope, raw_value, canonical_ref from current_aliases
    where entity_type = 'team' and source_id = 'openfootball-football-json' and state = 'resolved'`;
  const teamId = new Map(aliases.map((alias) => [`${alias.scope}|${alias.raw_value}`, alias.canonical_ref]));

  const rows = await sql<{ source_id: string; natural_key: string; code: string; date: string; home_raw: string; away_raw: string; home_team_ref: string | null; away_team_ref: string | null }[]>`
    select source_id, natural_key, competition_code as code, coalesce(kickoff_local_date, (kickoff_utc at time zone 'UTC')::date)::text as date,
      home_raw, away_raw, home_team_ref::text, away_team_ref::text
    from fixtures_as_of('infinity')
    where coalesce(kickoff_local_date, (kickoff_utc at time zone 'UTC')::date) >= current_date - 30
      and rights_source_id <> 'leaguecred-seed'
      and competition_code = any(${sql.array([...codes, ...slugs], 25)})`;

  const byTeam = new Map<string, UpcomingFixture[]>();
  for (const row of rows) {
    const league = leagueOf.get(row.code);
    const ids = league ? [teamId.get(`${league}|${row.home_raw}`), teamId.get(`${league}|${row.away_raw}`)] : [row.home_team_ref, row.away_team_ref];
    for (const id of ids) if (id) byTeam.set(id, [...(byTeam.get(id) ?? []), { source: row.source_id, key: row.natural_key, date: row.date }]);
  }
  return byTeam;
}

/** Links a claim to a team's next matches. A link says "may be relevant", nothing stronger. */
export function upcomingFor(fixtures: readonly UpcomingFixture[], knownAt: Date) {
  const from = knownAt.getTime();
  return fixtures.filter((fixture) => {
    const time = Date.parse(`${fixture.date}T23:59:59Z`);
    return time >= from && time <= from + LINK_WINDOW_DAYS * DAY_MS;
  });
}

export async function extractNews(sql: Sql) {
  await sql`insert into extractor_versions (version) values (${EXTRACTOR_VERSION}) on conflict do nothing`;
  const prepared = prepareCatalogue(await loadCatalogue(sql));
  const upcoming = await loadUpcoming(sql);
  // Compared inside Postgres: a JavaScript Date would drop the microseconds and
  // read the newest article again on every run.
  const articles = await sql<{ id: string; source_id: string; rights_source_id: string; url: string; publisher: string | null; headline: string | null; source_published_at: Date | null; observed_at: Date; known_at: Date }[]>`
    select e.id, e.source_id, e.rights_source_id, e.url, e.publisher, e.headline, e.source_published_at, e.observed_at, e.known_at
    from news_evidence e
    where e.observed_at > coalesce((select max(observed_through) from news_extraction_marks where extractor_version = ${EXTRACTOR_VERSION}), '-infinity')
    order by e.observed_at`;

  const counts = { articles: articles.length, events: 0, links: 0 };
  for (const article of articles) {
    const events = extractEvents(article, prepared);
    for (const event of events) {
      const [row] = await sql<{ id: string }[]>`insert into news_events ${sql({
        source_id: article.source_id,
        rights_source_id: article.rights_source_id,
        news_evidence_id: article.id,
        extractor_version: EXTRACTOR_VERSION,
        category: event.category,
        certainty: event.certainty,
        confidence: event.confidence,
        team_ref: event.teamId,
        player_ref: event.playerId,
        url: article.url,
        publisher: article.publisher,
        evidence: sql.json(event.evidence as never),
        source_published_at: article.source_published_at,
        first_observed_at: article.observed_at,
        known_at: article.known_at,
        content_hash: contentHash({ category: event.category, team: event.teamId, player: event.playerId, certainty: event.certainty }),
      } as never)} on conflict do nothing returning id`;
      if (!row) continue;
      counts.events += 1;
      if (!event.teamId) continue;
      for (const fixture of upcomingFor(upcoming.get(event.teamId) ?? [], article.known_at)) {
        await sql`insert into news_event_fixtures (event_id, fixture_source_id, fixture_natural_key, match_date)
          values (${row.id}, ${fixture.source}, ${fixture.key}, ${fixture.date}) on conflict do nothing`;
        counts.links += 1;
      }
    }
  }
  if (articles.length) {
    await sql`insert into news_extraction_marks (extractor_version, observed_through, articles)
      select ${EXTRACTOR_VERSION}, max(observed_at), ${articles.length} from news_evidence where id = any(${sql.array(articles.map((article) => article.id), 2950)})`;
  }
  return counts;
}
