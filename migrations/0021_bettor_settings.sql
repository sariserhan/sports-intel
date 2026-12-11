-- The Results tab's paper bettors' two rules the owner may change from the admin page: the smallest
-- stake and the smallest payout a ticket may have. The newest row is in force; a change is a new
-- row, so the history of the rules stays. The daily run exports the newest before the bettors bet
-- (src/dashboard/bettors.ts exportBettorSettings).
--
-- LeagueCred's login may add a row and do nothing else here, as with placed_bets (0020).
create table bettor_settings (
  id bigint generated always as identity primary key,
  set_at timestamptz not null default now(),
  min_stake numeric not null check (min_stake >= 1 and min_stake <= 100),
  min_payout numeric not null check (min_payout >= 1.01 and min_payout <= 100)
);
select make_append_only('bettor_settings');
grant insert on bettor_settings to leaguecred_viewer;
