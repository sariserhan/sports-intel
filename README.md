# Sports Intel

A sports prediction research platform, separate from LeagueCred. Daily collection uses its own sources and seed identities. A manual import can still read LeagueCred's identities through a versioned read-only contract, and shares no code or database with it.

**Status: M5.** It collects daily on GitHub Actions into Neon, records forecasts before matches are played, and runs a simulated betting study on real prices. It makes no claim about profitability. See `docs/PAPER_STUDY.md`.

[Model V3 and V3.1](docs/MODEL_V3.md) run a separate football forecast comparison alongside the published models.
[V4 and Model performance](docs/MODEL_V4.md) cover the independent football models, timed forecasts, test slips and interactive dashboard. The [ScoreVane publishing contract](docs/SCOREVANE_V4.md) describes the V4 tab, JSON and builder integration.
[V6 soccer research](docs/MODEL_V6.md) compares matchup, goal and draw forecasts with the V5 core in historical testing and with V4 on fresh matches. It runs independently of the public site.
[NFL passing forecasts](docs/NFL_PASSING.md) compare offenses with opposing pass defenses in private and track whether the matchup improves pregame Elo.

[Database recovery](docs/standby.md) covers standby verification, capacity alerts and controlled handover.

## Rules enforced in code

- **Unverified means blocked.** A permission needs evidence, and database constraints reject the rest.
- **The paid-API limit is zero.** A paid source cannot be enabled, and the ledger rejects any non-zero spend.
- **Rights follow the origin.** A LeagueCred row of ESPN origin keeps ESPN's rights.
- **Evidence is append-only.** Triggers reject update, delete, and truncate.
- **Nothing is invented.** An absent value stays null, and an unmatched name stays unresolved.
- **A rumour stays a rumour.** Only a club's own site can make a claim confirmed, and no field can hold an injury's impact.
- **Data leaves through one door.** Exports read rights-filtered functions and re-check every row.
- **Time is honest.** Backtests and live predictions have separate rules. See `docs/POINT_IN_TIME.md`.

## Run it

Needs Docker, Node 22+, and pnpm.

```sh
cp .env.example .env
pnpm install
pnpm db:up
pnpm intel migrate
pnpm intel registry:sync
pnpm intel collect                  # every daily step; safe to rerun
pnpm intel ingest:openligadb --all  # Bundesliga history, once, for cross-checks
pnpm intel replay:verify
pnpm intel report
pnpm intel status                   # exits 1 when a source is stale or a run failed
pnpm intel gate openfootball-football-json commercial
```

## Test it

```sh
pnpm db:up
pnpm check
```

## Model research

```sh
python3 -m venv research/.venv && research/.venv/bin/pip install -r research/requirements.txt
pnpm intel export:modeling
cd research && .venv/bin/python -m pytest tests
OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 .venv/bin/python run_development.py ../exports/modeling/development.csv results/development.json
```

The holdout is sealed. `holdout:unseal` needs a frozen config hash, and each config opens it once. This config has already used it.

## Weekly picks

The dashboard's Picks tab: every priced market (winner, double chance, handicap, total) of the
week's games in football and the American sports, from ESPN's free endpoints, with the single,
double and treble that return most per 1 staked, offered only when that is at least 1 (since 6 Dec
2026), and below them, as an option, the 10× and long slips, which return less than they cost by
the engine's own chances. Bets worth making are on the Value tab. No database is needed.

```sh
research/.venv/bin/python research/engine/collect.py     # football results and prices
research/.venv/bin/python research/multi/us_games.py     # NBA, NHL, NFL, MLB, college
research/.venv/bin/python research/calibrate.py          # how each market's legs won against their prices
research/.venv/bin/python research/weekly.py --out research/out/weekly.json
research/.venv/bin/python research/review.py archive research/out/weekly.json   # once a day, before kickoff
research/.venv/bin/python research/review.py report --out research/out/review.json
pnpm intel bets:export                                     # bets saved at BetMGM, Kalshi or Polymarket, for clv.py (the My bets tab)
pnpm intel books:fetch                                     # BetMGM, DraftKings and FanDuel prices beside each leg on Build a slip (research/out/books.json)
pnpm intel exchanges:fetch                                 # Kalshi and Polymarket US game prices, public data, no keys (research/out/exchanges.json)
research/.venv/bin/python research/clv.py                  # your bets, archived picks and opening prices against the close (docs/CLV.md)
research/.venv/bin/python research/losses.py               # why each archived pick lost, and rules proposed for approval (research/rules.json)
research/.venv/bin/python research/multi/us_predictions.py  # basketball and American football on Predictions: Elo, market and engine chances kept from before kickoff
pnpm intel value:log && research/.venv/bin/python research/value.py  # the Value tab: log prices above Pinnacle's fair chance, score them against the close
research/.venv/bin/python research/press.py  # local press: each league's own papers' headlines on Build a slip and in Evaluate
research/.venv/bin/python research/analyst/history.py && research/.venv/bin/python research/analyst/tactics.py && research/.venv/bin/python research/analyst/predict.py  # the Analyst: price-free forecasts from style, formation and expected elevens (evaluate.py tests it)
pnpm intel picks:preview research/out/weekly.json picks-preview.html
```

