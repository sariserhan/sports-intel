-- Bets the owner placed at a sportsbook (BetMGM) or traded on an exchange (Kalshi, Polymarket),
-- typed on the Build a slip tab at the price shown there, so research/clv.py can score them against
-- the closing price and the My bets tab can show them. Rows are kept as
-- entered: a bet placed is a fact, so a correction is a new row, never an edit.
--
-- LeagueCred's login may add a bet and do nothing else here: it cannot read, change or delete
-- one. The rest of its rights are unchanged (0016: read dashboard_snapshots).
create table placed_bets (
  id bigint generated always as identity primary key,
  placed_at timestamptz not null default now(),
  book text not null check (book in ('betmgm', 'kalshi', 'polymarket', 'draftkings', 'other')),
  -- A sportsbook's price for the whole slip as shown (American, e.g. +950) and in decimal. An
  -- exchange has no slip: each leg is a trade of its own.
  slip_american text check (slip_american is null or slip_american ~ '^([+-][0-9]{3,6}|EVEN)$'),
  slip_price numeric check (slip_price is null or slip_price > 1),
  stake numeric check (stake is null or stake > 0),
  -- One object per leg: the game and market; shown (the price as typed: +120 or 72¢); price (its
  -- decimal); net (the decimal after an exchange's fee); and the DraftKings price and chance beside it.
  legs jsonb not null check (jsonb_typeof(legs) = 'array' and jsonb_array_length(legs) between 1 and 40),
  check (book not in ('kalshi', 'polymarket') or (slip_american is null and slip_price is null))
);
select make_append_only('placed_bets');
grant insert on placed_bets to leaguecred_viewer;
