# Tasks

## Next

- [ ] Confirm the 05:17 UTC schedule fires by itself, and that it applies the pause on Neon.
- [ ] Settle the 16 paper bets and all forecasts as results arrive. `paper-1x2-v1` stays paused: see `docs/M5_1_AUDIT.md`.
- [ ] Score the frozen model against bookmaker consensus by log loss on settled matches, and track how prices move after each of the 16 bets. Any betting waits for this.
- [ ] Fix forecast dates: 10 of 45 kickoffs differ from the schedule date, so the rest feature can be a day out. Any fix goes in a later forecast cohort, never the frozen 180.
- [ ] Decide whether Athletic and Rayo being a game short in the 2026-27 results is a postponement or a gap.
- [ ] Reduce odds storage before it matters: store a quote only when its price changes.
- [ ] Ask Football-Data.co.uk for written permission.

## Known gaps

- Local research data and hosted state have diverged: the Oct 27 to Nov 1 news backfill, and the holdout records, are local only.
- LeagueCred identities are frozen at the seed.
- Forward results depend on volunteer-edited pages. Turkey goes stale when its page is not updated.
- One snapshot of prices a day cannot give closing lines.
- Stored bytes cannot yet be re-parsed under a new parser version.
- A fixture removed upstream leaves no tombstone.
- OpenLigaDB's terms page was not readable, so ML use stays unverified.
- Goal models are poorly calibrated on over 2.5 and both teams to score.

## Completed

- [x] M1: audit, separate database, read contract, source registry and gate, append-only models, ingestion pipeline, openfootball end to end, coverage report.
- [x] M2A: row reconciliation, alias audit, Bundesliga cross-check, point-in-time rules, query and export boundaries.
- [x] M2B: sanitizer, one-way export, catch-up, collector, usage limits, workflows, secret checks, deployment guide. Not deployed.
- [x] M2C: Wikidata identities, GDELT collection, deterministic extraction, blind evaluation.
- [x] M2D: data inventory, permission matrix, odds design.
- [x] M5.1: audit of the first 16 bets found no implementation error and a rule that rewards the model's compression. New decisions paused in code and the database; 44 decisions replayed exactly from raw responses; remote databases read-only from a local machine.
- [x] M5: Neon live, odds live, paper study registered and deciding, budget guards, recovery from a Neon dump, Bournemouth v Brentford resolved.
- [x] M4: current results for six leagues, freshness gate, forward forecasts and settlement, verified backups and off-site restore, odds adapter and provider audit.
- [x] M3: private repository, hosted daily collection with alerts, country-repository parser, licence checks, odds interface, prediction engine, sealed holdout evaluation.
