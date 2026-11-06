-- How far the extractor has read, by when we received the article. Using our own
-- receipt time means a later backfill of old windows is still picked up.
create table news_extraction_marks (
  id bigint generated always as identity primary key,
  extractor_version text not null,
  observed_through timestamptz not null,
  articles integer not null,
  marked_at timestamptz not null default now()
);
create index news_extraction_marks_idx on news_extraction_marks (extractor_version, observed_through desc);
select make_append_only('news_extraction_marks');

-- Odds design. No source is integrated: no free provider with permission for this
-- use was found, and nothing here assumes one exists. A quote is one price, from
-- one bookmaker, at one moment, and is never updated. "Opening" and "closing" are
-- derived at read time, because they are only knowable afterwards.
alter table odds_snapshots
  add column observation_id uuid references artifact_observations (id),
  add column line numeric(6, 2),
  add column phase text not null default 'pre_match' check (phase in ('pre_match', 'in_play')),
  add column provider_event_id text,
  add constraint quote_precedes_observation check (quoted_at is null or quoted_at <= observed_at);

create index odds_snapshots_fixture_idx on odds_snapshots (fixture_natural_key, market, known_at);

create function usable_odds(as_of timestamptz, purpose text) returns setof odds_snapshots
language sql stable security definer set search_path = public rows 1000 as $$
  select * from odds_snapshots o
  where source_allows(o.rights_source_id, purpose) and o.observed_at <= as_of
$$;
revoke all on function usable_odds(timestamptz, text) from public;
grant execute on function usable_odds(timestamptz, text) to intel_consumer;
