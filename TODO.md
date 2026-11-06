# Tasks

## Next

See `docs/REQUESTS.md`.

- [ ] Create the Neon project and move state to it.
- [ ] Get a free key from The Odds API.
- [ ] Ask Football-Data.co.uk for written permission.
- [ ] Confirm the 05:17 UTC schedule fires by itself.
- [ ] Wait for a meaningful settled sample. Do not read early figures.

## Known gaps

- State lives in a 7-day artifact until Neon exists. A week without a successful run loses it.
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
- [x] M4: current results for six leagues, freshness gate, forward forecasts and settlement, verified backups and off-site restore, odds adapter and provider audit.
- [x] M3: private repository, hosted daily collection with alerts, country-repository parser, licence checks, odds interface, prediction engine, sealed holdout evaluation.
