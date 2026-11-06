-- A free tier that needs a key is allowed, and a paid one is still refused.
alter table source_versions drop constraint source_versions_kind_check;
alter table source_versions add constraint source_versions_kind_check
  check (kind in ('open_dataset', 'first_party_contract', 'rights_only', 'free_keyed'));
alter table source_versions drop constraint open_collection_is_keyless;
alter table source_versions add constraint open_collection_is_keyless
  check (collection <> 'enabled' or kind in ('first_party_contract', 'free_keyed') or not requires_api_key);

-- Freshness is about the latest match with a result, never about when we last
-- looked. A page edited this morning can still be weeks behind.
create table freshness_checks (
  id bigint generated always as identity primary key,
  competition_code text not null,
  checked_at timestamptz not null default now(),
  as_of_date date not null,
  last_result_date date,
  expected_played integer not null,
  have_result integer not null,
  status text not null check (status in ('fresh', 'stale')),
  reason text,
  sources jsonb not null default '{}'
);
create index freshness_checks_idx on freshness_checks (competition_code, checked_at desc);
select make_append_only('freshness_checks');

-- What a forward prediction knew when it was made.
alter table prediction_records
  add column features jsonb,
  add column training_cutoff_at timestamptz,
  add column source_freshness jsonb;

-- Not predicting is an outcome too, and a silent gap would flatter the record.
create table prediction_skips (
  id bigint generated always as identity primary key,
  fixture_source_id text not null,
  fixture_natural_key text not null,
  competition_code text not null,
  target_date date,
  reason text not null,
  detail jsonb not null default '{}',
  skipped_at timestamptz not null default now(),
  unique (fixture_source_id, fixture_natural_key, reason)
);
select make_append_only('prediction_skips');

-- Settlement is a separate row. The prediction it scores can never change.
create table prediction_settlements (
  id uuid primary key default gen_random_uuid(),
  prediction_id uuid not null unique references prediction_records (id),
  ft_home integer not null check (ft_home >= 0),
  ft_away integer not null check (ft_away >= 0),
  outcome text not null,
  log_loss numeric not null,
  brier numeric not null,
  correct boolean not null,
  result_source_id text not null,
  settled_at timestamptz not null default now()
);
select make_append_only('prediction_settlements');

-- A missing price is recorded, not filled in.
create table market_gaps (
  id bigint generated always as identity primary key,
  prediction_id uuid not null references prediction_records (id),
  reason text not null,
  recorded_at timestamptz not null default now(),
  unique (prediction_id, reason)
);
select make_append_only('market_gaps');

-- Credits are a monthly allowance, so usage is kept per request as the provider states it.
create table odds_quota_log (
  id bigint generated always as identity primary key,
  source_id text not null,
  used integer,
  remaining integer,
  last_call integer,
  recorded_at timestamptz not null default now()
);
select make_append_only('odds_quota_log');

-- Each saved backup and whether it restored.
create table backup_checks (
  id bigint generated always as identity primary key,
  kind text not null,
  matched boolean not null,
  counts jsonb not null,
  detail text,
  checked_at timestamptz not null default now()
);
select make_append_only('backup_checks');
