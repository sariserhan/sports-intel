-- What the system consumes. Free tiers fail by refusing writes, so this has to be
-- watched from inside, before a limit is reached.
create table usage_snapshots (
  id bigint generated always as identity primary key,
  taken_at timestamptz not null default now(),
  database_bytes bigint not null,
  artifact_bytes bigint not null,
  table_bytes jsonb not null,
  table_rows jsonb not null,
  requests_24h integer not null,
  downloaded_bytes_24h bigint not null,
  run_seconds_24h numeric not null,
  cost_usd_total numeric not null check (cost_usd_total = 0)
);
select make_append_only('usage_snapshots');
