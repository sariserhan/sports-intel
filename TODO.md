# Tasks

## Next

Owner decisions come first. See `docs/DEPLOYMENT.md` and `docs/M3_READINESS.md`.

- [ ] Authorize the GitHub repository, Neon project, and LeagueCred Neon branch.
- [ ] Get a legal view on commercial use, Football DataCo especially.
- [ ] Decide on odds: written permission from Football-Data.co.uk, a paid budget, or no market benchmark.
- [ ] Decide on the LLM question. Recall is 47%, and any hosted LLM is a paid API.

## Known gaps

- Not deployed, so collection only runs when started by hand. Real `observed_at` history accrues only while it runs.
- `status` reports when LeagueCred was read, not how old its data is.
- openfootball has not updated since 2026-09-22, and `status` exits 1 until it does. Its country repositories are newer (2026-10-15) but use Football.TXT, which needs a parser.
- Stored bytes cannot yet be re-parsed under a new parser version.
- A fixture removed upstream leaves no tombstone. A renamed team changes natural keys.
- LeagueCred id merges and deletions are not detected.
- A prediction naming an unknown fixture skips three checks. Tighten this in M3.
- Production LeagueCred data has never been observed.
- OpenLigaDB's terms page renders client-side and was not read, so ML use stays unverified.
- News claims are not deduplicated across syndicated publishers.
- The extractor's blind sample is small, and should be redone at a larger size with a second labeller.

## Completed

- [x] M1: audit, separate database, read contract, source registry and gate, append-only models, ingestion pipeline, openfootball end to end, coverage report.
- [x] M2A: row reconciliation, alias audit, Bundesliga cross-check, point-in-time rules, query and export boundaries.
- [x] M2B: sanitizer, one-way export, catch-up, collector, usage limits, workflows, secret checks, deployment guide. Not deployed.
- [x] M2C: Wikidata identities, GDELT collection, deterministic extraction, blind evaluation.
- [x] M2D: data inventory, permission matrix, odds design.