Each pick carries one or two paragraphs on why (`research/explain.py`), opened by clicking it.
The Daily picks workflow (scheduled at 04:40 UTC by GitHub Actions, see docs/DEPLOYMENT.md; no database) archives each day's picks and slips in
`research/picks/` before kickoff and settles the earlier ones; the Track record button shows how
they did against what the engine expected. The decision rules are in `research/weekly.py`, the slip choice in `research/slip.py`, the
markets and their calibration in `research/markets.py`. The daily run builds the picks before it
saves the dashboard; the monthly refit renews `research/calibration.json`.

The Build a slip tab lists every priced game of the week with every leg, including the ones the
engine would not pick. Pick any legs, press Evaluate, and the engine gives its opinion: the slip's
chance and average return, the chance of each number of legs winning, which legs fail its rules
and why, swaps that raise the chance, and its own best slip at the same payout. The page is a saved
snapshot, so this runs in the browser (`src/dashboard/builder.client.js`) from the `board` that
`research/weekly.py` writes, with the same rules and the same slip search as `research/slip.py`.

Football games also offer bets ESPN does not price, marked ≈ on the page: whichever double chance
the handicap line leaves out, both teams to score, and over or under 2.5 goals when the bookmaker's
line is another. `research/markets.py` estimates them from the game's own 1X2 and total prices
(independent Poisson goals) and adds the game's margin to get an approximate price. Each is
calibrated under its own key (`soccer/btts_est` and so on), so history tests the estimate itself;
on the history as of 2 Dec 2026 they won within about one point of their estimated chance. They are
never put on the engine's slips or the Picks list, because their payout is only approximate.

Evaluate opens with a form and match-up read: every leg ranked by how much the two teams' recent
games argue against it, with the most doubtful one named in the verdict. `research/matchup.py`
gives each priced game a profile from results the collectors already saved: each team's last six
games with scores, goals (points, runs) for and against, and for football shots, shots on target,
possession, clean sheets and games without a goal (`research/engine/stats.json`); the record at
this venue over the last five; and up to four recent meetings. The page reads these against the bet
(a win, a margin, not losing, a total, both teams scoring): for example a side out-shot on target,
a host unbeaten at home, a total its recent games rarely reach, or a side that keeps the ball
against one that plays without it. The read is descriptive. Unlike the chances it has not been
tested against results, and it never changes a chance or the engine's own slips.

The last four meetings also show under every game on the Picks, Analyst, Favourites, Value and
Build a slip tabs and on the surest winners,
one a line, the side that hosted first, with the month and the stadium (from ESPN's scoreboards). They come from the collectors' two seasons and from older scores
back to January 2019 in `research/past/` (`research/past_results.py`: ESPN's free scoreboards, every
football competition the collector reads and the NBA, WNBA, NHL, NFL, CFL, UFL and MLB; not college
sports). Those older games feed the meetings only, never form, tables or the engines. The monthly
refit adds the months that have ended since.

Beside the meetings, each side's record at this venue since 2019 against sides like the opponent:
sides taking within ten points of the opponent's current share of the points in their last 20
league games (`matchup.Strength`). `research/reliability.py` tests both lines and every league
against the prices on every finished priced game (7 Dec 2026: 8,800 football and 13,400 American
games), checking each finding in the earlier and the later half of the games apart. Neither line
told more than the price: favourites that had won none of their last 3-4 meetings were priced at
46.5% and won 46.9%; those that had won all were priced at 63.8% and won 66.7%, within luck. The
page says so under the Surest winners. No football league's favourites beat their price by more
than luck once 29 leagues are tested at once (Spain's, Saudi Arabia's and Greece's 70%+ favourites
won 6-9 points more often than priced, short of the bar); women's college basketball's 70%+
favourites won 85.1% against 88.5% priced, so the Surest winners leave that league out, and each
surest pick shows its league's 70%+ record. The monthly refit runs it again.

On LeagueCred's admin page, Evaluate first checks every game on the slip live: LeagueCred's
`POST /admin/sports-intel/live` reads ESPN's summary for each game (status, current prices, players
out or doubtful), and the page re-scores each leg at today's price with the same margin removal and
calibration, re-applies the key-player hold-back for the American sports, and lists what changed
since the morning. Form and the table stay as of the morning's results. The local preview has no
site behind it and uses the morning's numbers.

## Add a source

1. Read its terms and add an entry to `src/registry/sources.ts`, citing what you read.
2. Implement `SourceAdapter` from `src/ingest/types.ts`: `plan` and `parse`.

Raw storage, dedupe, retries, throttling, budgets, and provenance come from the pipeline.

## Documents

- `docs/AUDIT.md`: what LeagueCred actually contains
- `docs/CONTRACT.md`: the read contract and how to enable it
- `docs/COVERAGE.md`: generated coverage, quality, permissions, and usage
- `docs/DATA_INVENTORY.md`: source permissions, open datasets, and the odds design
- `docs/NEWS.md`: how claims are extracted, and measured quality
- `docs/POINT_IN_TIME.md`: rules that prevent leakage
- `docs/DEPLOYMENT.md`: exact hosting steps and recovery
- `docs/MODEL_RESULTS.md`: generated model results by league, calibration, and goal quality
- `docs/M3_READINESS.md`: findings, failed experiments, and the recommendation
- `docs/FORWARD_VALIDATION.md`: how forward forecasts are made, gated, and scored
- `docs/PAPER_STUDY.md`: the registered simulated betting study
- `docs/REQUESTS.md`: what needs your account or signature, with a draft permission request
- `docs/M2_PLAN.md`: the original M2 plan
