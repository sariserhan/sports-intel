# Closing line value

Does the price we take beat the bookmaker's closing price? A bet's closing line value (CLV) is
the price taken × the margin-free closing chance − 1. Closing prices are accurate enough that a
few hundred bets of positive CLV are good evidence of an edge, where profit alone needs thousands.
`research/clv.py` builds the report into `research/out/clv.md` (not committed); this page records
what it found. It places no bets.

## Your bets

On LeagueCred's admin page, after Evaluate, the "Placed it? Record where you bet" card has a switch
for BetMGM, Kalshi and Polymarket.

- BetMGM: each leg's price as BetMGM shows it (+120, -450, or 1.40), an optional slip price and stake.
- Kalshi and Polymarket: the price paid per $1 contract in cents (72 or 72¢), for each leg traded;
  each leg is a trade of its own. The fee per contract is rate × p × (1 − p): Polymarket's docs give
  5% for sports takers and 0 for makers; Kalshi's 7% taker and 1.75% maker are as reported by third
  parties, because its fee schedule could not be read. Typing the amount spent and the fee from the
  fill replaces the estimate with the exact figure.

Each leg shows at once what it is worth against DraftKings' margin-free chance, and whether it pays
more than DraftKings. Save as placed adds the bet to `placed_bets`. Each morning the daily run
exports them (`pnpm intel bets:export`), scores them (`research/clv.py --bets-json`) and shows them on
the **My bets** tab: average CLV and the share beating the close, by book, and every bet leg by leg.
An exchange trade is scored at its price after the fee.

Reading Kalshi's and Polymarket's prices automatically, to compare them with DraftKings on every leg,
waits on their terms: Kalshi's developer agreement and terms could not be read (HTTP 429), and
Polymarket's international terms ban scraping and exclude US residents, while Polymarket US's terms
were not read.

## How it is measured

- Closing price: DraftKings' price as ESPN shows it after the game. ESPN lists the open and close
  beside it, and the main price equals the close (checked on 2 Dec 2026). Margin removed by the
  power method, as the engine does.
- Archived picks: each leg in `research/picks/` once, at its first archived price. One summary call
  per finished game gives the close and the result, cached in `research/out/clv_close.json`.
- History: every winner side of every finished game in the collectors' caches, bet at DraftKings'
  opening money line. The caches have no opening prices for totals or handicaps.
- "At the close" is the same bet at the closing price, which is what the margin alone costs. The gap
  to our CLV is what our timing gained or lost.
- DraftKings is not the sharpest book. Pinnacle's close is the usual yardstick and is not free.

## First report, 2 Dec 2026

**Archived picks (29 Nov – 1 Dec): 116 finished legs on an unchanged line.**

| | Legs | Mean CLV | At the close | Beat the close |
|---|---|---|---|---|
| All | 116 | −3.4% ± 0.7% | −2.7% | 15% |
| Basketball winner | 48 | −2.6% | −2.1% | 12% |
| Football winner | 28 | −2.3% | −2.4% | 32% |
| Football total | 13 | −7.3% | −4.9% | 0% |

- The picks won 82 times where the closing prices expected 82.1. The close was right, and we paid
  its margin plus about 0.7% to prices moving against us after the archive.
- Football totals and handicaps are the worst value (−7% to −10%): high margins, and the price moved away.
- 4 legs saw their line move by the close; none moved our way.

**History: 45,230 winner sides bet at the opening price.**

| | Sides | Mean CLV | At the close |
|---|---|---|---|
| All | 45,230 | −8.0% | −7.2% |
| The picks' rule (60%+, price 1.05+) | 8,176 | −2.0% | −2.2% |
| … basketball | 5,239 | −1.5% | −2.1% |
| … football | 1,441 | −3.2% | −2.5% |
| 90%+ favourites | 1,433 | −0.8% | −0.7% |

- No group beats the close. Every sport, every chance band and every one of the 20 football leagues is negative.
- Betting basketball favourites at the open loses less than at the close (they shorten by about 0.6%
  on average), the only timing gain found. It is still a loss.
- Long shots cost most (−11% under 50%), favourites least: the margin falls on long shots.

## What it means

The engine's chances are the bookmakers' own (no factor beat them, `research/engine/README.md`), and
DraftKings' close prices them as well as the results do. So the picks have no edge; they choose
which margin to pay. Each leg costs about 3%, so a 7-leg 10× slip gives back about 20% of the stake
on average.

An edge would have to come from something the close does not already know, shown here first:
better prices than DraftKings' (more books, the best price per leg), an early price that the close
moves toward, or a factor that earns positive CLV. Run `research/clv.py` after each week to grow
the archived sample.
