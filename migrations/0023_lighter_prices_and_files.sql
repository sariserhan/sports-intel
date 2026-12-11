-- Two ways to grow the database more slowly (11 Dec, the owner's choice; 318 MB of Neon's 0.5 GB,
-- about 5 MB a day).
--
-- 1. A price is stored only when it changes. 54% of the stored prices repeated the one before.
--    Bookmakers often stop quoting a game between runs (189 of 1,692 runs had one drop out), so
--    a missing row must not read as "price unchanged": odds_event_runs records, for every run and
--    game, which bookmakers quoted it. A book's price at a run is then its newest stored price at or
--    before that run, if the run lists the book. The rows already stored are listed here once.
--
-- 2. The large JSON files of chosen sources (LeagueCred's contract file, OpenLigaDB) are stored
--    gzipped. sha256 and byte_size stay those of the file as fetched; body_encoding says how
--    body holds it. Files already stored stay as they are.
create table odds_event_runs (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  observation_id uuid not null references artifact_observations(id),
  fixture_natural_key text not null,
  provider_event_id text,
  market text not null,
  bookmakers text[] not null,
  observed_at timestamptz not null default now(),
  known_at timestamptz not null,
  unique (observation_id, fixture_natural_key, market)
);
create index odds_event_runs_event_idx on odds_event_runs (provider_event_id, observed_at);
create index odds_event_runs_key_idx on odds_event_runs (fixture_natural_key, market, observed_at);
select make_append_only('odds_event_runs');

insert into odds_event_runs (source_id, observation_id, fixture_natural_key, provider_event_id, market, bookmakers, observed_at, known_at)
select source_id, observation_id, fixture_natural_key, min(provider_event_id), market, array_agg(distinct bookmaker order by bookmaker), min(observed_at), min(known_at)
from odds_snapshots where observation_id is not null
group by source_id, observation_id, fixture_natural_key, market;

alter table source_artifacts add column body_encoding text check (body_encoding in ('gzip'));
