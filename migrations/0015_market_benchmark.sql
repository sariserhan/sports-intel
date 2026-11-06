-- A forecasting study, registered with a hash before any of its data exists.
-- Weights are frozen once, in the open, and only matches after that can test them.
create table forecast_studies (
  id text primary key,
  protocol jsonb not null,
  protocol_hash text not null,
  code_ref text not null,
  registered_at timestamptz not null default now()
);
select make_append_only('forecast_studies');

create table forecast_study_freezes (
  study_id text primary key references forecast_studies (id),
  config jsonb not null,
  config_hash text not null,
  fit_matches integer not null,
  validation_matches integer not null,
  frozen_at timestamptz not null default now()
);
select make_append_only('forecast_study_freezes');
