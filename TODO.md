# Tasks

## Next

- [ ] Confirm the 05:17 UTC schedule fires by itself.
- [ ] Settle the 44 decided matches as results arrive, and read reports only once samples are large enough.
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
- [x] M5: Neon live, odds live, paper study registered and deciding, budget guards, recovery from a Neon dump, Bournemouth v Brentford resolved.
- [x] M4: current results for six leagues, freshness gate, forward forecasts and settlement, verified backups and off-site restore, odds adapter and provider audit.
- [x] M3: private repository, hosted daily collection with alerts, country-repository parser, licence checks, odds interface, prediction engine, sealed holdout evaluation.
