# American sports engine

The two-way counterpart of `research/engine` (football), on ESPN's free scoreboard and summary
endpoints with DraftKings money lines. Uses `research/.venv`.

| Script | Does |
|---|---|
| `us_games.py` | Writes `games.json`, `odds.json` (money line, spread, total) and `players.json` (each side's most-used players per game); cached, not committed |
| `us_engine.py` | Features from earlier games only; walk-forward per league against the bookmakers; writes `weights.json` and a block in `REFITS.md` |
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

## The slip

`slip.py` takes every pick that passed its hold-backs and chooses the legs whose prices reach
the target with the highest chance that all of them win. It reports that chance and the expected
return of a unit stake. Both fall as legs are added: the bookmakers' margin is paid on every leg,
and on a 1.08 favourite it is a large share of what the leg pays.
