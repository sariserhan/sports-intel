import type { Sql } from "postgres";

import { actualClass, loadResults, resultFor } from "../forward/settle.js";
import { linkOddsEvents } from "../sources/odds/link.js";
import { type BookQuotes, type Selection, decide, settleBet } from "./decide.js";
import { PROTOCOL_HASH, PROTOCOL_V1 } from "./protocol.js";

export class ProtocolChangedError extends Error {}

/** Idempotent, and it refuses to run on rules that differ from those registered. */
export async function registerStudy(sql: Sql, codeRef: string) {
  await sql`insert into paper_studies (id, protocol, protocol_hash, code_ref)
    values (${PROTOCOL_V1.study}, ${sql.json(PROTOCOL_V1 as never)}, ${PROTOCOL_HASH}, ${codeRef}) on conflict do nothing`;
  const [study] = await sql<{ protocol_hash: string; registered_at: Date }[]>`select protocol_hash, registered_at from paper_studies where id = ${PROTOCOL_V1.study}`;
  if (study!.protocol_hash !== PROTOCOL_HASH) throw new ProtocolChangedError(`${PROTOCOL_V1.study} was registered with different rules.`);
  return study!;
}

/**
 * Makes each match's one decision. A forecast with no price is not a bet and gets
 * no decision row at all: it stays open until a price appears or kickoff passes.
 */
export async function decidePaperBets(sql: Sql, now = new Date()) {
  const [study] = await sql<{ registered_at: Date; protocol_hash: string }[]>`select registered_at, protocol_hash from paper_studies where id = ${PROTOCOL_V1.study}`;
  if (!study) throw new ProtocolChangedError(`${PROTOCOL_V1.study} is not registered.`);
  if (study.protocol_hash !== PROTOCOL_HASH) throw new ProtocolChangedError(`${PROTOCOL_V1.study} was registered with different rules.`);
  await linkOddsEvents(sql);

  const [state] = await sql<{ paused: boolean }[]>`select paper_study_is_paused(${PROTOCOL_V1.study}) as paused`;
  if (state?.paused) return { paused: true, considered: 0, bets: 0, noEdge: 0, insufficientBooks: 0, noPrice: 0 };

  const open = await sql<{ prediction_id: string; source: string; key: string; code: string; probabilities: Record<Selection, number>; predicted_at: Date; event: string; commence: Date }[]>`
    select p.id as prediction_id, p.fixture_source_id as source, p.fixture_natural_key as key, l.competition_code as code, p.probabilities, p.predicted_at,
      l.provider_event_id as event, l.commence_time as commence
    from prediction_records p
    join current_odds_links l on l.state = 'matched' and l.fixture_natural_key = p.fixture_natural_key
    where p.evaluation_kind = 'forward_shadow' and p.model_id = ${PROTOCOL_V1.model.id} and p.market = ${PROTOCOL_V1.model.market}
      and l.competition_code = any(${sql.array([...PROTOCOL_V1.competitions], 25)})
      and l.commence_time > ${study.registered_at} and l.commence_time > ${now} and p.predicted_at < l.commence_time
      and not exists (select 1 from paper_decisions d where d.study_id = ${PROTOCOL_V1.study} and d.fixture_natural_key = p.fixture_natural_key)`;

  const counts = { paused: false, considered: open.length, bets: 0, noEdge: 0, insufficientBooks: 0, noPrice: 0 };
  for (const match of open) {
    const quotes = await sql<{ bookmaker: string; selection: Selection; price: string; observed_at: Date }[]>`
      -- A price is stored only when it changes (migrations 0023, 0024): each book's quote is its price as of
      -- the newest run in the window that lists the book, which is what the full snapshots gave.
      select distinct on (r.bookmaker, q.selection) r.bookmaker, q.selection, q.price, r.observed_at
      from (select unnest(bookmakers) as bookmaker, fixture_natural_key, observed_at from odds_event_runs
        where provider_event_id = ${match.event} and market = '1x2' and observed_at >= ${study.registered_at} and observed_at < ${match.commence} and observed_at <= ${now}) r
      cross join lateral (
        select distinct on (o.selection) o.selection, o.decimal_odds as price from odds_snapshots o
        where o.fixture_natural_key = r.fixture_natural_key and o.market = '1x2' and o.bookmaker = r.bookmaker and o.observed_at <= r.observed_at
        order by o.selection, o.observed_at desc
      ) q
      order by r.bookmaker, q.selection, r.observed_at desc`;
    if (quotes.length === 0) {
      counts.noPrice += 1;
      continue;
    }
    const books: BookQuotes[] = [...Map.groupBy(quotes, (quote) => quote.bookmaker)].map(([bookmaker, rows]) => ({
      bookmaker, prices: Object.fromEntries(rows.map((row) => [row.selection, Number(row.price)])),
    }));
    const observed = new Date(Math.max(...quotes.map((quote) => quote.observed_at.getTime())));
    const result = decide(match.probabilities, books);
    const pick = result.decision === "bet" ? result.pick : null;
    const betmgm = books.find((book) => book.bookmaker.startsWith("betmgm"))?.prices ?? null;
    await sql`insert into paper_decisions ${sql({
      study_id: PROTOCOL_V1.study, fixture_source_id: match.source, fixture_natural_key: match.key, competition_code: match.code, prediction_id: match.prediction_id,
      decision: result.decision, selection: pick?.selection ?? null, decimal_odds: pick?.price ?? null, model_probability: pick?.model ?? null,
      consensus_probability: pick?.consensus ?? null, advantage: pick?.advantage ?? null, expected_value: pick?.expectedValue ?? null,
      stake: pick ? PROTOCOL_V1.staking.stakeUsd : null, commence_time: match.commence, odds_observed_at: observed,
      detail: sql.json({ books: result.books, candidates: "candidates" in result ? result.candidates : [], betmgm, bookmakers: books.map((book) => book.bookmaker) } as never),
    } as never)} on conflict do nothing`;
    counts[result.decision === "bet" ? "bets" : result.decision === "no_edge" ? "noEdge" : "insufficientBooks"] += 1;
  }
  return counts;
}

