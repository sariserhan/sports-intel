-- Each publish adds a copy of the page (about 0.65 MB gzipped, up to six a day) and only the
-- newest is ever shown, so copies would grow by about 1.4 GB a year, past Neon's free storage.
-- Copies older than 14 days may now be deleted, and publishing deletes them. Everything else
-- stays append-only: no edit, no truncate, and no delete of a copy from the last 14 days.
create function keep_recent_dashboard_snapshots() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and old.built_at < now() - interval '14 days' then
    return old;
  end if;
  raise exception '% is append-only: % rejected', tg_table_name, tg_op
    using errcode = 'restrict_violation';
end $$;

drop trigger append_only_row on dashboard_snapshots;
create trigger append_only_row before update or delete on dashboard_snapshots
  for each row execute function keep_recent_dashboard_snapshots();
