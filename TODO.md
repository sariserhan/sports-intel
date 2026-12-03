# Tasks

## Next

- [ ] Placed bets and My bets (2 Dec): migration 0020 reaches Neon with the next Daily collection run (`pnpm intel migrate`); until then Save as placed answers that the table is missing. After it, save one real bet at each of BetMGM, Kalshi and Polymarket from LeagueCred's admin page and check the next morning's My bets tab.
- [ ] Other books' prices on Build a slip (3 Dec, `src/dashboard/books.ts`): after the next Daily collection, check the "Price other books" step's line and that BetMGM's price (MGM) shows on soccer legs (free, from the stored soccer files) and on one American sport. The American sports get only what the soccer prices and scores leave under the 450 ceiling: about 1 credit a day in December, so one sport a day in rotation. More would need the self-imposed ceiling raised towards 500 or the paid plan ($30 a month for 20,000 credits): the owner decides. Names are matched by words and kickoff; check a few college games for misses.
- [ ] Loss review and rules (3 Dec, `research/losses.py`): each lost pick is called a close call, beaten clearly, or "market knew more" (closing chance 7+ points under ours). A group losing more than luck covers over 100 settled picks is proposed as a hold rule; it acts only when the owner approves it and `research/rules.json` records `"decision": "approved"` (weekly.py then holds those legs). First run: 54 of 174 lost against 53.1 expected; basketball winners (22 lost of 68, 17.7 expected) are being watched. The review counts settled legs from ESPN while the Track record above it uses the collectors' caches, so their totals can differ by a day.
- [ ] Tests of 3 Dec (scratch scripts, not kept): Pinnacle was no more accurate than DraftKings or BetMGM on 141 big-five soccer games (log loss 0.969 each), and BetMGM beat Pinnacle's fair price only 15 times in four weeks, by under 2%. Across 19,319 past favourites the closing price was right after every kind of move from the open, and recent form (results share and scoring margin, last 5) added nothing beyond the price in any sport. Built from it: the drift warning on Evaluate (5+ points against since the morning) and the "above Pinnacle" mark on soccer winners. Re-run the Pinnacle check once December's results are in, and check how often a drifted leg on Evaluate goes on to lose.
- [ ] Midday refresh (3 Dec, `.github/workflows/midday-refresh.yml`, 10:40 UTC): after the first one, check it skipped when the daily run had not succeeded, that the page's Built time moved to midday, and its transfer (`wire-*:dashboard:publish`, about 7 MB). GitHub's schedules run late; if it lands after the European kickoffs, have LeagueCred's hourly job dispatch it like the daily run.
- [ ] Situations tested 3 Dec (scratch script): football congestion, a European or cup game just before, and NHL back-to-backs were all within luck of the closing price. Basketball favourites at 50-90% won about 2 points less often than DraftKings' margin-free close (8,290 games; college men 71.1% against 72.6%), which the calibration already mostly takes off (1.5 points). No rule proposed; the loss review is watching basketball winners. Cups could not be tested: the history has no cup prices.
- [ ] Favourites tab (3 Dec): the two likeliest winners per competition. Check it on the admin page after the push, and whether two per competition is the right number once a weekend's worth shows.
- [ ] Money on My bets (3 Dec): a stake typed with a BetMGM slip, or a spend with a Kalshi or Polymarket trade, now counts in staked, profit, the running balance and what the closing prices expected. A void leg at a sportsbook is treated as dropped from the slip; check that against BetMGM's settlement the first time it happens.
- [ ] Kalshi's fee rates in the card (7% taker, 1.75% maker) come from third-party reports: compare them with the fee on a real Kalshi fill, and Polymarket's (5% / 0, from its international docs) with a Polymarket US fill.
- [ ] Kalshi and Polymarket prices as a source, to compare with DraftKings on every leg and at the close: the owner to read Kalshi's developer agreement and terms (kalshi.com/docs/kalshi-developer-agreement, kalshi.com/terms; both refused automated reads) and Polymarket US's terms. Polymarket's international terms ban scraping and exclude US residents. Collect nothing until they are read.
- [ ] Closing line value (`docs/CLV.md`, 2 Dec): the first report found no edge (116 archived legs at −3.4%, every group of 45,230 winner sides at the open negative). Run `pnpm intel bets:export` then `research/clv.py` each Monday; any rule, market or factor needs positive CLV over a few hundred legs before it is trusted. Ideas worth testing that way: best price across books, basketball favourites at the open, and the form read's flagged legs.
- [ ] After the first monthly refit on 2 Dec, read `research/engine/REFITS.md`. The 28 Nov walk-forward found nothing that beats the bookmakers (`research/engine/README.md`), so expect "bookmakers only" until a factor earns its place.
- [ ] Score `research/manual/2026-11-29-sun-mon-winners-30.json` after Monday night (18.6 wins expected; picks 23-30 are below the 55% rule and should be scored apart).
- [ ] Re-price next weekend on Thu 3 Dec: `research/engine/picks.py 2026-12-04 2026-12-07` (all competitions; 91 of 179 games priced on 29 Nov) and update `research/manual/2026-12-05-weekend-winners.json`; then `picks.py 2026-12-08 2026-12-10` for the UEFA week. Score after each, counting AET and FT-Pens as a lost winner pick.
- [ ] Score `research/manual/2026-11-29-week-slip.json` after Sun 6 Dec: each leg, and both slips (5 legs at 8.8%, 30 legs at 1.2%). Weekly slip from then on: `research/slip.py FROM TO` on the Friday, when NBA and NHL games for the weekend are priced; NFL and football lines are out earlier.
- [ ] After the first Daily picks run (30 Nov 04:40 UTC): check it archived `research/picks/2026-11-30.json`, that its first run filled the price caches within the time limit, and read the Track record for 29 Nov. Then decide whether MIN_LEG (60%), MIN_PRICE (1.05) and LONG_SHARE (80%) hold up once a few weeks have settled.
- [ ] Props (corners, player points, NFL turnovers) need prices ESPN does not have. The Odds API has player props at extra credits per game: ask the owner before spending any.
- [ ] Check the Picks and Build a slip tabs on LeagueCred's admin page after the first daily run that reaches the database (Neon is back as of 1 Dec): pick a few legs, evaluate, and confirm the page's script runs under LeagueCred's Content-Security-Policy.
- [ ] Estimated football bets (draw, the missing double chance, both teams to score, 2.5 goals; 2 Dec): compare a few ≈ prices with a real bookmaker's to see how far the estimated price is off, and decide whether the Build a slip tab should let a reader type the real price. Their calibration keys are new, so the monthly refit now renews them too.
- [ ] Form and match-up read on Evaluate (2 Dec): its thresholds (won a third or fewer, out-shot on target, 57%/45% possession, over-line share) are fixed guesses. Before trusting it, score it on settled legs: do legs it flags win less often than their chance says? If it holds up, it could become a hold-back; if not, say so on the page.
- [ ] Volleyball: find a free source with prices that allows automated use (ESPN has US college only, no prices).
- [ ] American sports follow-ups: NHL starting goalie (confirmed on the day), more priced seasons for the NFL and college football before their walk-forward can run, the spread as a market.
- [ ] Engine follow-ups: real prices for the draw and goals markets (estimated since 2 Dec), and a line-up factor (key player missing from the starting XI, from ESPN rosters).
- [ ] Try ClubElo's free API again (it did not answer on 28 Nov) and test it as a factor.
- [ ] Model v2 round 1 was not adopted (`docs/MODEL_V2.md`). Decide whether to freeze "league table + recalibration", the best on validation, and test it once on the holdout against `m3-1`.
- [ ] Turn on LeagueCred's results: push LeagueCred (migration 0035 installs the contract), set `sports_intel_reader`'s password by hand, set the `LEAGUECRED_CONTRACT_URL` secret, run `ingest:leaguecred`, then read `join.unmatchedNames` and bridge names in `src/forward/names.ts` until Turkey passes the freshness gate.
- [ ] After 27c2651 is pushed and the next run reads a changed contract: confirm the 562 sandbox team ids are retired, `resolve-teams` resolves most names again, and club logos show (Leipzig, Hull, Paderborn, Sevilla were missing). An unchanged contract is skipped as already observed, so retirement waits for LeagueCred's data to change.
- [ ] Add Greece, Scotland, the Netherlands and Portugal as a separately registered model version: openfootball history, LeagueCred for the current season, no odds needed. The frozen `m3-1` and both studies stay as they are.
- [ ] Cups and national teams (Champions League, Europa League, Conference League, Nations League): they need ratings that cross leagues and an international-results source. League forecasts pause during international breaks.
- [ ] Read the per-operation transfer from the first metered run, and the first measured dump on Monday 9 Nov, then decide what to change.
- [ ] Neon is back (1 Dec 2026: the billing month reset on the 1st, not about 6 Dec; usage reads 0). The 16 Nov suspension came from the 5 GB transfer limit after nightly dumps failed their restore check from 9 Nov and went unlogged. The first run back (1 Dec) failed only because the backup check counted `transfer_log`, which the run writes after the dump; now fixed. Still to do: confirm the next run's backup verifies and publishes the snapshot, check the Neon console's transfer figures, confirm migration 0018 retired the sandbox teams and logos show, and settle what arrived during the gap.
- [ ] Decide whether Neon Auth or the Data API should be on for `sports-intel`; turning it off removes `pg_session_jwt`.
- [ ] After the database returns: open the dashboard and read the pre-match check on real matches. Check how many clubs show "not matched to the news feed", how many picks are held back, and whether held-back reasons read right. The heat and streak thresholds (11 / 4 points, three in a row) are fixed guesses, not fitted.
- [ ] Phase 2, free only: a source of injury lists and line-ups whose terms allow it. ESPN's soccer injury feeds are empty (checked 26 Nov 2026); headlines are the only free source so far.
- [ ] Once team news has a season of history, register a test of whether the check's rules (or news features) improve picks, before relying on them.
- [ ] After the 2 Dec push: confirm LeagueCred's results job started Daily picks after 04:00 UTC and Daily collection after 05:00 UTC on 3 Dec (`gh run list`, event `workflow_dispatch`), that GitHub's late schedules skipped themselves, and that the snapshot is stored gzipped (`select html is null, octet_length(html_gz) from dashboard_snapshots order by built_at desc limit 1`). If LeagueCred lacks `SPORTS_INTEL_GITHUB_TOKEN` in production, the step reports `unconfigured` and nothing starts on time.
- [ ] Neon transfer: with the page gzipped, a month is roughly 3 GB of daily runs plus about 1.4 GB of weekly dumps, under the 5 GB limit but not by much. Read the Neon console mid-December; if it is high, make the dump fortnightly.
- [ ] Settle the 16 paper bets and all forecasts as results arrive. `paper-1x2-v1` stays paused: see `docs/M5_1_AUDIT.md`.
- [ ] Score the frozen model against bookmaker consensus by log loss on settled matches, and track how prices move after each of the 16 bets. Any betting waits for this.
- [ ] Add the command that records the freeze, with tests, then run `market_info.py fit` at 400 settled matches. `score` waits for 800 more.
- [ ] Decide whether Athletic and Rayo being a game short in the 2026-27 results is a postponement or a gap.
- [ ] Ask Football-Data.co.uk for written permission.

