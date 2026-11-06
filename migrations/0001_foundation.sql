-- Every evidence table here is append-only. A correction is a new row with a
-- later known_at, never an edit, so "what did we know at time T" stays answerable.

create function reject_mutation() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only: % rejected', tg_table_name, tg_op
    using errcode = 'restrict_violation';
end $$;

create function make_append_only(target regclass) returns void language plpgsql as $$
begin
  execute format('create trigger %I before update or delete on %s for each row execute function reject_mutation()',
    'append_only_row', target);
  execute format('create trigger %I before truncate on %s for each statement execute function reject_mutation()',
    'append_only_truncate', target);
end $$;

-- Source registry. A definition change is a new version; old versions keep
-- explaining why past data was collected.
create table source_versions (
  source_id text not null,
  version integer not null,
  definition_hash text not null,
  provider text not null,
  kind text not null check (kind in ('open_dataset', 'first_party_contract', 'rights_only')),
  collection text not null check (collection in ('enabled', 'blocked')),
  license_name text,
  license_url text,
  terms_url text,
  terms_status text not null check (terms_status in ('verified', 'unverified', 'unreachable', 'not_applicable')),
  terms_checked_on date,
  evidence text not null,
  identity_join_use text not null check (identity_join_use in ('permitted', 'prohibited', 'unverified')),
  research_use text not null check (research_use in ('permitted', 'prohibited', 'unverified')),
  ml_use text not null check (ml_use in ('permitted', 'prohibited', 'unverified')),
  commercial_use text not null check (commercial_use in ('permitted', 'prohibited', 'unverified')),
  third_party_rights text not null check (third_party_rights in ('none_known', 'review_required', 'cleared')),
  endpoints jsonb not null,
  allowed_hosts text[] not null,
  supported_leagues jsonb not null,
  freshness_sla_hours integer,
  quota jsonb not null,
  cost_usd_per_request numeric(10, 6) not null,
  requires_api_key boolean not null,
  notes text not null,
  registered_at timestamptz not null default now(),
  primary key (source_id, version),
  -- A permission cannot exist without the evidence that grants it. These make
  -- "commercial use allowed on an unverified source" unrepresentable.
  constraint research_requires_verified_terms check (research_use <> 'permitted' or terms_status in ('verified', 'not_applicable')),
  constraint ml_requires_verified_terms check (ml_use <> 'permitted' or terms_status in ('verified', 'not_applicable')),
  constraint commercial_requires_clearance check (
    commercial_use <> 'permitted' or (terms_status in ('verified', 'not_applicable') and third_party_rights in ('none_known', 'cleared'))
  ),
  -- The hard zero-paid-API limit: nothing that costs money can be switched on.
  constraint collection_is_free check (collection <> 'enabled' or cost_usd_per_request = 0),
  constraint open_collection_is_keyless check (collection <> 'enabled' or kind = 'first_party_contract' or not requires_api_key)
);
select make_append_only('source_versions');

create view current_sources as
  select distinct on (source_id) * from source_versions order by source_id, version desc;

create function source_allows(p_source text, p_purpose text) returns boolean language sql stable as $$
  select coalesce((
    select case p_purpose
      when 'identity_join' then identity_join_use = 'permitted'
      when 'research' then research_use = 'permitted'
      when 'ml_training' then ml_use = 'permitted'
      when 'commercial' then commercial_use = 'permitted'
      else false end
    from current_sources where source_id = p_source
  ), false)
$$;

create function require_collectable_source() returns trigger language plpgsql as $$
declare
  state text;
begin
  select collection into state from current_sources where source_id = new.source_id;
  if state is distinct from 'enabled' then
    raise exception 'source % is not enabled for collection (state: %)', new.source_id, coalesce(state, 'unregistered')
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create function require_rights_source() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from current_sources where source_id = new.rights_source_id) then
    raise exception 'rights source % is not registered', new.rights_source_id using errcode = 'check_violation';
  end if;
  return new;
end $$;

create function guard_evidence(target regclass) returns void language plpgsql as $$
begin
  execute format('create trigger %I before insert on %s for each row execute function require_collectable_source()',
    'guard_source', target);
  execute format('create trigger %I before insert on %s for each row execute function require_rights_source()',
    'guard_rights', target);
end $$;

-- Runs, requests, monitoring.
create table ingest_runs (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  job text not null,
  pinned_ref text,
  parser_version text not null,
  started_at timestamptz not null default now()
);
select make_append_only('ingest_runs');

create table ingest_run_outcomes (
  run_id uuid primary key references ingest_runs (id),
  status text not null check (status in ('succeeded', 'partial', 'failed')),
  counts jsonb not null,
  error text,
  finished_at timestamptz not null default now()
);
select make_append_only('ingest_run_outcomes');

