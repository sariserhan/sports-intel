-- An operational pause, kept apart from the registered rules. The rules do not
-- change; this records when decisions were stopped, and why.
create table paper_study_status (
  id bigint generated always as identity primary key,
  study_id text not null,
  status text not null check (status in ('active', 'paused')),
  reason text not null,
  recorded_at timestamptz not null default now()
);
select make_append_only('paper_study_status');

create function paper_study_is_paused(p_study text) returns boolean language sql stable as $$
  select coalesce((select status = 'paused' from paper_study_status where study_id = p_study order by recorded_at desc, id desc limit 1), false)
$$;

-- Enforced here as well as in the code, so a stale workflow cannot place a bet.
create function refuse_paused_decision() returns trigger language plpgsql as $$
begin
  if paper_study_is_paused(new.study_id) then
    raise exception 'study % is paused: no new decisions', new.study_id using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger refuse_paused_decision before insert on paper_decisions
  for each row execute function refuse_paused_decision();
