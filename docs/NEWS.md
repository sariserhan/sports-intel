# News intelligence

Turns football headlines into attributed claims. Each claim records what an article said and how firmly. It is never treated as a fact about the world.

## Pipeline

```
GDELT 15-minute file → football filter → news_evidence → rules → news_events → fixture links
     (20 MB, discarded)   (kept, versioned)  (append-only)          (append-only)
```

**Why the raw files, not the DOC API.** The API answered 429 from this host even at seven-second spacing. The static files need no key and have no published limit.

**What is stored.** URL, publisher, headline, and times. Article bodies are never fetched. GDELT's grant covers its dataset, not publishers' text, so commercial use and redistribution stay blocked.

## What a claim holds

| Field | Meaning |
| --- | --- |
| `team_ref`, `player_ref` | Canonical ids, only when confidently resolved |
| `category` | `official_announcement`, `injury`, `recovery`, `suspension`, `expected_lineup`, `confirmed_lineup`, `manager_press`, `transfer_rumor` |
| `certainty` | How firmly the article states it |
| `confidence` | How sure the extractor is that it read the headline correctly |
| `url`, `publisher` | Original source |
| `source_published_at` | The article's stated time, or null. Publishers can change this |
| `known_at` | When GDELT first saw it |
| `first_observed_at` | When this system received it |
| `evidence` | The rule, matched text, and hedge word |
| `news_event_fixtures` | The team's matches in the next 14 days. A link means "may be relevant" |

`certainty` and `confidence` are different things. A rumour can be read with high confidence and still be only a rumour.

Availability is kept apart from rumour. `usable_availability_claims` returns only injury, recovery, suspension, and confirmed-lineup claims that are `confirmed` or `reported`. Repetition cannot promote a rumour into it.

A `confirmed_lineup` with `reported` certainty means a third party says the lineup is confirmed. The category is the topic; the certainty says who is vouching for it.

## How certainty is decided

1. A denial word gives `disputed`.
2. A hedge such as "could" or "keen on" gives `rumored`.
3. Any transfer claim is `rumored`, unless it states a completed move ("signs", "extends").
4. An unhedged item on the club's own site gives `confirmed`.
5. Anything else is `reported`.

**Only a club's official domain, from Wikidata, can confirm.** A third-party headline saying "Confirmed:" is `reported`. The database enforces this with a constraint. A domain shared by two clubs is treated as no one's.

**Injury impact is not modelled.** No column can hold a severity, duration, or effect, and no number is inferred.

## False-positive defences

These came from reading real output.

| Problem | Example | Defence |
| --- | --- | --- |
| Place names | "Liverpool police officer suspended" | Requires a football word, path, or publisher |
| Other clubs with the name | Uruguay's Liverpool; "Prince Amoako Junior" matching Atlético Junior | Only clubs with a verified Wikidata identity are matched |
| Opponents | "Chelsea injury blow ahead of Sunderland clash" | On availability topics, clubs after "ahead of" or "vs" are ignored |
| Official sites naming rivals | "pre-Arsenal press conference" on liverpoolfc.com | An official site speaks only for its own club |
| Namesakes | Two players called John Smith | Resolves to neither |

## Measured quality

**Current figures, rules-3 on a blind set of 220 headlines with 48 events.** The labels were committed with the frozen rules before the extractor ran on them (`bdcba88`).

| Measure | rules-2 | rules-3 |
| --- | ---: | ---: |
| True positives | 19 | 21 |
| False positives | 4 | 4 |
| Precision | 83% | 84% |
| Recall | 40% | 44% |
| Rumours marked confirmed | 0 | 0 |

Intervals are wide at this size: rules-3 precision is roughly 65% to 94%, and recall 31% to 58%. One person labelled both sets, and that person wrote the rules.

**Corrections to earlier figures.**

- M2 reported 14 of 14 precision. On this larger set it is about 83%, so that figure was lucky.
- Recall on the set rules-3 was tuned on rose to 67%, but only to 44% on unseen data. Tuning-set scores overstate quality.

**rules-4** is rules-3 with one safety fix: "want to sign" no longer counts as a completed move. Scored once, that bug affected 3 headlines. The fix was made after seeing this set, so it has no blind figure of its own.

