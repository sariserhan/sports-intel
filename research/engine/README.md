# Pick engine

Plain research scripts on ESPN's free scoreboard and summary endpoints: results and DraftKings
prices, 20 leagues, this season and last. Uses `research/.venv` (numpy, scipy).

| Script | Does |
|---|---|
| `collect.py` | Writes `matches.json` and `odds.json` (raw decimal prices, cached; neither is committed) |
| `engine.py` | Features from earlier matches only; margin-free prices by the power method |
| `model.py` | Win/draw/away = price moved by fitted adjustments (multinomial, ridge on the factors) |
| `walkforward.py` | Fit on earlier months, predict each month, across settings; log-loss, hit rates, profit |
| `refit.py` | Monthly: keeps a fitted setting only if it beats the bookmakers over six months; writes `weights.json`, `REFITS.md` |
| `predict.py FROM TO [--top5-v-bottom5]` | Chances for upcoming matches with current prices |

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

Earlier single-month results (the 20% bookmaker weighting, the +4 point adjustments) are superseded by this.
