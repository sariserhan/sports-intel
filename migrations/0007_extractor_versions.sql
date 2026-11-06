-- A new extractor adds rows beside the old ones. This records which one is live,
-- so a reader never sees two generations of the same claim.
create table extractor_versions (
  version text primary key,
  activated_at timestamptz not null default now()
);
select make_append_only('extractor_versions');

create function current_extractor() returns text language sql stable as $$
  select version from extractor_versions order by activated_at desc limit 1
$$;

create or replace function usable_news_events(as_of timestamptz, purpose text, mode text) returns setof news_events
language plpgsql stable security definer set search_path = public rows 5000 as $$
begin
  if mode not in ('prospective', 'historical_replay') then
    raise exception 'unknown evaluation mode: %', mode using errcode = 'invalid_parameter_value';
  end if;
  return query select * from news_events e
    where e.extractor_version = current_extractor()
      and source_allows(e.rights_source_id, purpose)
      and (case when mode = 'prospective' then e.first_observed_at else e.known_at end) <= as_of;
end $$;
