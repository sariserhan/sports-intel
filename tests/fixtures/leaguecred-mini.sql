-- The parts of LeagueCred's real schema the contract reads, plus private tables
-- it must never expose. Column names copied from src/db/schema.ts.
create table countries (id uuid primary key default gen_random_uuid(), name text not null);
create table leagues (id uuid primary key default gen_random_uuid(), provider text not null, provider_external_id text not null, country_id uuid not null references countries(id), name text not null, slug text not null unique, short_name text not null, region text not null, sport text not null default 'football', logo_url text, enabled boolean not null default true, priority integer not null default 0, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table seasons (id uuid primary key default gen_random_uuid(), league_id uuid not null references leagues(id), provider_season text not null, name text not null, start_date date not null, end_date date not null, is_current boolean not null default false, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table teams (id uuid primary key default gen_random_uuid(), provider text not null, provider_external_id text not null, name text not null, slug text not null unique, short_name text not null, logo_url text, country_id uuid references countries(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table team_provider_aliases (id uuid primary key default gen_random_uuid(), provider text not null, provider_external_id text not null, team_id uuid not null references teams(id), source_name text not null, updated_at timestamptz not null default now());
create table league_team_memberships (id uuid primary key default gen_random_uuid(), league_id uuid not null references leagues(id), season_id uuid not null references seasons(id), team_id uuid not null references teams(id), source_provider text not null, source_scope text not null, updated_at timestamptz not null default now());
create type fixture_status as enum ('scheduled', 'live', 'finished', 'postponed', 'cancelled', 'abandoned', 'suspended', 'unknown');
create table fixtures (id uuid primary key default gen_random_uuid(), provider text not null, provider_external_id text not null, league_id uuid not null references leagues(id), season_id uuid not null references seasons(id), home_team_id uuid not null references teams(id), away_team_id uuid not null references teams(id), kickoff_at timestamptz not null, status fixture_status not null default 'scheduled', home_score integer, away_score integer, winner_team_id uuid references teams(id), updated_at timestamptz not null default now());
create table "user" (id text primary key, email text not null);
create table picks (id uuid primary key default gen_random_uuid(), user_id text not null references "user"(id), fixture_id uuid not null references fixtures(id));

insert into countries (id, name) values ('00000000-0000-4000-8000-000000000001', 'England');
insert into leagues (id, provider, provider_external_id, country_id, name, slug, short_name, region) values
  ('00000000-0000-4000-8000-000000000002', 'espn-web', 'eng.1', '00000000-0000-4000-8000-000000000001', 'Premier League', 'premier-league', 'PL', 'Europe');
insert into seasons (id, league_id, provider_season, name, start_date, end_date) values
  ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000002', '2025', '2025/26', '2025-08-01', '2026-05-31');
insert into teams (id, provider, provider_external_id, name, slug, short_name, country_id) values
  ('00000000-0000-4000-8000-000000000011', 'espn-web', '364', 'Liverpool', 'liverpool', 'LIV', '00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000012', 'espn-web', '349', 'Bournemouth', 'bournemouth', 'BOU', '00000000-0000-4000-8000-000000000001');
insert into team_provider_aliases (provider, provider_external_id, team_id, source_name) values
  ('espn-web', '349', '00000000-0000-4000-8000-000000000012', 'AFC Bournemouth');
insert into league_team_memberships (league_id, season_id, team_id, source_provider, source_scope) values
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000011', 'espn-web', 'current'),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000012', 'espn-web', 'current');
insert into fixtures (id, provider, provider_external_id, league_id, season_id, home_team_id, away_team_id, kickoff_at, status, home_score, away_score) values
  ('00000000-0000-4000-8000-000000000021', 'espn-web', '1001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000012', '2026-01-16 01:00+00', 'finished', 4, 2),
  ('00000000-0000-4000-8000-000000000022', 'seed', 's1', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000011', '2026-01-10 15:00+00', 'scheduled', null, null);
insert into "user" (id, email) values ('u1', 'private@example.com');
