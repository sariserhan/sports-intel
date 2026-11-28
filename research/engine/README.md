# Factor engine, first test (28 Nov 2026)

Research scripts, plain Python 3, no packages. Data: ESPN's free scoreboard and summary endpoints
(results and closing DraftKings odds), 20 leagues, this season to 28 Nov. Run `collect.py` first;
it writes `matches.json` and `odds.json` (not committed, rebuilt on demand).

Every feature uses only matches played before kickoff. Fitted on 1,293 matches from Aug to Oct,
tested on 529 November matches it had not seen.

## Result 1: the bookmakers at 20% is worse
Test log-loss for win/draw/loss (lower is better):

| Mix | Nov log-loss |
|---|---|
| Bookmakers only | 0.9444 |
| Bookmakers 70%, goals model 30% (old) | 0.9513 |
| Bookmakers 20%, factors 80% (as asked) | 0.9753 |
| No bookmakers | 0.9887 |

Every step away from the bookmakers made it worse. A search for the best mix on Aug-Oct chose 100% bookmakers.
Factors tried: season points and goal difference per game, home record v away record, weighted last
five, attack x defence goals model, an in-season Elo, table gap with a top-five-v-bottom-five flag,
streaks, rest days (European games included).

## Result 2: adjustments on top of the bookmakers help, a little
Home-win chance = logistic(a + b * logit(bookmakers) + factor terms), fitted on Aug-Oct.

| | Nov home-win log-loss |
|---|---|
| Bookmakers as they are | 0.6028 |
| Recalibrated (favourites under-priced) | 0.5989 |
| + top five v bottom five | 0.5981 |
| + all factors | 0.5976 |

- Home favourites won more often than the margin-free price said this season: 60-70% priced won 72%,
  70-80% won 85%.
- Top-five home v bottom-five away: 118 games, home won 74%, bookmakers said 65%. It is the only factor that
  helped on its own in the unseen month. Fitted weight +0.22 on the logit, about +4 points.
- Losing streak of three or more, form, venue, Elo, rest and table gap: weights small or unstable, with no
  gain on the unseen month. The lost-three-in-a-row hold-back rule has no support here (18 games).

One season, four months: these effects can fade. Refit every month and keep the bookmakers as the base.