## Known gaps

- The dashboard's load cost, about 1.1 MB, is not in `transfer_log`, because its session is read-only.
- The compute guard counts collection time only, and read about a fifth of Neon's figure on 7 Nov 2026.
- Neon's panel says "Since Nov 6". If its period does not start on the 1st, the budget's calendar month resets early.

- Local research data and hosted state have diverged: the Oct 27 to Nov 1 news backfill, and the holdout records, are local only.
- LeagueCred's results come from ESPN's undocumented feed and football-data.org, whose terms are unverified. On 2026-11-08 the owner accepted that risk for private research and training only (`owner_accepted`); commercial use and redistribution stay blocked.
- Forward results depend on volunteer-edited pages. Turkey goes stale when its page is not updated.
- One snapshot of prices a day cannot give closing lines for totals and handicaps before kickoff; `research/clv.py` reads DraftKings' close from ESPN after the game, and the caches keep opening prices for the money line only.
- Stored bytes cannot yet be re-parsed under a new parser version.
- A fixture removed upstream leaves no tombstone.
- OpenLigaDB's terms page was not readable, so ML use stays unverified.
- Goal models are poorly calibrated on over 2.5 and both teams to score.

## Completed

- [x] Live Evaluate (1 Dec): LeagueCred's /admin/sports-intel/live reads each slip game's status, prices and absences from ESPN; the page re-scores the legs and lists the changes. Football has no key-player list, so its absences are not checked.
- [x] Build a slip tab (1 Dec): every priced leg of the week to pick from, and an Evaluate button that gives the engine's opinion of the slip in the browser.

