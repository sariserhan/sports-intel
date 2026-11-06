-- Club identities from an external catalogue. The official domain is what lets
-- "confirmed" mean the club itself said it.
create table external_team_identities (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  rights_source_id text not null,
  artifact_id uuid not null references source_artifacts (id),
  external_id text not null,
  league_slug text not null,
  label text not null,
  official_domains text[] not null default '{}',
  content_hash text not null,
  observed_at timestamptz not null default now(),
  known_at timestamptz not null,
  unique (source_id, external_id, league_slug, content_hash)
);
select make_append_only('external_team_identities');
select guard_evidence('external_team_identities');

create view current_team_identities as
  select distinct on (source_id, external_id, league_slug) * from external_team_identities
  order by source_id, external_id, league_slug, known_at desc, observed_at desc;

-- A candidate link, not a squad list: Wikidata often lacks end dates, so this
-- can name a player who has left. Never treat it as a current or past lineup.
create table player_memberships (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  rights_source_id text not null,
  artifact_id uuid not null references source_artifacts (id),
  player_external_id text not null,
  club_external_id text not null,
  started_on date,
  content_hash text not null,
  observed_at timestamptz not null default now(),
  known_at timestamptz not null,
  unique (source_id, player_external_id, club_external_id, content_hash)
);
select make_append_only('player_memberships');
select guard_evidence('player_memberships');

alter table news_evidence add column observation_id uuid references artifact_observations (id);
create index news_evidence_known_idx on news_evidence (known_at);

-- One claim extracted from one article. It is a record of what an article said,
-- never a fact about the world, which is why certainty is required and why there
-- is no field for how much an injury matters.
create table news_events (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  rights_source_id text not null,
  news_evidence_id uuid not null references news_evidence (id),
  extractor_version text not null,
  category text not null check (category in ('official_announcement', 'injury', 'recovery', 'suspension',
    'expected_lineup', 'confirmed_lineup', 'manager_press', 'transfer_rumor')),
  certainty text not null check (certainty in ('confirmed', 'reported', 'rumored', 'disputed')),
  confidence text not null check (confidence in ('low', 'medium', 'high')),
  team_ref uuid,
  player_ref uuid references players (id),
  url text not null,
  publisher text,
  evidence jsonb not null,
  source_published_at timestamptz,
  first_observed_at timestamptz not null,
  known_at timestamptz not null,
  content_hash text not null,
  constraint evidence_names_rule check (evidence ? 'rule' and evidence ? 'matched'),
  -- Only a club's own publisher can make a claim confirmed.
  constraint confirmed_requires_official check (certainty <> 'confirmed' or (evidence->>'official_publisher')::boolean is true),
  unique (news_evidence_id, extractor_version, content_hash)
);
create index news_events_team_idx on news_events (team_ref, known_at desc);
select make_append_only('news_events');
select guard_evidence('news_events');

create table news_event_fixtures (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references news_events (id),
  fixture_source_id text not null,
  fixture_natural_key text not null,
  match_date date not null,
  linked_at timestamptz not null default now(),
  unique (event_id, fixture_source_id, fixture_natural_key)
);
select make_append_only('news_event_fixtures');

-- prospective: what this system had recorded. historical_replay: what the source
-- had recorded, which is the only option for dates before collection began.
create function usable_news_events(as_of timestamptz, purpose text, mode text) returns setof news_events
language plpgsql stable security definer set search_path = public rows 5000 as $$
begin
  if mode not in ('prospective', 'historical_replay') then
    raise exception 'unknown evaluation mode: %', mode using errcode = 'invalid_parameter_value';
  end if;
  return query select * from news_events e
    where source_allows(e.rights_source_id, purpose)
      and (case when mode = 'prospective' then e.first_observed_at else e.known_at end) <= as_of;
end $$;
revoke all on function usable_news_events(timestamptz, text, text) from public;
grant execute on function usable_news_events(timestamptz, text, text) to intel_consumer;
