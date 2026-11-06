-- Redistribution is its own permission: being allowed to use data is not being
-- allowed to hand it to someone else.
alter table source_versions
  add column redistribution_use text not null default 'unverified'
    check (redistribution_use in ('permitted', 'prohibited', 'unverified')),
  add column results_role text not null default 'primary'
    check (results_role in ('primary', 'cross_check', 'none')),
  add constraint redistribution_requires_clearance check (
    redistribution_use <> 'permitted' or (terms_status in ('verified', 'not_applicable') and third_party_rights in ('none_known', 'cleared'))
  );

create or replace view current_sources as
  select distinct on (source_id) * from source_versions order by source_id, version desc;

create or replace function source_allows(p_source text, p_purpose text) returns boolean language sql stable as $$
  select coalesce((
    select case p_purpose
      when 'identity_join' then identity_join_use = 'permitted'
      when 'research' then research_use = 'permitted'
      when 'ml_training' then ml_use = 'permitted'
      when 'commercial' then commercial_use = 'permitted'
      when 'redistribution' then redistribution_use = 'permitted'
      else false end
    from current_sources where source_id = p_source
  ), false)
$$;

-- A second source for the same match is for checking, not for counting: if it
-- reached training, those matches would be weighted twice.
create or replace function usable_results(as_of timestamptz, purpose text) returns setof fixture_snapshots
language sql stable rows 50000 as $$
  select f.* from fixtures_as_of(as_of) f
  where source_allows(f.rights_source_id, purpose)
    and (select results_role from current_sources s where s.source_id = f.source_id) = 'primary'
    and f.status = 'finished'
    and not f.quality_flags && array['date_outside_season', 'conflicting_duplicate']::text[]
$$;

-- Backfilled rows carry recent commit dates, so known_at cannot say when a 2015
-- result became knowable. Policy v1: two full UTC days after the match date. That
-- covers every timezone and a late finish, and errs towards using less.
create function result_available_at(f fixture_snapshots) returns timestamptz language sql immutable as $$
  select (coalesce((f.kickoff_utc at time zone 'UTC')::date, f.kickoff_local_date)::timestamp + interval '2 days') at time zone 'UTC'
$$;

-- The two evaluation modes.
--   prospective: only what this system had actually recorded by as_of.
--   historical_replay: results by match date, using the latest recorded version.
create function training_results(as_of timestamptz, purpose text, mode text) returns setof fixture_snapshots
language plpgsql stable rows 50000 as $$
begin
  if mode = 'prospective' then
    return query select * from usable_results(as_of, purpose);
  elsif mode = 'historical_replay' then
    return query select * from usable_results('infinity', purpose) f where result_available_at(f) <= as_of;
  else
    raise exception 'unknown evaluation mode: %', mode using errcode = 'invalid_parameter_value';
  end if;
end $$;

create or replace function validate_prediction() returns trigger language plpgsql as $$
declare
  total numeric;
  leaked integer;
  target fixture_snapshots;
  target_day date;
begin
  select sum(value::numeric) into total from jsonb_each_text(new.probabilities);
  if total is null or abs(total - 1) > 0.000001 then
    raise exception 'prediction probabilities must sum to 1, got %', total using errcode = 'check_violation';
  end if;

  select * into target from fixture_snapshots
    where source_id = new.fixture_source_id and natural_key = new.fixture_natural_key
    order by known_at desc limit 1;
  target_day := coalesce((target.kickoff_utc at time zone 'UTC')::date, target.kickoff_local_date);

  if new.evaluation_kind = 'forward_shadow' then
    -- A live prediction is judged on what this system really held at the time.
    select count(*) into leaked from fixture_snapshots
      where id = any(new.input_snapshot_ids) and known_at > new.feature_cutoff_at;
    if target_day is not null and new.predicted_at >= target_day::timestamptz then
      raise exception 'a forward prediction must be recorded before match day' using errcode = 'check_violation';
    end if;
  else
    -- A backtest asks when a result could have been known, not when we fetched it.
    select count(*) into leaked from fixture_snapshots f
      where f.id = any(new.input_snapshot_ids)
        and (case when target_day is null then f.known_at else result_available_at(f) end) > new.feature_cutoff_at;
  end if;
  if leaked > 0 then
    raise exception 'prediction uses % input(s) known after its feature cutoff', leaked using errcode = 'check_violation';
  end if;

  if target_day is not null and new.feature_cutoff_at >= target_day::timestamptz then
    raise exception 'feature cutoff must precede the predicted match' using errcode = 'check_violation';
  end if;
  if exists (select 1 from fixture_snapshots where id = any(new.input_snapshot_ids)
             and source_id = new.fixture_source_id and natural_key = new.fixture_natural_key and ft_home is not null) then
    raise exception 'prediction uses the result of its own match' using errcode = 'check_violation';
  end if;
  return new;
end $$;

-- Reads for anything outside ingestion go through this role, which can reach
-- rights-filtered functions and nothing else.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'intel_consumer') then
    create role intel_consumer nologin;
  end if;
end $$;

alter function usable_results(timestamptz, text) security definer set search_path = public;
alter function training_results(timestamptz, text, text) security definer set search_path = public;
revoke all on function usable_results(timestamptz, text) from public;
revoke all on function training_results(timestamptz, text, text) from public;
grant execute on function usable_results(timestamptz, text) to intel_consumer;
grant execute on function training_results(timestamptz, text, text) to intel_consumer;