**rules-5** (2 Dec 2026) is rules-4 with one attribution fix. A headline naming two clubs makes a claim for each, and the second club's squad search fell back to every known player, so "Bayern Munich's Tom Bischof on … Harry Kane's injury and title rivals Borussia Dortmund" became a Dortmund injury claim for Kane. Now an injury, recovery or suspension claim is dropped for a club when the player belongs to another club that the headline also names. Transfers are left alone, and so is a player whose listed club is not in the headline, because squads lag loans and transfers. On the 20,191 stored headlines it removed 13 claims, all wrong, and changed nothing else; both labelled sets score the same. A new version re-reads every stored headline on its first run, and readers switch to it then.

The first set, `news-golden.json`, is now a regression test. The second, `news-golden-v2.json`, has been seen, so a later version needs a third blind sample.

Most misses are manager stories with no keyword, and headlines that imply a move without a transfer word. Coach identities from Wikidata could help with the first.

## Why no LLM yet

The rule is to add an LLM only for a measurable gain within cost limits. The potential gain is real, since recall is low. But any hosted LLM is a paid API, and the limit is zero. No model yet shows that news helps predictions, so better extraction has no proven value yet.

## Known limits

- English-language headlines, in effect. The GKG feed used here is the English one.
- Headlines only, so a story's detail is invisible.
- Syndicated copies count as separate articles. Claims are not deduplicated across publishers.
- GDELT sees what it crawls. A claim's absence means nothing.
- Wikidata links are candidates, not squads. A departed player can still be matched.
- 13 domestic European leagues only.
- Collection began on 2026-11-06, with a backfill to 2026-11-02.

## Pre-match check on the dashboard

Before a pick may go on a slip, `src/dashboard/check.ts` checks it. Nothing here changes a model's probabilities, and none of it is tested yet.

Shown for both sides: league position, games played, W-D-L, points, goal difference, the home side's home record and the away side's away record, a streak of three or more (won, drawn, lost, unbeaten, without a win), hot (11 or more points from the last 5) or cold (4 or fewer), and the team news first seen in the 7 days before kickoff.

A pick is held back, and listed under "Held back" with the reason, when the side it backs:

- has an injury or suspension claim that is reported or confirmed and names the player, or that the club itself confirmed, and no later return-from-injury headline for that player;
- is cold, or has lost three in a row;
- or meets a hot opponent.

Unnamed injury news ("Arsenal injury update") and rumours are shown, never blocking. Streaks and heat are only claimed when every result a club has played this season is dated, since an undated match could sit anywhere in a run. A club the news feed cannot be matched to is shown as not checked, not as having no news. Headlines are claims, not an injury list: we cannot tell whether a player is a key one.

## Local press (research/press.py)

A second, simpler news reader for the Build a slip page, separate from the claims pipeline above.

- **Sources.** Free RSS feeds from each league's own country, in its own language: Gazzetta, Corriere dello Sport and ANSA (Italy); Marca, AS and Mundo Deportivo (Spain); kicker and Sportschau (Germany); L'Equipe and RMC (France); BBC and the Guardian (England, Scotland); VI and NU.nl (Netherlands); Record and Maisfutebol (Portugal); A Spor and Sabah (Turkey); Sporza and HLN (Belgium); NRK, VG, SVT, DR, ORF, Gazzetta.gr, ge and UOL, and Olé. ESPN's news API covers the American sports, MLS and Saudi Arabia. A UEFA cup game reads every country's feeds.
- **Kept.** Headline, link, publisher, language and time, as with GDELT; never the article. The summary is kept only to drop other sports (futsal, basketball, women's sides) and is never shown.
- **Matching.** Headlines only, accent-folded, against each club's name without FC/AS/..., a distinctive first word, and a hand list of what papers call the big clubs (Juve, Barça, BVB, Fener). A longer name of another club is masked first, so "Juve Stabia" is not Juventus. Summaries are not matched: they name the next opponent or a rival too often.
- **Tags.** Keyword stems in each language for injury, ban, coach, fans and crisis. These are crude and untested.
- **Use.** Shown under each game and in Evaluate, with a translation link. No headline changes a chance.
- **Hold-back (owner's rule, 5 Dec 2026).** In football, a side whose papers report fan unrest (booing, protests, an away-fan ban, a boycott), a coach under threat or a crisis in the week before kickoff is held back from the engine's slips, like a cold run (`press.holds`, applied by `weekly.py`, so the press is read before the picks are built). A headline naming both teams speaks of the first one named; a ban or protest that is lifted or called off holds no one; two-letter names (OM, AZ) count only in capitals. Injuries and bans are shown, not held: most big clubs have one every week. The rule is untested. `review.py` archives the legs it alone held (`press_held`) and scores them in `review.json`: if they win as often as their price says, the rule costs picks for nothing and should go.
