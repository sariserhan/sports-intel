-- The public site (ScoreVane, scorevane.com) shows the research tabs drawn by each run. A run adds one
-- row per part (a tab's HTML, the shared style, the shared scripts, a small meta record), gzipped and
-- all with the same built_at, and the site shows the newest complete run. Like dashboard_snapshots
-- (0022), rows older than 2 days may be deleted, and publishing deletes them, so the table stays at
-- a few MB; everything else is append-only.
create table site_sections (
  id bigint generated always as identity primary key,
  kind text not null check (kind ~ '^[a-z0-9:_-]{1,40}$'),
  body_gz bytea not null,
  bytes integer not null check (bytes >= 0),
  built_at timestamptz not null default now(),
  unique (kind, built_at)
);
select make_append_only('site_sections');
create index site_sections_newest on site_sections (kind, built_at desc);

create function keep_recent_site_sections() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and old.built_at < now() - interval '2 days' then
    return old;
  end if;
  raise exception '% is append-only: % rejected', tg_table_name, tg_op
    using errcode = 'restrict_violation';
end $$;

drop trigger append_only_row on site_sections;
create trigger append_only_row before update or delete on site_sections
  for each row execute function keep_recent_site_sections();

-- One login for ScoreVane, able to read this table and nothing more. It is created without a
-- password; logging in needs one set by hand, outside migrations (ALTER ROLE ... LOGIN PASSWORD).
do $$
begin
  if not exists (select from pg_roles where rolname = 'scorevane_viewer') then
    create role scorevane_viewer nologin;
  end if;
end $$;
grant usage on schema public to scorevane_viewer;
grant select on site_sections to scorevane_viewer;
