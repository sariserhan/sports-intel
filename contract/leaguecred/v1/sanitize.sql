-- Empties every table the contract does not need, for use on a Neon branch.
-- Member, pick, session and settlement rows stop existing on the branch, so a
-- mistake in the contract could not expose them.
--
-- NEVER run this on production. It is destructive. Use scripts/sanitize-branch.sh,
-- which refuses a production endpoint.
begin;

do $$
declare
  keep constant text[] := array['countries', 'leagues', 'seasons', 'teams', 'team_provider_aliases',
    'league_team_memberships', 'matchweeks', 'fixtures'];
  target record;
begin
  if current_setting('intel.branch_confirmed', true) is distinct from 'yes' then
    raise exception 'refusing to run: use scripts/sanitize-branch.sh';
  end if;
  for target in
    select tablename from pg_tables where schemaname = 'public' and tablename <> all (keep)
  loop
    execute format('truncate table public.%I cascade', target.tablename);
  end loop;
end $$;

commit;
