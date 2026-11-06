# Data inventory

Findings for M2D, read on 2026-11-06. The registry in `src/registry/sources.ts` is authoritative for sources it lists.

Nothing here is legal advice. "Permitted" means the licence text allows it. It does not clear third-party rights.

## Permission matrix

| Source | Data | Collect | Research | ML | Commercial | Redistribute | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| openfootball | Fixtures, results | **Yes** | Yes | Yes | Review | Review | $0 |
| openfootball country repos | Schedules, results, cross-check | **Yes**, cross-check | Yes | Yes | Review | Review | $0 |
| OpenLigaDB | Bundesliga results, goals | **Yes**, cross-check | Yes | Unverified | Review | Review | $0 |
| Wikidata | Identities, websites | **Yes** | Yes | Yes | Review | Review | $0 |
| GDELT | News metadata | **Yes** | Yes | Yes | Review | Review | $0 |
| LeagueCred contract | Identities | **Yes** | No | No | No | No | $0 |
| ESPN | Origin of LeagueCred fixtures | No | No | No | No | No | n/a |
| Football-Data.co.uk | Results, odds | No | No | No | No | No | n/a |
| football-data.org | Fixtures | No | No | No | No | No | n/a |
| API-Football | Players, injuries | No | No | No | No | No | Paid |
| TheSportsDB | Metadata | No | No | No | No | No | n/a |
| The Odds API | Odds | No | Allowed by terms | Not addressed | Conditional | No | Paid |
| StatsBomb Open Data | Events, lineups | No | Allowed by terms | Not stated | **Prohibited** | **Prohibited** | $0 |
| Wyscout public dataset | Events, lineups | Not yet | Yes | Yes | Review | Yes, with credit | $0 |
| transfermarkt-datasets | Players, valuations, lineups | No | No | No | No | No | n/a |
| SkillCorner open data | Tracking samples | No | Not assessed | Not assessed | Not assessed | Not assessed | n/a |

"Review" means a licence allows it but third-party rights need a human decision. Today nothing is usable commercially or for redistribution, and exports enforce that.

## Historical player and match data

| Dataset | What it offers | Licence evidence | Verdict |
| --- | --- | --- | --- |
| **Wyscout public dataset** (Pappalardo et al., figshare) | One season across top five leagues, plus World Cup 2018 and Euro 2016 | `Teams` file reads CC BY 4.0 on figshare | **Best M3 candidate for player data.** Only 2017/18, so it cannot support current models. Lineup contents are from the paper, not inspected: figshare blocked the file check |
| **StatsBomb Open Data** | Events, lineups, selected competitions | `LICENSE.pdf` read in full. Clause 1.2 bars giving data to third parties and commercially exploiting data or derived analysis. Asks users to register | Research only at best. Excluded, since using it would taint any later commercial model |
| **OpenLigaDB** | Bundesliga goals and scorers, 2001 onward | Home page states ODbL. `/lizenz` and terms pages render client-side and were not read | Integrated for results cross-checks. Scorer data is not used. Read the terms before ML use |
| **openfootball `-full` files** | 2025-26 lineups, goals, bookings, subs, UTC offsets for three leagues | CC0 on the repository, origin unknown | **Excluded.** Round names match API-Football's format and commits are by a bot, so the origin is unproven. CC0 cannot waive rights the compilers never held |
| **transfermarkt-datasets** | 12 tables including lineups and appearances | Repository says CC0, but its README shows it is built by a scraper | **Excluded.** A CC0 label cannot waive the scraped site's rights |
| **Football-Data.co.uk** | Long history of results and odds | Disclaimer read; no data licence | Excluded unless the owner agrees in writing |

## Inventory by data type

| Type | Open and permitted today | Gap |
| --- | --- | --- |
| Results | 51,135 results, 2010 to 2026 | Six competitions have incomplete recent seasons |
| Player identity | 2,520 Wikidata players | Candidate links, not squads |
| Lineups | None | Wyscout 2017/18 only, if verified |
| Player minutes | None | No current open source found |
| Injuries | News claims only | No structured source. Coverage is partial and unverified |
| Suspensions | News claims only | Same |
| Odds | None | See below |

**Implication for M3.** Team-level models are supportable now. Player-level features are not.

## Odds design

The schema is ready and deliberately has no data.

- One row is one price, from one bookmaker, at one moment. It is never updated.
- `quoted_at` is the bookmaker's time, `observed_at` is ours, and a quote cannot post-date its observation.
- "Opening" and "closing" are not stored. They are derived at read time, since a line is only known to be closing afterwards.
- Reads go through `usable_odds`, which applies rights and `observed_at`.
- `decimal_odds` is stored as received. Margin removal is an analysis step.
- A source must be registered with verified permission. Paid sources cannot be enabled.

**No free provider is assumed.** The Odds API has readable terms but is keyed and metered, so the zero-cost limit blocks it. Football-Data.co.uk has odds but no licence. M3 can only compare against the market if one of those is resolved:

1. Ask Football-Data.co.uk's owner for written permission, or
2. Approve a paid budget. Its terms do not address ML, so read them against the use first.

Code that would use odds goes through `requireOddsSource` in `src/sources/odds/interface.ts`, which refuses every source today.

## Continuous licence checks

Each run re-reads the sentence each permission rests on. If it disappears, the `licenses` step fails, the run is marked failed, and an issue opens. Results are stored in `license_checks`. An outage is recorded but is not treated as a licence change.

## Real timestamps

Future evaluation depends on recording when things were really known. See `docs/POINT_IN_TIME.md`. For anything collected forward, `observed_at` is the proof, so collection should keep running even before a model exists. Evidence gathered today cannot be recreated later.
