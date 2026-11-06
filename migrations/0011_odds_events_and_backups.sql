-- A provider's event is matched to a fixture later, so what it said is kept as stated.
alter table odds_snapshots
  add column home_raw text,
  add column away_raw text,
  add column commence_time timestamptz,
  add column competition_code text;
