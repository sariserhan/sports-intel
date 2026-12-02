-- Bets the owner placed at their own bookmaker, typed on the Build a slip tab at the price the
-- bookmaker showed, so research/clv.py can score them against the closing price. Rows are kept as
-- entered: a bet placed is a fact, so a correction is a new row, never an edit.
--
-- LeagueCred's login may add a bet and do nothing else here: it cannot read, change or delete
-- one. The rest of its rights are unchanged (0016: read dashboard_snapshots).
create table placed_bets (
  id bigint generated always as identity primary key,
  placed_at timestamptz not null default now(),
  book text not null check (book in ('betmgm', 'draftkings', 'other')),
  -- The bookmaker's price for the whole slip as shown (American, e.g. +950) and in decimal.
  slip_american text check (slip_american is null or slip_american ~ '^([+-][0-9]{3,6}|EVEN)$'),
  slip_price numeric check (slip_price is null or slip_price > 1),
  stake numeric check (stake is null or stake > 0),
  -- One object per leg: the game, the market, the price typed and the DraftKings price beside it.
  legs jsonb not null check (jsonb_typeof(legs) = 'array' and jsonb_array_length(legs) between 1 and 40)
);
select make_append_only('placed_bets');
grant insert on placed_bets to leaguecred_viewer;
