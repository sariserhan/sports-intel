import { changedGroups } from "../db/transfer-cache.js";
import type { Sql } from "postgres";

import { assertUse } from "../registry/sources.js";
import { COMPETITION_TO_LEAGUE, STUDY_COMPETITIONS } from "../sources/openfootball/catalog.js";
import { teamKey } from "../export/modeling.js";
import { disputedPairs } from "../reports/crosscheck.js";
import { matchKey } from "./names.js";

/** The competitions forward forecasts cover. Each needs a schedule and a fresh result feed. */
export const FORWARD_COMPETITIONS = ["en.1", "es.1", "it.1", "de.1", "fr.1", "tr.1", "nl.1", "pt.1", "gr.1", "sco.1"] as const;

/** A league with no played result this recently is stale, however recently a page changed. */
export const MAX_RESULT_AGE_DAYS = 10;
/** Share of matches that should have been played which must have a result. */
export const MIN_RESULT_COVERAGE = 0.9;
/** A match this recent may simply not be entered yet. */
const REPORTING_LAG_DAYS = 2;

type Schedule = { source: string; key: string; code: string; season: string; date: string | null; time: string | null; home: string; away: string; status: string; ft_home: number | null; ft_away: number | null; ht_home: number | null; ht_away: number | null };
type WikiResult = { code: string; season: string; home: string; away: string; ft_home: number; ft_away: number; known_at: Date };

function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function pairKey(code: string, season: string, home: string, away: string) {
  return `${code}|${season}|${matchKey(code, home)}|${matchKey(code, away)}`;
}

/** The latest stated schedule for each match, preferring the country files that upstream edits. */
async function loadSchedule(sql: Sql, seasons: readonly string[]) {
  const rows = await sql<Schedule[]>`
    select source_id as source, natural_key as key, competition_code as code, season_label as season, kickoff_local_date::text as date, kickoff_local_time::text as time,
      home_raw as home, away_raw as away, status, ft_home, ft_away, ht_home, ht_away
    from fixtures_as_of('infinity')
    where source_id in ('openfootball-country', 'openfootball-football-json') and competition_code = any(${sql.array([...FORWARD_COMPETITIONS], 25)})
      and season_label = any(${sql.array([...seasons], 25)})`;
  const byPair = new Map<string, Schedule>();
  for (const row of rows.sort((left, right) => (left.source === "openfootball-country" ? 1 : 0) - (right.source === "openfootball-country" ? 1 : 0))) {
    const key = pairKey(row.code, row.season, row.home, row.away);
    const previous = byPair.get(key);
    // An undated row must not overwrite a dated one.
    if (!previous || row.date) byPair.set(key, previous && !row.date ? previous : row);
  }
  return byPair;
}

/** LeagueCred's slug for each forecast league, and back. */
const LEAGUE_CODE = new Map(FORWARD_COMPETITIONS.map((code) => [COMPETITION_TO_LEAGUE[code]!, code]));

/** LeagueCred names a European season by its first year; the schedule writes 2026-27. */
export function seasonLabel(providerSeason: string) {
  const year = Number(providerSeason);
  return Number.isInteger(year) && /^\d{4}$/.test(providerSeason) ? `${year}-${String(year + 1).slice(2)}` : providerSeason;
}

type ContractResult = { code: string; season: string; home: string; away: string; ft_home: number; ft_away: number; date: string; known_at: Date };

/**
 * Finished matches from LeagueCred's contract, each under its upstream's rights. Unlike a
 * Wikipedia row these carry the observed kickoff, so the date comes from the match itself.
 */
async function loadLeagueCredResults(sql: Sql): Promise<ContractResult[]> {
  const rows = await sql<{ slug: string; season: string; home: string; away: string; ft_home: number; ft_away: number; date: string; known_at: Date }[]>`
    select competition_code as slug, season_label as season, home_raw as home, away_raw as away, ft_home, ft_away,
      (kickoff_utc at time zone 'UTC')::date::text as date, known_at
    from fixtures_as_of('infinity')
    where source_id = 'leaguecred-contract' and status = 'finished' and kickoff_utc is not null
      and ft_home is not null and ft_away is not null and source_allows(rights_source_id, 'ml_training')
      and competition_code = any(${sql.array([...LEAGUE_CODE.keys()], 25)})`;
  return rows.map((row) => ({ ...row, code: LEAGUE_CODE.get(row.slug)!, season: seasonLabel(row.season) }));
}

