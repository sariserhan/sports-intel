# American sports engine

The two-way counterpart of `research/engine` (football), on ESPN's free scoreboard and summary
endpoints with DraftKings money lines. Uses `research/.venv`.

| Script | Does |
|---|---|
| `us_games.py` | Writes `games.json`, `odds.json` (money line, spread, total) and `players.json` (each side's most-used players per game); cached, not committed |
| `us_engine.py` | Features from earlier games only; walk-forward per league against the bookmakers; writes `weights.json` and a block in `REFITS.md` |
| `us_analyst.py [--from 2025-11]` | Tests price-free models month by month and writes `us_analyst_eval.json`. The players comparison uses postgame leaders and is excluded from agreement selection. The daily `--predict` run supplies the paper bettors with pregame forecasts. |
| `us_predictions.py` | Publishes team ratings, market and calibrated odds, plus the NFL blend for games with a real spread. Runs before both daily and midday publication. |
| `nfl_shadow.py` | Refreshes private NFL passing, protection, rush and quarterback status data, saves pregame forecasts, scores completed games and writes `../out/nfl/upcoming.md`. See [NFL passing forecasts](../../docs/NFL_PASSING.md). |
| `nfl_evaluate.py` | Replays the cached NFL history with monthly fits and writes matched results to `../out/nfl/replay.json` and `../out/nfl/units-replay.json`. |
| `nfl_ratings.py` | Tests NFL team ratings, early-season coverage and the spread versus moneyline comparison. See [NFL winner forecasts](../../docs/NFL_WINNERS.md). |
| `nfl_winners.py [--refresh]` | Records the first private NFL winner forecasts and paired ScoreVane board comparisons. Use `--refresh` outside the daily workflow to refresh ESPN. |
| `us_picks.py FROM TO [--min 0.50]` | Winner picks with hold-backs for a kickoff window |
| `../slip.py FROM TO [--target 10] [--max-legs 30] [--legs N]` | The weekly mixed slip across football and these sports |

## Leagues

NBA, WNBA, men's and women's college basketball (all of Division I), NHL, NFL, college football
(FBS), CFL, UFL and MLB. Preseason games are left out. Few women's college, CFL and UFL games
carry prices, so they rarely give a pick. ESPN has no professional volleyball: that needs
another free source.

## Model

`logit p(home) = b·logit(q) + a + Σ c·feature`, where `q` is the margin-free bookmakers' chance
(power method on the two prices). Features: Elo difference with the sport's home edge (none at
neutral sites), rest-day difference, back-to-back nights (basketball, hockey), win share over
the last 10, the current run, and top 5 v bottom 5 in leagues of 40 teams or fewer.

Seasons follow ESPN's label. Form, run and table come from this season only; Elo carries two
thirds of a team's distance from the league mean into the new season.

`us_engine.py` tests three settings on each league's last six months (each month fitted on all
earlier games): bookmakers only, favourite correction, everything. A fitted setting replaces
the bookmakers only when it beats their log-loss by at least 0.001, the football rule.

## Hold-backs

The backed side has lost its last 3, won 1 or none of its last 5, meets a side that won its
last 5, or has a key player listed Out or Doubtful. A key player was among the side's most-used
players in at least half of its last 10 games: minutes in basketball, ice time and the goalie
in hockey, the leading passer, rusher and receiver in football. Baseball has none: the money
line already prices the starting pitcher.

## Settling

Money lines include overtime and shootouts. An NFL tie is a push at most bookmakers.

## Slips and markets

`research/weekly.py` builds the dashboard's Picks tab from both engines. Every priced market of a
game becomes a leg (`research/markets.py`): the money line, the spread (point spread, puck line,
run line) and the total. A market may go on a slip only if `research/calibrate.py` found it well
priced over both seasons, and each leg's chance moves toward how often legs like it won.
`research/slip.py` then picks, with one leg per game, the slip that pays 10× with the highest chance
that every leg wins, and the longest slip, up to 25 legs, that keeps 80% of that chance.
