import type { Sql } from "postgres";

import { COMPETITION_TO_LEAGUE } from "../sources/openfootball/catalog.js";
import { clubKey } from "./logos.js";

export type NewsCategory = "injury" | "recovery" | "suspension" | "expected_lineup" | "confirmed_lineup" | "manager_press" | "transfer_rumor" | "official_announcement";
export type NewsItem = {
  team: string; category: NewsCategory; certainty: "confirmed" | "reported" | "rumored" | "disputed";
  headline: string; url: string; publisher: string | null; player: string | null; seenAt: Date;
};
/** Each side's headlines before kickoff, and whether the side could be looked up at all. */
export type MatchNews = { home: NewsItem[]; away: NewsItem[]; linked: { home: boolean; away: boolean } };

/** Headlines older than this before kickoff are history, not team news. */
export const NEWS_WINDOW_DAYS = 7;
const DAY_MS = 86_400_000;
const PER_SIDE = 8;

/** Read as "is this player available": injury and suspension against, recovery for. */
export const AVAILABILITY = new Set<NewsCategory>(["injury", "suspension", "recovery"]);

const sameStory = (headline: string) => headline.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * One side's headlines in the week before kickoff, newest first. The same headline
 * carried by many outlets is one story. Nothing seen after kickoff counts.
 */
export function newsBefore(items: readonly NewsItem[], team: string, kickoff: Date) {
  const from = kickoff.getTime() - NEWS_WINDOW_DAYS * DAY_MS;
  const stories = new Map<string, NewsItem>();
  for (const item of [...items].sort((a, b) => b.seenAt.getTime() - a.seenAt.getTime())) {
    const at = item.seenAt.getTime();
    if (item.team !== team || at < from || at > kickoff.getTime()) continue;
    const key = `${item.category}|${sameStory(item.headline)}`;
    if (!stories.has(key)) stories.set(key, item);
  }
  return [...stories.values()].slice(0, PER_SIDE);
}

type Upcoming = { key: string; code: string; home: string; away: string; kickoff: Date | null };

/**
 * Team news from the daily GDELT headlines, already sorted by the rules in src/news.
 * A schedule name reaches a news claim through the team mapping that joins it to its
 * LeagueCred team, the same way logos do. A club with no mapping is reported as not
 * checked rather than as having no news.
 */
export async function loadNews(sql: Sql, matches: readonly Upcoming[], now: Date): Promise<Map<string, MatchNews>> {
  const due = matches.filter((match) => match.kickoff && match.kickoff.getTime() > now.getTime() - DAY_MS);
  if (due.length === 0) return new Map();
  const scopes = [...new Set(due.map((match) => COMPETITION_TO_LEAGUE[match.code]).filter((scope): scope is string => Boolean(scope)))];
  const aliases = await sql<{ scope: string; name: string; team: string }[]>`
    select scope, raw_value as name, canonical_ref as team from current_aliases
    where entity_type = 'team' and source_id = 'openfootball-football-json' and state = 'resolved' and scope = any(${sql.array(scopes, 25)})`;
  const codeOf = new Map(Object.entries(COMPETITION_TO_LEAGUE).map(([code, scope]) => [scope, code]));
  const teamOf = new Map(aliases.map((row) => [clubKey(codeOf.get(row.scope)!, row.name), row.team]));
  const ids = new Map(due.map((match) => [match.key, { home: teamOf.get(clubKey(match.code, match.home)) ?? null, away: teamOf.get(clubKey(match.code, match.away)) ?? null }]));
  const teams = [...new Set([...ids.values()].flatMap((pair) => [pair.home, pair.away]).filter((team): team is string => Boolean(team)))];
  const earliest = new Date(Math.min(...due.map((match) => match.kickoff!.getTime())) - NEWS_WINDOW_DAYS * DAY_MS);

  // usable_news_events applies each source's rights and the time a claim was first seen here.
  const rows = teams.length === 0 ? [] : await sql<Array<Omit<NewsItem, "headline"> & { headline: string | null }>>`
    select e.team_ref::text as team, e.category, e.certainty, n.headline, e.url, e.publisher, p.display_name as player, e.first_observed_at as "seenAt"
    from usable_news_events(${now}, 'research', 'prospective') e
    join news_evidence n on n.id = e.news_evidence_id
    left join players p on p.id = e.player_ref
    where e.team_ref::text = any(${sql.array(teams, 25)}) and e.first_observed_at >= ${earliest} and e.certainty <> 'disputed'`;
  const items = rows.flatMap((row) => (row.headline ? [{ ...row, headline: row.headline }] : []));

  return new Map(due.map((match) => {
    const pair = ids.get(match.key)!;
    return [match.key, {
      home: pair.home ? newsBefore(items, pair.home, match.kickoff!) : [],
      away: pair.away ? newsBefore(items, pair.away, match.kickoff!) : [],
      linked: { home: pair.home !== null, away: pair.away !== null },
    }];
  }));
}
