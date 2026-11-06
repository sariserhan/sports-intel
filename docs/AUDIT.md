# LeagueCred audit

Read on 2026-11-06 at commit `c53fe52`. Where documents and code disagree, the code wins.

## What was and was not observed

| Thing | Observed? | How |
| --- | --- | --- |
| Source, schema, cron config | Yes | Read from the repository |
| Local development data | Yes | Copy of the Docker volume in a separate sandbox container |
| **Production data** | **No** | `.env.local` holds an owner credential for production. It was not used, because the brief rules out unrestricted access |

Every LeagueCred number here describes the development copy, last synced 2026-09-02. Production has more; the code's own comments mention fixtures absent locally.

## Data

| Table | Local rows | Notes |
| --- | ---: | --- |
| `leagues` | 175 | 27 enabled, including NBA, NFL, MLB and NHL |
| `seasons` | 175 | Labels 2018 to 2027, but only current seasons hold fixtures |
| `teams` | 562 | Six origin providers |
| `team_provider_aliases` | 968 | espn-web 447, football-data-uk 340, uefa-official 72, football-data-org 36, conmebol-official 32, api-football 23, saudi-pro-league-official 18 |
| `fixtures` | 1,654 | 1,650 espn-web, 4 synthetic seed rows |

**LeagueCred has no historical depth.** Fixtures start at 2026-01-22. History has to come from elsewhere.

No table holds players, lineups, injuries, suspensions, odds, or news.

## Live providers, per code

| Provider | Used for | Status |
| --- | --- | --- |
| ESPN `site.api.espn.com` | Fixtures, results, standings, logos | The only fixture and result source. Undocumented endpoints |
| Football-Data.co.uk | Roster sync only | Fixture adapter exists but is unwired |
| football-data.org | Champions League teams and logos, when keyed | Fixture adapter exists but is unwired |
| TheSportsDB | Logos | Uses public test key `123` |
| API-Football | Logos, capped at 8 requests a night | Metered |

## Cron jobs, per `vercel.json`

| Path | Schedule | Does |
| --- | --- | --- |
| `/api/jobs/results` | Hourly | Result sync, then settlement |
| `/api/jobs/daily` | 04:00 UTC | Fixtures, settlement, catalogue health, logos |
| `/api/jobs/reminders` | 09:00 UTC | Lock reminders |

`/api/jobs/fixtures`, `/settlement` and `/team-logos` exist but are not scheduled. This project touches none of them.

## Where documents disagree with code

1. `README.md:67` says football-data.org "adds whatever ESPN is missing" and describes two independent sources. `free-fixture-sync.ts` says ESPN is the only fixture source, and explains why the other was unwired.
2. The class comment in `football-data-uk.ts` says it "runs after ESPN". It is not wired in.
3. The comment in `api/jobs/daily/route.ts` refers to the two cron jobs a Hobby plan allows. `vercel.json` has three, and the handbook says the project is on Pro.

## Findings that shaped this project

1. **Rights follow the origin.** All real LeagueCred results come from ESPN's undocumented API, and no licence for it was found. Reusing them for ML would launder an unverified source through a first-party database. So rows keep `rights_source_id = espn-web` and are usable for identity joins only.
2. **LeagueCred identifiers can disappear.** `teams:dedupe`, `fixtures:dedupe`, `league:drop` and `team:split` rewrite or delete rows, and `fixtures` cascades on delete. A stored team id can stop existing. Snapshots keep the old state, but a merge is not yet detected. See M2.
3. **`updated_at` moves without news.** Syncs touch rows without changing facts, so it stays out of content hashes.
4. **Season labels differ.** LeagueCred's `provider_season` is a start year; openfootball uses `2025-26` or `2026`. Fixtures link on teams and date, never on season label.
5. **A production-side view is not free.** Tested on the sandbox: with contract views installed, dropping a viewed column or changing its type fails. `vercel-build` runs migrations, so that failure blocks a deploy. See `CONTRACT.md`.

## Source permissions

As of M1. `docs/DATA_INVENTORY.md` has the current matrix. The registry in `src/registry/sources.ts` is authoritative: each entry cites what was read, and unverified means blocked.

| Source | Finding on 2026-11-06 | Collect | ML | Commercial |
| --- | --- | --- | --- | --- |
| openfootball football.json | CC0 text read in repository | Yes | Yes | Blocked pending rights review |
| LeagueCred contract | First-party, identities only | Yes | No | No |
| ESPN | No licence found; terms not retrievable | No | No | No |
| Football-Data.co.uk | Disclaimer read; it grants no data licence | No | No | No |
| football-data.org | Terms pages returned 404 | No | No | No |
| API-Football | Terms returned 403; metered | No | No | No |
| TheSportsDB | Terms unreachable; test key is not a licence | No | No | No |
| Wikidata | CC0 stated on licensing page | Not yet | Yes | Review needed |
| GDELT | Unrestricted use with attribution, for GDELT's data, not linked articles | Not yet | Yes | Review needed |
| The Odds API | Terms read; keyed and metered | No | Not addressed | No |

**Why openfootball's commercial use stays blocked.** CC0 waives only what the compilers own. Football DataCo says betting and gaming companies need a licence for Official Data reused "from any source". Whether that reaches this project is a question for a lawyer. This audit is not legal advice.
