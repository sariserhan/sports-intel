# Tasks

## Next

See `docs/M3_READINESS.md`.

- [ ] Create the Neon project. Needs your login. See `docs/DEPLOYMENT.md`.
- [ ] Find a permitted fresh results feed. Everything forward depends on it.
- [ ] Decide on odds: written permission, a paid budget, or no benchmark.
- [ ] Get a legal view on commercial use.
- [ ] Start forward shadow predictions once results are fresh.

## Known gaps

- State lives in a 7-day artifact until Neon exists. A week without a successful run loses it.
- Local research data and hosted state have diverged: the Oct 27 to Nov 1 news backfill, and the holdout records, are local only.
- `status` reports when LeagueCred was read, not how old its data is. LeagueCred identities are frozen at the seed.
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
- [x] M3: private repository, hosted daily collection with alerts, country-repository parser, licence checks, odds interface, prediction engine, sealed holdout evaluation.
