import type { Sql } from "postgres";

import { matchKey } from "../../forward/names.js";

/** Provider spellings, to the name schedules use. Checked by hand, never fuzzy. */
export const ODDS_NAME_BRIDGE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "en.1": { "Brighton and Hove Albion": "Brighton & Hove Albion FC" },
  "es.1": {
    "Alavés": "Deportivo Alavés",
    "Athletic Bilbao": "Athletic Club",
    "Deportivo La Coruña": "RC Deportivo La Coruña",
    "Espanyol": "RCD Espanyol de Barcelona",
  },
  "fr.1": {
    "Angers": "Angers SCO",
    "Brest": "Stade Brestois 29",
    "Lille": "Lille OSC",
    "Lyon": "Olympique Lyonnais",
    "Marseille": "Olympique de Marseille",
    "Paris Saint Germain": "Paris Saint-Germain FC",
    "RC Lens": "Racing Club de Lens",
    "Rennes": "Stade Rennais FC 1901",
    "Strasbourg": "RC Strasbourg Alsace",
    "Troyes": "ES Troyes AC",
  },
  "it.1": { "Fiorentina": "ACF Fiorentina", "Genoa": "Genoa CFC" },
  "de.1": { "Bayern Munich": "FC Bayern München" },
};

type Fixture = { source: string; key: string; home: string; away: string; date: string | null };
type Event = { id: string; code: string; home: string; away: string; commence: Date };

const DAY_MS = 86_400_000;

function oddsKey(code: string, raw: string) {
  return matchKey(code, ODDS_NAME_BRIDGE[code]?.[raw] ?? raw);
}

/** Clubs meet at home once a season, so a pairing this close in time is the same match, moved. */
const MOVED_WINDOW_DAYS = 21;

/**
 * Both clubs must match exactly. A date within a day and a half is normal, since
 * local and UTC dates differ. Further out it means the match moved, which is recorded.
 * More than one candidate is quarantined, never chosen.
 */
export function linkEvent(event: Event, fixtures: readonly Fixture[]) {
  const home = oddsKey(event.code, event.home);
  const away = oddsKey(event.code, event.away);
  const distance = (fixture: Fixture) => Math.abs(Date.parse(`${fixture.date}T12:00:00Z`) - event.commence.getTime());
  const pairs = fixtures.filter((fixture) => matchKey(event.code, fixture.home) === home && matchKey(event.code, fixture.away) === away && fixture.date !== null);
  const near = pairs.filter((fixture) => distance(fixture) <= 1.5 * DAY_MS);
  const candidates = near.length ? near : pairs.filter((fixture) => distance(fixture) <= MOVED_WINDOW_DAYS * DAY_MS);
  if (candidates.length === 1) return { state: "matched" as const, fixture: candidates[0]!, moved: near.length === 0 };
  return { state: candidates.length ? "ambiguous" as const : "unmatched" as const, fixture: null, candidates: candidates.length, moved: false };
}

export async function linkOddsEvents(sql: Sql) {
  const events = await sql<{ id: string; code: string; home: string; away: string; commence: Date }[]>`
    select distinct on (provider_event_id) provider_event_id as id, competition_code as code, home_raw as home, away_raw as away, commence_time as commence
    from odds_snapshots order by provider_event_id, observed_at desc`;
  const fixtures = await sql<(Fixture & { code: string })[]>`
    select source_id as source, natural_key as key, competition_code as code, home_raw as home, away_raw as away, kickoff_local_date::text as date
    from fixtures_as_of('infinity') where source_id = 'openfootball-country' and season_label = '2026-27'`;
  const current = new Map((await sql<{ provider_event_id: string; state: string; fixture_natural_key: string | null }[]>`
    select provider_event_id, state, fixture_natural_key from current_odds_links`).map((row) => [row.provider_event_id, `${row.state}|${row.fixture_natural_key}`]));
  const byCode = Map.groupBy(fixtures, (fixture) => fixture.code);

  const counts = { events: events.length, matched: 0, ambiguous: 0, unmatched: 0, changed: 0 };
  for (const event of events) {
    const link = linkEvent(event, byCode.get(event.code) ?? []);
    counts[link.state] += 1;
    if (current.get(event.id) === `${link.state}|${link.fixture?.key ?? null}`) continue;
    await sql`insert into odds_event_links (provider_event_id, competition_code, state, fixture_source_id, fixture_natural_key, home_raw, away_raw, commence_time, detail)
      values (${event.id}, ${event.code}, ${link.state}, ${link.fixture?.source ?? null}, ${link.fixture?.key ?? null}, ${event.home}, ${event.away}, ${event.commence}, ${sql.json({ moved: link.moved, schedule_date: link.fixture?.date ?? null })})`;
    counts.changed += 1;
  }
  return counts;
}
