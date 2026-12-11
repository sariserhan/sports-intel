-- The owner's choice (11 Dec): delete what the database does not need, rather than archive it.
--
-- 1. Once: the stored prices that only repeat the one before for the same game, book, market,
--    selection and line (same price, kickoff and names). Since 0023 such repeats are no longer
--    written, and odds_event_runs says which books quoted at each run, so every price at every run
--    still reads the same (checked on the live data: the identical 30,735 benchmark prices).
--    Prices observed before 7 Nov stay: verify:ledger fingerprints them (src/audit/ledger.ts).
--
-- 2. From now on: a downloaded file's contents may be emptied once nobody has fetched it for 14
--    days. Its record stays (name, size, sha256, when it was fetched), as do the rows read from it.
--    The Odds API's files are always kept: the paper study's audit rebuilds its decisions from them.
--    An emptied file may be filled in again only with the same bytes, checked against sha256.
alter table odds_snapshots disable trigger append_only_row;
delete from odds_snapshots o using (
  select id, decimal_odds, commence_time, home_raw, away_raw, observed_at,
    lag(decimal_odds) over w as prev_odds, lag(commence_time) over w as prev_commence,
    lag(home_raw) over w as prev_home, lag(away_raw) over w as prev_away, row_number() over w as n
  from odds_snapshots
  window w as (partition by source_id, fixture_natural_key, bookmaker, market, selection, line order by known_at, observed_at, id)
) r
where o.id = r.id and r.n > 1 and r.observed_at >= '2026-11-07T00:00:00Z'
  and r.decimal_odds = r.prev_odds and r.commence_time is not distinct from r.prev_commence
  and r.home_raw is not distinct from r.prev_home and r.away_raw is not distinct from r.prev_away;
alter table odds_snapshots enable trigger append_only_row;

alter table source_artifacts alter column body drop not null;
alter table source_artifacts add column body_emptied_at timestamptz;

create function keep_artifact_bodies_while_used() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE'
    and (to_jsonb(new) - 'body' - 'body_encoding' - 'body_emptied_at') = (to_jsonb(old) - 'body' - 'body_encoding' - 'body_emptied_at') then
    -- Emptying: an unaudited source's file nobody has fetched for 14 days.
    if new.body is null and new.body_encoding is null and new.body_emptied_at is not null and old.body is not null
      and old.source_id not in ('the-odds-api-free', 'the-odds-api-scores')
      and old.first_fetched_at < now() - interval '14 days'
      and not exists (select 1 from artifact_observations o where o.artifact_id = old.id and o.observed_at >= now() - interval '14 days') then
      return new;
    end if;
    -- Filling in again: the very bytes that were stored, as fetched.
    if old.body is null and new.body is not null and new.body_encoding is null and new.body_emptied_at is null
      and encode(sha256(new.body), 'hex') = old.sha256 then
      return new;
    end if;
  end if;
  raise exception '% is append-only: % rejected', tg_table_name, tg_op
    using errcode = 'restrict_violation';
end $$;

drop trigger append_only_row on source_artifacts;
create trigger append_only_row before update or delete on source_artifacts
  for each row execute function keep_artifact_bodies_while_used();
