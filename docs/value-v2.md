# Value V2

Sports Intel publishes an optional experimental comparison for ScoreVane’s Value page. Existing Pinnacle selections, the slip engine, V4 and V5 continue independently. No account, order placement or additional paid odds request is involved.

## Inputs

The daily and midday publishers read the weekly board, books, exchanges and validated model snapshots. Soccer uses a three-way regulation winner market. US sports use two-way moneylines. A sportsbook and Pinnacle must have actual timestamped prices. Estimated lines and untimed fallback prices are excluded.

The existing US and EU collection can provide Betfair back and lay quotes. The parser also accepts Matchbook and Smarkets. To add a licensed UK snapshot, set `VALUE_V2_UK_FILE` in the Sports Intel publisher environment to a private path containing a [The Odds API v4 odds array](https://the-odds-api.com/liveapi/guides/v4/). Include `home_team`, `away_team`, `commence_time`, and `bookmakers` with `key`, `last_update`, and complete decimal `h2h` and `h2h_lay` markets for the same fixture. Keep that file outside source control. The scheduled workflows do not acquire UK data. Regional duplicates of Betfair count once.

## Method

- Start with the best eligible sportsbook price for a winner outcome with a 2–25% estimated edge against Pinnacle. Use the same power margin removal as the board. Edge is decimal price times probability minus one.
- Exchange probabilities use the midpoint of the bid and ask. For decimal back and lay quotes the interval runs from inverse lay odds to inverse back odds. Reject incomplete or crossed markets, spreads above four percentage points, and midpoint sums outside 0.95–1.05. Normalize each complete market, then average venues equally. Back and lay updates must be within five minutes of each other.
- Kalshi uses the smaller displayed size on either side when both sizes are available. Require ten contracts per side when reported. Missing sizes permit a spread-only comparison. This cannot establish execution at a given stake. Exchanges are references only, so the simulation assumes no exchange trades or fees.
- Require the same ESPN ID and kickoff for model votes. Exclude held-back V4 and abstaining V5 predictions. Expire comparisons at kickoff or six hours after the oldest included observation, whichever comes first.
- Each vote checks the same 2% edge threshold. A negative vote means mixed evidence. Supported requires exchange consensus and at least one model with no negative vote or V5 abstention. Strong additionally requires both models, at least two venues all voting yes, and some verified depth. Other cases are limited. These thresholds are experimental and do not imply calibrated confidence.

## Distribution and scoring

The optional `meta.valueV2` pointer references version 1 of `data:value-v2` for the exact publication. Only categorical signals, identifiers, timestamps and aggregate historical metrics cross that boundary. ScoreVane joins each signal to the selected sportsbook and existing board. Neither raw exchange quotes nor private model details are included.

After successful publication, the first observation per competition, event and side is retained in `research/out/value_v2_log.json`. The daily and midday workflows share this cache. Cache eviction can limit historical coverage. No older result is retrospectively labeled with new model votes.

Run `python research/value_v2.py --no-fetch` to replay against the local closing cache. Omit the flag to refresh missing final results through the existing ESPN reader. The next publication includes aggregate results from `research/out/value_v2_record.json`. Each settled selection risks one simulated unit. Pushes and unresolved results are excluded from ROI. CLV uses the logged price times DraftKings’ margin-free closing probability minus one, with its own sample count. The baseline, supported-or-strong and strong-only groups overlap. Sample selection, limited coverage and price movement can bias comparisons.