async function loadWikiResults(sql: Sql) {
  return sql<WikiResult[]>`
    select competition_code as code, season_label as season, home_raw as home, away_raw as away, ft_home, ft_away, known_at
    from fixtures_as_of('infinity') where source_id = 'wikipedia-results' and status = 'finished'
      and home_raw not like '[[%' and away_raw not like '[[%'`;
}

export type LeagueFreshness = {
  code: string; asOf: string; lastResultDate: string | null; expectedPlayed: number; haveResult: number; status: "fresh" | "stale"; reason: string | null;
};

/** Pure, so the rule can be tested. Nothing here looks at when a source last changed. */
export function judgeFreshness(code: string, asOf: string, played: ReadonlyArray<{ date: string; hasResult: boolean }>): LeagueFreshness {
  const lastResultDate = played.filter((match) => match.hasResult).map((match) => match.date).sort().at(-1) ?? null;
  const horizon = addDays(asOf, -REPORTING_LAG_DAYS);
  const due = played.filter((match) => match.date <= horizon);
  const haveResult = due.filter((match) => match.hasResult).length;
  const oldest = addDays(asOf, -MAX_RESULT_AGE_DAYS);
  let reason: string | null = null;
  if (!lastResultDate) reason = "no result on record";
  else if (lastResultDate < oldest) reason = `newest result is ${lastResultDate}`;
  else if (due.length && haveResult / due.length < MIN_RESULT_COVERAGE) reason = `only ${haveResult} of ${due.length} due matches have a result`;
  return { code, asOf, lastResultDate, expectedPlayed: due.length, haveResult, status: reason ? "stale" : "fresh", reason };
}

/**
 * A bookmaker's kickoff is observed and the schedule's date is often a round's nominal
 * one, so a linked match takes the observed date before any feature is computed.
 */
export function moveKickoff(row: Pick<Schedule, "date">, commence: Date) {
  const observed = commence.toISOString().slice(0, 10);
  return { date: observed, moved: row.date !== observed, source: "provider" as const, scheduleDate: row.date };
}

async function applyProviderKickoffs(sql: Sql, schedule: Map<string, Schedule>) {
  const links = await sql<{ key: string; commence: Date }[]>`select fixture_natural_key as key, commence_time as commence from current_odds_links where state = 'matched'`;
  const byKey = new Map(links.map((link) => [link.key, link.commence]));
  const kickoffs: Record<string, { source: string; scheduleDate: string | null; observedDate: string }> = {};
  for (const row of schedule.values()) {
    const commence = byKey.get(row.key);
    if (!commence) continue;
    const moved = moveKickoff(row, commence);
    kickoffs[row.key] = { source: moved.source, scheduleDate: moved.scheduleDate, observedDate: moved.date };
    row.date = moved.date;
  }
  return kickoffs;
}

export type ForwardData = {
  kickoffs: Record<string, { source: string; scheduleDate: string | null; observedDate: string }>;
  history: Array<Record<string, unknown>>;
  upcoming: Array<Record<string, unknown>>;
  skips: Array<{ source: string; key: string; code: string; date: string | null; reason: string; detail: Record<string, unknown> }>;
  freshness: LeagueFreshness[];
  join: { wikiRows: number; dated: number; undated: number; unmatchedNames: string[]; duplicates: number; disagreements: number; disputed: string[]; leaguecredRows: number; leaguecredAdded: number };
};

/**
 * Builds what a forward forecast may see. Primary results come through the rights
 * boundary; Wikipedia fills the months after they stopped, dated by the schedule.
 * A result with no reliable date is left out rather than guessed.
 */
