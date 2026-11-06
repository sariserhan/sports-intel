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

Blind test: 170 headlines from days the rules were not tuned on, labelled from headline and publisher only, before the extractor ran. See `tests/fixtures/news-golden.json`.

| Measure | Result |
| --- | --- |
| Gold events | 30 |
| Precision | 14 of 14 (95% interval about 77% to 100%) |
| Recall | 14 of 30, 47% (95% interval about 30% to 64%) |
| Category correct | 14 of 14 |
| Certainty correct | 12 of 14 |
| Team correct | 14 of 14 |
| Wrong-team events | 0 |
| Rumours marked confirmed | 0 |

**Read this as a small sample.** One person labelled it, and the same person wrote the rules. Precision here is for headlines the rules matched, so treat it as promising rather than established.

**Recall is the real weakness.** The extractor misses roughly half of events, usually when a headline implies something without a rule word. Examples: "Real Madrid set to win race to land Man Utd wonderkid", and "Arsenal injury update" from a general publisher that fails the football gate.

Do not tune the rules against this set: it is the only blind measure. A later rule version needs a new blind sample.

## Why no LLM yet

M2's rule was to add an LLM only for a measurable gain within cost limits. The potential gain is real, since recall is low. But any hosted LLM is a paid API and M2's limit is zero. If that limit changes, compare it against this blind set, and use a fresh sample for the final figure.

## Known limits

- English-language headlines, in effect. The GKG feed used here is the English one.
- Headlines only, so a story's detail is invisible.
- Syndicated copies count as separate articles. Claims are not deduplicated across publishers.
- GDELT sees what it crawls. A claim's absence means nothing.
- Wikidata links are candidates, not squads. A departed player can still be matched.
- 13 domestic European leagues only.
- Collection began on 2026-11-06, with a backfill to 2026-11-02.