create table request_ledger (
  id bigint generated always as identity primary key,
  run_id uuid references ingest_runs (id),
  source_id text not null,
  url text not null,
  host text not null,
  attempt integer not null,
  http_status integer,
  outcome text not null,
  bytes integer not null default 0,
  cost_usd numeric(10, 6) not null default 0 check (cost_usd = 0),
  requested_at timestamptz not null default now()
);
create index request_ledger_source_time_idx on request_ledger (source_id, requested_at);
select make_append_only('request_ledger');
create trigger guard_source before insert on request_ledger for each row execute function require_collectable_source();

-- Raw bytes, content-addressed, so every parse can be replayed.
create table source_artifacts (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  logical_path text not null,
  sha256 text not null,
  upstream_content_id text,
  byte_size integer not null,
  content_type text,
  body bytea not null,
  first_run_id uuid not null references ingest_runs (id),
  first_fetched_at timestamptz not null default now(),
  unique (source_id, logical_path, sha256)
);
create index source_artifacts_upstream_idx on source_artifacts (source_id, logical_path, upstream_content_id);
select make_append_only('source_artifacts');
create trigger guard_source before insert on source_artifacts for each row execute function require_collectable_source();

-- The same bytes can be seen again at a later ref; that sighting is a fact too.
create table artifact_observations (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references source_artifacts (id),
  run_id uuid not null references ingest_runs (id),
  ref text not null,
  url text not null,
  source_published_at timestamptz,
  observed_at timestamptz not null default now(),
  unique (artifact_id, ref)
);
select make_append_only('artifact_observations');

create table ingest_quarantine (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references source_artifacts (id),
  parser_version text not null,
  row_index integer not null,
  reason text not null,
  raw jsonb not null,
  quarantined_at timestamptz not null default now(),
  unique (artifact_id, parser_version, row_index)
);
select make_append_only('ingest_quarantine');

-- Fixture and result observations. rights_source_id is who owns the facts,
-- which is not always who handed them to us: a LeagueCred row of ESPN origin
-- arrives from the contract but carries ESPN's rights.
create table fixture_snapshots (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  rights_source_id text not null,
  artifact_id uuid not null references source_artifacts (id),
  observation_id uuid not null references artifact_observations (id),
  parser_version text not null,
  natural_key text not null,
  content_hash text not null,
  competition_code text not null,
  season_label text not null,
  stage text,
  round text,
  home_raw text not null,
  away_raw text not null,
  home_team_ref uuid,
  away_team_ref uuid,
  kickoff_local_date date,
  kickoff_local_time time,
  -- Null unless the source states an instant. Never derived from a guess.
  kickoff_utc timestamptz,
  status text not null check (status in ('scheduled', 'live', 'finished', 'result_missing', 'postponed', 'cancelled', 'abandoned', 'awarded', 'suspended', 'unknown')),
  source_status text,
  ht_home integer check (ht_home >= 0),
  ht_away integer check (ht_away >= 0),
  ft_home integer check (ft_home >= 0),
  ft_away integer check (ft_away >= 0),
  et_home integer check (et_home >= 0),
  et_away integer check (et_away >= 0),
  pen_home integer check (pen_home >= 0),
  pen_away integer check (pen_away >= 0),
  quality_flags text[] not null default '{}',
  raw jsonb not null,
  source_published_at timestamptz,
  observed_at timestamptz not null default now(),
  -- When we could first have known this: the source's publish time, else our own.
  known_at timestamptz not null,
  unique (source_id, natural_key, content_hash, known_at)
);
create index fixture_snapshots_key_time_idx on fixture_snapshots (source_id, natural_key, known_at desc);
create index fixture_snapshots_comp_idx on fixture_snapshots (competition_code, season_label);
select make_append_only('fixture_snapshots');
select guard_evidence('fixture_snapshots');

create function fixtures_as_of(as_of timestamptz) returns setof fixture_snapshots language sql stable as $$
  select distinct on (source_id, natural_key) * from fixture_snapshots
  where known_at <= as_of
  order by source_id, natural_key, known_at desc
$$;

-- The only way results reach research, training, or a commercial surface: rows
-- whose rights source permits the purpose, with suspect results removed.
create function usable_results(as_of timestamptz, purpose text) returns setof fixture_snapshots language sql stable as $$
  select * from fixtures_as_of(as_of) f
  where source_allows(f.rights_source_id, purpose)
    and f.status = 'finished'
    and not f.quality_flags && array['date_outside_season', 'conflicting_duplicate']::text[]
$$;

-- LeagueCred identities as they stood when observed.
create table canonical_snapshots (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  rights_source_id text not null,
  artifact_id uuid not null references source_artifacts (id),
  observation_id uuid not null references artifact_observations (id),
  contract_version text not null,
  entity_type text not null check (entity_type in ('league', 'season', 'team', 'team_alias', 'membership')),
  entity_id text not null,
  content_hash text not null,
  payload jsonb not null,
  observed_at timestamptz not null default now(),
  known_at timestamptz not null,
  unique (entity_type, entity_id, content_hash, known_at)
);
create index canonical_snapshots_entity_idx on canonical_snapshots (entity_type, entity_id, known_at desc);
select make_append_only('canonical_snapshots');
select guard_evidence('canonical_snapshots');

