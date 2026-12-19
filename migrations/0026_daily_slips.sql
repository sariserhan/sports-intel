-- Freeze each day's decision independently of the short-lived site snapshots.
create table daily_slips (
  day date primary key,
  decision jsonb not null check (jsonb_typeof(decision) = 'object'),
  recorded_at timestamptz not null default now()
);
select make_append_only('daily_slips');
