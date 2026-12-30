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

## Current results (M4 audit, 2026-11-06)

Needed for forward forecasts: Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Süper Lig.

| Source | Leagues | Newest result seen | Key | Research | ML | Commercial | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Wikipedia matrices** | All six | 2 Nov (Turkey 25 Oct) | No | CC BY-SA | Allowed by licence | Attribution and share-alike; league rights need review | **Integrated** |
| **OpenLigaDB** | Bundesliga, Premier League, La Liga | 1 Nov | No | ODbL | Unverified: terms page unreadable | Share-alike; needs review | **Integrated as cross-check only** |
| openfootball | All six | 20 Sep | No | CC0 | CC0 | Review | Integrated, stale |
| football-data.org | Five of six; no Süper Lig | Not tested | Yes | Terms have no ban found | Not addressed | Not addressed | Candidate. Free tier scores are delayed |
| Football-Data.co.uk | All six | 2 Nov | No | No licence | No licence | No licence | **Quarantined** |
| ESPN | All six | n/a | No | No licence | No licence | No licence | **Quarantined** |

Limits of the integrated feeds:

- **Wikipedia cells have no dates.** Dates come from the schedule. A schedule date after the page's own revision date means the match moved, so that result is left out.
- **Both main feeds are volunteer-edited.** Any cell can be wrong or vandalised, so recent results are compared across independent feeds. A match they disagree on is excluded unless a recorded resolution settles it.
- **Licensing review for Wikipedia-derived results.** CC BY-SA 4.0 needs attribution, and share-alike applies to adapted material. Exports carry the citation. Whether a database of bare scores counts as adapted material is a legal question, so commercial use and redistribution stay blocked.
- **Freshness uses the newest match with a result, never a page's edit time.** Turkey's page was edited on 28 Oct, but its newest result is 25 Oct, so it is stale.

## Odds sources (M4 audit, 2026-11-06)

Read from each provider's own pages unless marked.

| Provider | Free tier | Historical | Soccer coverage | BetMGM | Refresh | Storage | ML | Commercial | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **The Odds API** | 500 credits a month, no card | Paid only. Snapshots from June 2020, every 5 to 10 minutes | All six | Yes: `us`, `ca`, `se` regions; not confirmed for each soccer league | Not stated on pages read | **Explicitly allowed, indefinitely** | **Explicitly allowed** | Allowed in products; no reselling as a raw feed | **Adapter built. Needs your key** |
| OddsPapi | Vendor blog says 250 requests a month | Vendor says free. Unverified | Claims 300+ books | Not confirmed | Not stated | Not addressed | Not addressed | No reselling as a standalone product | Second candidate. Ask them about ML first |
| Odds-API.io | New free keys are paused | Paid | Every sport | Yes | Not read | Not addressed | "Data modeling" allowed | No reselling without consent | Rejected: from £49 a month |
| SportsGameOdds | 2.5k objects a month, 8 leagues; no Premier League | Paid | Paid for soccer leagues | Yes | 10 minutes on free | No bulk redistribution | Barred only if it competes | Limited | Rejected: free plan may need payment details, and trials can convert to charges |
| football-data.org odds | Paid add-on, €15 a month | n/a | n/a | n/a | n/a | n/a | n/a | n/a | Rejected: paid |
| API-Football | Page refused automated reading | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | Not verified |
| Football-Data.co.uk | Free download, no licence | Long history, with closing odds and BetMGM columns | All six | Yes | Weekly-ish | No licence | No licence | No licence | **Quarantined.** See `docs/REQUESTS.md` |

**The plan for The Odds API.** Credits cost markets times regions. One market (`h2h`) in two regions (`us`, `eu`) across five leagues costs 10 a run, or about 310 a month against a ceiling of 500. Each UTC day gets the remaining monthly balance divided by the days left (including today), rounded down. Prices, score checks and other books share that allowance, including reruns. Turkey is left out while its results are stale. Over/under is left out to stay inside that. The adapter stops at the ceiling and cannot spend money, because the Starter plan has no overage.

**What that cannot give.** One snapshot a day is not a closing line. Closing-line value needs a snapshot just before each kickoff, and the free tier cannot afford that across six leagues. Historical comparison needs a paid plan.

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
