-- A study is registered once, with a hash of its rules, before any of its matches
-- are decided. A changed rule is a new study, never an edit.
create table paper_studies (
  id text primary key,
  protocol jsonb not null,
  protocol_hash text not null,
  code_ref text not null,
  registered_at timestamptz not null default now()
);
select make_append_only('paper_studies');

-- How a provider's event maps to a fixture. Ambiguous and unmatched are outcomes.
create table odds_event_links (
  id bigint generated always as identity primary key,
  provider_event_id text not null,
  competition_code text not null,
  state text not null check (state in ('matched', 'ambiguous', 'unmatched')),
  fixture_source_id text,
  fixture_natural_key text,
  home_raw text not null,
  away_raw text not null,
  commence_time timestamptz not null,
  detail jsonb not null default '{}',
  asserted_at timestamptz not null default now(),
  constraint matched_has_fixture check ((state = 'matched') = (fixture_natural_key is not null))
);
create index odds_event_links_idx on odds_event_links (provider_event_id, asserted_at desc);
select make_append_only('odds_event_links');

create view current_odds_links as
  select distinct on (provider_event_id) * from odds_event_links order by provider_event_id, asserted_at desc, id desc;

-- One decision per match, and "no bet" is a decision. Only a 'bet' row is a paper bet.
create table paper_decisions (
  id uuid primary key default gen_random_uuid(),
  study_id text not null references paper_studies (id),
  fixture_source_id text not null,
  fixture_natural_key text not null,
  competition_code text not null,
  prediction_id uuid not null references prediction_records (id),
  decision text not null check (decision in ('bet', 'no_edge', 'insufficient_books')),
  selection text check (selection in ('home', 'draw', 'away')),
  decimal_odds numeric(10, 4),
  model_probability numeric,
  consensus_probability numeric,
  advantage numeric,
  expected_value numeric,
  stake numeric,
  commence_time timestamptz not null,
  odds_observed_at timestamptz not null,
  detail jsonb not null,
  decided_at timestamptz not null default now(),
  unique (study_id, fixture_source_id, fixture_natural_key),
  constraint bet_is_complete check (decision <> 'bet' or (selection is not null and decimal_odds > 1 and stake = 10)),
  constraint no_bet_has_no_stake check (decision = 'bet' or stake is null)
);
select make_append_only('paper_decisions');

-- The rules a database can hold itself to, so a bad run cannot place a late bet.
create function validate_paper_decision() returns trigger language plpgsql as $$
declare
  registered timestamptz;
  forecast timestamptz;
begin
  select registered_at into registered from paper_studies where id = new.study_id;
  select predicted_at into forecast from prediction_records where id = new.prediction_id;
  if new.commence_time <= registered then
    raise exception 'match began before the study was registered' using errcode = 'check_violation';
  end if;
  if new.decided_at >= new.commence_time or new.odds_observed_at >= new.commence_time then
    raise exception 'a decision needs a price observed before kickoff' using errcode = 'check_violation';
  end if;
  if new.odds_observed_at < registered then
    raise exception 'a price observed before registration cannot be used' using errcode = 'check_violation';
  end if;
  if forecast >= new.commence_time then
    raise exception 'the forecast must precede kickoff' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger validate_paper_decision before insert on paper_decisions
  for each row execute function validate_paper_decision();

create table paper_settlements (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null unique references paper_decisions (id),
  ft_home integer not null check (ft_home >= 0),
  ft_away integer not null check (ft_away >= 0),
  outcome text not null,
  won boolean not null,
  profit numeric not null,
  result_source_id text not null,
  settled_at timestamptz not null default now()
);
select make_append_only('paper_settlements');

-- A dispute settled by evidence, with the evidence kept.
create table result_resolutions (
  id bigint generated always as identity primary key,
  competition_code text not null,
  season_label text not null,
  home_key text not null,
  away_key text not null,
  ft_home integer not null,
  ft_away integer not null,
  rejected_source text not null,
  evidence jsonb not null,
  resolved_at timestamptz not null default now(),
  unique (competition_code, season_label, home_key, away_key)
);
select make_append_only('result_resolutions');

-- Egress is a hard Neon limit, and going over it suspends the database.
create table transfer_log (
  id bigint generated always as identity primary key,
  kind text not null,
  bytes bigint not null,
  recorded_at timestamptz not null default now()
);
select make_append_only('transfer_log');
