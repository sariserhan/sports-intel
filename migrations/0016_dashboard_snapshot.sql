-- The private dashboard, rendered by each daily run, so LeagueCred's admin page can
-- show it without reaching any research table. A run adds a row and the newest
-- is shown. Postgres compresses the page, at roughly 10 MB a year.
create table dashboard_snapshots (
  id bigint generated always as identity primary key,
  html text not null,
  built_at timestamptz not null default now()
);
select make_append_only('dashboard_snapshots');
create index dashboard_snapshots_newest on dashboard_snapshots (built_at desc);

-- One login for LeagueCred, able to read this table and nothing more. It is
-- created without a password; logging in needs one set by hand, outside migrations.
do $$
begin
  if not exists (select from pg_roles where rolname = 'leaguecred_viewer') then
    create role leaguecred_viewer nologin;
  end if;
end $$;
grant usage on schema public to leaguecred_viewer;
grant select on dashboard_snapshots to leaguecred_viewer;
