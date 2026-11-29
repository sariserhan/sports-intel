# Pick engine

Plain research scripts on ESPN's free scoreboard and summary endpoints: results and DraftKings
prices, 20 leagues for fitting plus UEFA, domestic cups, MLS, League Two and the National League
for picks, this season and last. Uses `research/.venv` (numpy, scipy).

| Script | Does |
|---|---|
| `collect.py` | Writes `matches.json`, `odds.json` (raw decimal prices) and `stats.json` (shots, shots on target, possession, corners, red cards); cached, not committed |
| `engine.py` | Features from earlier matches only; margin-free prices by the power method |
| `model.py` | Win/draw/away = price moved by fitted adjustments (multinomial, ridge on the factors) |
| `walkforward.py` | Fit on earlier months, predict each month, across settings; log-loss, hit rates, profit |
| `refit.py` | Monthly: keeps a fitted setting only if it beats the bookmakers over six months; writes `weights.json`, `REFITS.md` |
| `predict.py FROM TO [--top5-v-bottom5]` | Chances for upcoming league matches with current prices |
| `picks.py FROM TO [--min 0.50]` | Winner picks across every competition, with the form hold-backs; see below |

## Competitions

| Group | Competitions | Chance from | Table for top 5 v bottom 5 |
|---|---|---|---|
| Fitting set (`LEAGUES`) | the 20 leagues | the refitted engine | the league table |
| UEFA | Champions League, Europa League, Conference League | bookmakers alone | the 36-team league phase |
| Domestic cups | FA Cup, League Cup, Copa del Rey, Coppa Italia, DFB-Pokal, Coupe de France, KNVB Cup, Taça de Portugal, Scottish Cup, Scottish League Cup, King's Cup | bookmakers alone | none: ties mix divisions |
| Other leagues | MLS, League Two, National League | bookmakers alone | regular season only for MLS |
| National teams | Nations League (league phase Sep–Nov, play-offs and quarter-finals in March, finals in June) | bookmakers alone | none: four-team groups across four tiers |

Only the fitting set is used by `walkforward.py` and `refit.py`, so adding a competition does not
change the weights. Form for the hold-backs always comes from a club's league games this season,
so a cup tie uses league form, and a national team's form is its last five Nations League games; a club below the National League has none, and `picks.py` says so.
ESPN has no Turkish Cup. Cup ties, Nations League knockout games and MLS playoff games can go to extra time: a winner pick settles
on 90 minutes, so a finish of `AET` or `FT-Pens` (stored as `finish`) means the pick lost.

`collect.py` stops with an error if any month of any competition fails to load, rather than
writing a file with that month's games missing.

## Seasons
A team's table, form and streak come from its current season only. Its rating starts each season from a
share of last season's final rating, pulled toward the league average; promoted sides start near the
level of the sides that went down. Last season's matches also train the adjustments (how prices relate to
results), never a team's table.

## Walk-forward result, 28 Nov 2026
6,556 matches in 11 unseen months (Oct 2025 to Nov 2026), 1,358 of them this season. Log-loss, lower is better.

| Setting | All months | This season |
|---|---|---|
| Bookmakers, power method | 0.9774 | 0.9462 |
| + favourite correction | 0.9774 | 0.9455 |
| + all factors (rating, form, top 5 v bottom 5, own losing runs), best variant | 0.9788 | 0.9471 |
| + all factors, trained on this season only | 0.9798 | 0.9520 |

- No setting beat the bookmakers by a margin that matters. The factors made it slightly worse every time.
- Carrying last season's rating (0% to 100%) changed the score in the fourth decimal: the price already knows.
- Training on both seasons beat this season alone; weighting recent months more did not help.
- The earlier "favourites win 4-6 points more than priced" was mostly the proportional margin removal.
  With the power method the remaining correction is tiny.
- The chances are well calibrated: home-or-draw at 80%+ won 87% when the engine said 87%; home wins at 70%+ won 79%, said 79%.
- Profit at DraftKings' price: every home side at 65%+, 788 bets, -0.4%; top 5 v bottom 5 at 60%+, 314 bets, -1.6% (this season +5.6% and +8.6%, on 176 and 67 bets: within chance).

## Match statistics, 28 Nov 2026
ESPN has no expected goals, but keeps shots, shots on target, possession and corners for nearly every
match (9,239 of 9,439). Four factors from them, each from earlier matches this season only: shots on
target for minus against per game, the same over the last five, average possession, and luck (goal
difference beyond what the shots on target usually bring).

| Setting | All months | This season |
|---|---|---|
| Bookmakers, power method | 0.9774 | 0.9460 |
| + favourite correction | 0.9773 | 0.9454 |
| + match statistics | 0.9780 | 0.9451 to 0.9453 |
| + table factors | 0.9788 | 0.9470 |
| + everything | 0.9793 | 0.9472 |

Match statistics are the best of the factor groups this season and worse over the eleven months; neither
difference is larger than chance. Luck has the expected sign (sides beating their chances fall back) but
the price already allows for it. The monthly refit tries each group and keeps one only when it wins.

Earlier single-month results (the 20% bookmaker weighting, the +4 point adjustments) are superseded by this.