create view current_canonical as
  select distinct on (entity_type, entity_id) * from canonical_snapshots
  order by entity_type, entity_id, known_at desc;

-- A mapping from a provider's name or id to a canonical identity. A wrong
-- mapping is corrected by a newer assertion, and the old one remains on record.
create table provider_aliases (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('league', 'team', 'player')),
  source_id text not null,
  scope text not null,
  raw_value text not null,
  state text not null check (state in ('resolved', 'ambiguous', 'unresolved')),
  canonical_ref text,
  method text not null,
  evidence jsonb not null default '{}',
  asserted_at timestamptz not null default now(),
  constraint resolved_has_target check ((state = 'resolved') = (canonical_ref is not null)),
  unique nulls not distinct (entity_type, source_id, scope, raw_value, state, canonical_ref, method)
);
select make_append_only('provider_aliases');

create view current_aliases as
  select distinct on (entity_type, source_id, scope, raw_value) * from provider_aliases
  order by entity_type, source_id, scope, raw_value, asserted_at desc, id desc;

-- Schemas M2 fills. They exist now so nothing can be stored later without a
-- source, rights owner, artifact, and timestamps. They are empty because no
-- permitted source has been integrated, and reports must say so.
create table players (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  rights_source_id text not null,
  artifact_id uuid not null references source_artifacts (id),
  external_id text not null,
  display_name text not null,
  date_of_birth date,
  content_hash text not null,
  observed_at timestamptz not null default now(),
  unique (source_id, external_id, content_hash)
);
select make_append_only('players');
select guard_evidence('players');

create table availability_events (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  rights_source_id text not null,
  artifact_id uuid not null references source_artifacts (id),
  player_id uuid not null references players (id),
  team_ref uuid,
  event_type text not null check (event_type in ('injury', 'suspension', 'illness', 'international_duty', 'return', 'other')),
  effective_from date,
  effective_to date,
  evidence_url text,
  content_hash text not null,
  source_published_at timestamptz,
  observed_at timestamptz not null default now(),
  known_at timestamptz not null,
  unique (source_id, content_hash, known_at)
);
select make_append_only('availability_events');
select guard_evidence('availability_events');

create table news_evidence (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  rights_source_id text not null,
  artifact_id uuid not null references source_artifacts (id),
  url text not null,
  publisher text,
  headline text,
  language text,
  entity_refs jsonb not null default '[]',
  content_hash text not null,
  source_published_at timestamptz,
  observed_at timestamptz not null default now(),
  known_at timestamptz not null,
  unique (source_id, url, content_hash)
);
select make_append_only('news_evidence');
select guard_evidence('news_evidence');

create table odds_snapshots (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  rights_source_id text not null,
  artifact_id uuid not null references source_artifacts (id),
  fixture_natural_key text not null,
  bookmaker text not null,
  market text not null,
  selection text not null,
  decimal_odds numeric(10, 4) not null check (decimal_odds > 1),
  quoted_at timestamptz,
  source_published_at timestamptz,
  observed_at timestamptz not null default now(),
  known_at timestamptz not null,
  content_hash text not null,
  unique (source_id, content_hash, known_at)
);
select make_append_only('odds_snapshots');
select guard_evidence('odds_snapshots');

-- A prediction is recorded before its outcome and never edited. Accuracy is
-- deliberately absent: it is computed by joining later results, not asserted.
create table prediction_records (
  id uuid primary key default gen_random_uuid(),
  fixture_source_id text not null,
  fixture_natural_key text not null,
  model_id text not null,
  model_version text not null,
  code_ref text not null,
  evaluation_kind text not null check (evaluation_kind in ('backtest', 'forward_shadow')),
  market text not null,
  probabilities jsonb not null,
  feature_cutoff_at timestamptz not null,
  input_snapshot_ids uuid[] not null,
  predicted_at timestamptz not null default now(),
  constraint cutoff_precedes_prediction check (feature_cutoff_at <= predicted_at)
);
select make_append_only('prediction_records');

create function validate_prediction() returns trigger language plpgsql as $$
declare
  total numeric;
  leaked integer;
begin
  select sum(value::numeric) into total from jsonb_each_text(new.probabilities);
  if total is null or abs(total - 1) > 0.000001 then
    raise exception 'prediction probabilities must sum to 1, got %', total using errcode = 'check_violation';
  end if;
  select count(*) into leaked from fixture_snapshots
    where id = any(new.input_snapshot_ids) and known_at > new.feature_cutoff_at;
  if leaked > 0 then
    raise exception 'prediction uses % input(s) known after its feature cutoff', leaked using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger validate_prediction before insert on prediction_records
  for each row execute function validate_prediction();
