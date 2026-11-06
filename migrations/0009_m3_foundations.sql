-- Each re-read of a licence, kept, so "was this still true then?" has an answer.
create table license_checks (
  id bigint generated always as identity primary key,
  source_id text not null,
  url text not null,
  phrases_hash text not null,
  passed boolean not null,
  missing text[] not null default '{}',
  error text,
  checked_at timestamptz not null default now()
);
select make_append_only('license_checks');

-- Availability, kept apart from rumour. A rumoured or disputed claim never appears
-- here, however often it is repeated.
create function usable_availability_claims(as_of timestamptz, purpose text, mode text) returns setof news_events
language sql stable security definer set search_path = public rows 1000 as $$
  select * from usable_news_events(as_of, purpose, mode) e
  where e.category in ('injury', 'recovery', 'suspension', 'confirmed_lineup')
    and e.certainty in ('confirmed', 'reported')
$$;
revoke all on function usable_availability_claims(timestamptz, text, text) from public;
grant execute on function usable_availability_claims(timestamptz, text, text) to intel_consumer;

-- A model version is immutable: same id, same code, config, and training cutoff.
create table model_versions (
  id uuid primary key default gen_random_uuid(),
  model_id text not null,
  model_version text not null,
  code_ref text not null,
  config jsonb not null,
  config_hash text not null,
  training_cutoff_at timestamptz,
  registered_at timestamptz not null default now(),
  unique (model_id, model_version, config_hash)
);
select make_append_only('model_versions');

create table evaluation_runs (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('development', 'holdout', 'forward')),
  code_ref text not null,
  config_hash text not null,
  results jsonb not null,
  matches integer not null,
  recorded_at timestamptz not null default now()
);
select make_append_only('evaluation_runs');

-- The holdout is sealed. Reading it needs a frozen config, and that config can
-- open it only once, so it cannot be peeked at and quietly retuned.
create table holdout_access (
  id bigint generated always as identity primary key,
  config_hash text not null unique,
  code_ref text not null,
  purpose text not null,
  opened_at timestamptz not null default now()
);
select make_append_only('holdout_access');

-- Registered models get the strict rule M2 deferred: the target must be a real
-- fixture. Unregistered rows keep the original checks.
alter table prediction_records add column model_version_ref uuid references model_versions (id);
alter table prediction_records add column target_date date;

create function require_known_fixture() returns trigger language plpgsql as $$
begin
  if new.model_version_ref is not null and not exists (
    select 1 from fixture_snapshots where source_id = new.fixture_source_id and natural_key = new.fixture_natural_key
  ) then
    raise exception 'a registered model cannot predict an unknown fixture' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger require_known_fixture before insert on prediction_records
  for each row execute function require_known_fixture();

-- One live prediction per model, match, and market. The first stands.
create unique index prediction_records_forward_unique
  on prediction_records (model_version_ref, fixture_source_id, fixture_natural_key, market)
  where evaluation_kind = 'forward_shadow';