export async function buildForwardData(sql: Sql, today: Date, horizonDays = 4): Promise<ForwardData> {
  assertUse("openfootball-football-json", "ml_training");
  assertUse("wikipedia-results", "ml_training");
  assertUse("openfootball-country", "ml_training");
  const asOf = today.toISOString().slice(0, 10);

  const aliases = await sql<{ scope: string; raw_value: string; canonical_ref: string }[]>`
    select scope, raw_value, canonical_ref from current_aliases
    where entity_type = 'team' and source_id = 'openfootball-football-json' and state = 'resolved'`;
  const resolved = new Map(aliases.map((alias) => [`${alias.scope}|${alias.raw_value}`, alias.canonical_ref]));

  type Primary = { natural_key: string; code: string; season: string; round: string | null; stage: string | null; date: string; time: string | null; home: string; away: string; ft_home: number; ft_away: number; ht_home: number | null; ht_away: number | null };
  const query = sql<Primary[]>`
    select natural_key, competition_code as code, season_label as season, round, stage, kickoff_local_date::text as date, kickoff_local_time::text as time,
      home_raw as home, away_raw as away, ft_home, ft_away, ht_home, ht_away
    from training_results(${today}, 'ml_training', 'historical_replay')
    where competition_code <> all(${sql.array([...STUDY_COMPETITIONS], 25)})
    order by kickoff_local_date, natural_key`;
  const primary = process.env.INTEL_CACHE_KEY
    ? await changedGroups<Primary>(sql, "history", query, "month")
    : await query;

  // Every club name history knows, per competition, so a new spelling still finds it.
  const historyName = new Map<string, string>();
  for (const row of primary) for (const name of [row.home, row.away]) historyName.set(`${row.code}|${matchKey(row.code, name)}`, name);
  const keyFor = (code: string, raw: string) => {
    const known = historyName.get(`${code}|${matchKey(code, raw)}`) ?? raw;
    return teamKey(known, resolved.get(`${COMPETITION_TO_LEAGUE[code] ?? ""}|${known}`));
  };

  const history: Array<Record<string, unknown>> = primary.map((row) => ({ ...row, home_key: keyFor(row.code, row.home), away_key: keyFor(row.code, row.away), origin: "primary", is_future: 0 }));
  const seen = new Map(primary.map((row) => [pairKey(row.code, row.season, row.home, row.away), row]));

  const seasons = [...new Set(["2026-27", "2025-26"])];
  const schedule = await loadSchedule(sql, seasons);
  const kickoffs = await applyProviderKickoffs(sql, schedule);
  const wiki = await loadWikiResults(sql);
  const resultFor = new Map(wiki.map((row) => [pairKey(row.code, row.season, row.home, row.away), row]));

  // Two sources disagree on these. Neither can be preferred, so the match is left out.
  const disputed = await disputedPairs(sql);
  const leaguecred = await loadLeagueCredResults(sql);
  const join = { wikiRows: wiki.length, dated: 0, undated: 0, unmatchedNames: [] as string[], duplicates: 0, disagreements: 0, disputed: [] as string[], leaguecredRows: leaguecred.length, leaguecredAdded: 0 };
  for (const row of wiki) {
    const key = pairKey(row.code, row.season, row.home, row.away);
    const fixture = schedule.get(key);
    if (disputed.has(`${row.code}|${matchKey(row.code, row.home)}|${matchKey(row.code, row.away)}`)) {
      join.disputed.push(`${row.code}: ${row.home} v ${row.away}`);
      continue;
    }
    const already = seen.get(key);
    if (already) {
      join.duplicates += 1;
      if (already.ft_home !== row.ft_home || already.ft_away !== row.ft_away) join.disagreements += 1;
      continue;
    }
    // A schedule dated after the page says it had the result has moved, so its date is not trusted.
    if (!fixture?.date || fixture.date > row.known_at.toISOString().slice(0, 10)) {
      join.undated += 1;
      if (!fixture) join.unmatchedNames.push(`${row.code}: ${row.home} v ${row.away}`);
      continue;
    }
    join.dated += 1;
    history.push({
      natural_key: `wiki|${key}`, code: row.code, season: row.season, round: null, stage: null, date: fixture.date, time: fixture.time,
      home: row.home, away: row.away, ft_home: row.ft_home, ft_away: row.ft_away, ht_home: null, ht_away: null,
      home_key: keyFor(row.code, row.home), away_key: keyFor(row.code, row.away), origin: "wikipedia", is_future: 0,
    });
  }

  // LeagueCred last, so it only fills what history and Wikipedia do not already hold.
  for (const row of leaguecred) {
    const key = pairKey(row.code, row.season, row.home, row.away);
    if (disputed.has(`${row.code}|${matchKey(row.code, row.home)}|${matchKey(row.code, row.away)}`)) {
      join.disputed.push(`${row.code}: ${row.home} v ${row.away}`);
      continue;
    }
    const already = seen.get(key) ?? resultFor.get(key);
    if (already) {
      join.duplicates += 1;
      if (already.ft_home !== row.ft_home || already.ft_away !== row.ft_away) join.disagreements += 1;
      continue;
    }
    // Only a match the schedule knows can count towards its league's freshness.
    if (!schedule.has(key)) {
      join.unmatchedNames.push(`${row.code}: ${row.home} v ${row.away}`);
      continue;
    }
    if (row.date > asOf || row.known_at > today) continue;
    join.leaguecredAdded += 1;
    resultFor.set(key, { code: row.code, season: row.season, home: row.home, away: row.away, ft_home: row.ft_home, ft_away: row.ft_away, known_at: row.known_at });
    history.push({
      natural_key: `leaguecred|${key}`, code: row.code, season: row.season, round: null, stage: null, date: row.date, time: null,
      home: row.home, away: row.away, ft_home: row.ft_home, ft_away: row.ft_away, ht_home: null, ht_away: null,
      home_key: keyFor(row.code, row.home), away_key: keyFor(row.code, row.away), origin: "leaguecred", is_future: 0,
    });
  }

  const freshness = FORWARD_COMPETITIONS.map((code) => {
    const played = [...schedule.entries()].flatMap(([key, row]) => {
      if (row.code !== code || row.season !== "2026-27" || !row.date || row.date > asOf) return [];
      return [{ date: row.date, hasResult: seen.has(key) || resultFor.has(key) }];
    });
    return judgeFreshness(code, asOf, played);
  });
  const status = new Map(freshness.map((entry) => [entry.code, entry]));

  const historyTeams = new Set(history.flatMap((row) => [row.home_key as string, row.away_key as string]));
  const upcoming: ForwardData["upcoming"] = [];
  const skips: ForwardData["skips"] = [];
  const last = addDays(asOf, horizonDays);
  for (const [key, row] of schedule) {
    if (row.season !== "2026-27" || row.source !== "openfootball-country" || seen.has(key) || resultFor.has(key)) continue;
    if (!row.date) {
      skips.push({ source: row.source, key: row.key, code: row.code, date: null, reason: "no_fixture_date", detail: {} });
      continue;
    }
    if (row.date <= asOf || row.date > last) continue;
    const homeKey = keyFor(row.code, row.home);
    const awayKey = keyFor(row.code, row.away);
    const league = status.get(row.code)!;
    if (league.status === "stale") {
      skips.push({ source: row.source, key: row.key, code: row.code, date: row.date, reason: "stale_results", detail: { ...league } });
    } else if (!historyTeams.has(homeKey) || !historyTeams.has(awayKey)) {
      skips.push({ source: row.source, key: row.key, code: row.code, date: row.date, reason: "team_without_history", detail: { home: row.home, away: row.away } });
    } else {
      upcoming.push({
        natural_key: row.key, code: row.code, season: row.season, round: null, stage: null, date: row.date, time: row.time, home: row.home, away: row.away,
        ft_home: 0, ft_away: 0, ht_home: null, ht_away: null, home_key: homeKey, away_key: awayKey, origin: "schedule", is_future: 1,
      });
    }
  }
  return { history, upcoming, skips, freshness, join, kickoffs };
}

export async function recordFreshness(sql: Sql, freshness: readonly LeagueFreshness[]) {
  for (const entry of freshness) {
    await sql`insert into freshness_checks (competition_code, as_of_date, last_result_date, expected_played, have_result, status, reason)
      values (${entry.code}, ${entry.asOf}, ${entry.lastResultDate}, ${entry.expectedPlayed}, ${entry.haveResult}, ${entry.status}, ${entry.reason})`;
  }
}