- [x] M1: audit, separate database, read contract, source registry and gate, append-only models, ingestion pipeline, openfootball end to end, coverage report.
- [x] M2A: row reconciliation, alias audit, Bundesliga cross-check, point-in-time rules, query and export boundaries.
- [x] M2B: sanitizer, one-way export, catch-up, collector, usage limits, workflows, secret checks, deployment guide. Not deployed.
- [x] M2C: Wikidata identities, GDELT collection, deterministic extraction, blind evaluation.
- [x] M2D: data inventory, permission matrix, odds design.
- [x] M6 foundations: market benchmark in the daily report, `market-info-v1` written, settlement needs a second source, scores source added, kickoffs corrected for later forecasts, sealed ledger verified daily.
- [x] M5.1: audit of the first 16 bets found no implementation error and a rule that rewards the model's compression. New decisions paused in code and the database; 44 decisions replayed exactly from raw responses; remote databases read-only from a local machine.
- [x] M5: Neon live, odds live, paper study registered and deciding, budget guards, recovery from a Neon dump, Bournemouth v Brentford resolved.
- [x] M4: current results for six leagues, freshness gate, forward forecasts and settlement, verified backups and off-site restore, odds adapter and provider audit.
- [x] M3: private repository, hosted daily collection with alerts, country-repository parser, licence checks, odds interface, prediction engine, sealed holdout evaluation.