export async function settlePaperBets(sql: Sql) {
  const open = await sql<{ id: string; key: string; selection: Selection; decimal_odds: string; stake: string; code: string; season: string; home: string; away: string }[]>`
    select d.id, d.fixture_natural_key as key, d.selection, d.decimal_odds, d.stake, d.competition_code as code, f.season_label as season, f.home_raw as home, f.away_raw as away
    from paper_decisions d
    join lateral (select * from fixture_snapshots s where s.source_id = d.fixture_source_id and s.natural_key = d.fixture_natural_key order by known_at desc limit 1) f on true
    where d.decision = 'bet' and not exists (select 1 from paper_settlements x where x.decision_id = d.id)`;
  const counts = { open: open.length, settled: 0, waiting: 0, unverified: 0, disputed: 0 };
  if (open.length === 0) return counts;
  const results = await loadResults(sql);
  for (const bet of open) {
    const found = resultFor(results, bet.code, bet.season, bet.home, bet.away, bet.key);
    if (found.state !== "result") {
      counts[found.state] += 1;
      continue;
    }
    const settled = settleBet(bet.selection, Number(bet.decimal_odds), Number(bet.stake), found.ftHome, found.ftAway);
    await sql`insert into paper_settlements (decision_id, ft_home, ft_away, outcome, won, profit, result_source_id, corroborated_by)
      values (${bet.id}, ${found.ftHome}, ${found.ftAway}, ${actualClass("1x2", found.ftHome, found.ftAway)}, ${settled.won}, ${settled.profit}, 'wikipedia-results', ${found.corroboratedBy}) on conflict do nothing`;
    counts.settled += 1;
  }
  return counts;
}
