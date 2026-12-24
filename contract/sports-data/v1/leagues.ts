/**
 * League and team pages, read from ESPN only (LeagueCred's version also used its own database of clubs
 * and fixtures). A team's address is its league's and ESPN's team id: /teams/premier-league--359.
 * Every read is shared for 45 seconds per server (readSharedJson), and the pages themselves are cached.
 */
import { BY_SLUG, slugOf, type CatalogLeague } from "./catalog";
import {
  SITE, leadersOf, leadersUrl, rosterUrl, seasonStats, squadOf, standingsUrl, tablesOf, momentumOf,
  type IntelLeague, type LeaderBoard, type Momentum, type SeasonStats, type SquadGroup, type Table,
} from "./leagues-parse";
import { colorOf, matchesOf, readNews, readTeamNews, type Article, type Match } from "./matches";
import { readSharedJson, type Entry } from "./scores";
import { hasPlayerPages, playerOf, playerUrls, type PlayerView } from "./player";
import { usPlayerOf, type UsPlayerView } from "./us-player";

const intelOf = (l: CatalogLeague): IntelLeague => ({ slug: slugOf(l.l), code: l.l, sport: l.s });

// ---- Addresses --------------------------------------------------------------------------------

const ESPN_ID = /^\d{1,12}$/;
export const teamSlug = (leagueCode: string, espnId: string) => `${slugOf(leagueCode)}--${espnId}`;

/** A team address back to its league and ESPN id; null for anything else. */
export function parseTeamSlug(slug: string): { league: CatalogLeague; espnId: string } | null {
  const m = /^([a-z0-9-]{1,60})--(\d{1,12})$/.exec(slug);
  const league = m ? BY_SLUG.get(m[1]!) : undefined;
  return m && league ? { league, espnId: m[2]! } : null;
}

// ---- One league -------------------------------------------------------------------------------

export type Club = { slug: string; espnId: string; name: string; abbr: string | null; color: string | null };
export type LeagueView = {
  league: CatalogLeague; slug: string; tables: Table[] | null; leaders: LeaderBoard[] | null;
  recent: Match[]; upcoming: Match[]; news: Article[]; clubs: Club[];
};

const RECENT_DAYS = 10, UPCOMING_DAYS = 14, FIXTURES = 20;

/** Each month (YYYYMM, UTC) that a span of time touches. */
export function monthsBetween(from: number, to: number): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(new Date(from).getUTCFullYear(), new Date(from).getUTCMonth(), 1));
  while (d.getTime() <= to) { out.push(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`); d.setUTCMonth(d.getUTCMonth() + 1); }
  return out;
}

/**
 * The league's games between two moments. ESPN has refused date ranges (dates=A-B) with a 400 since
 * September 2026 but still answers a whole month (dates=YYYYMM), so whole months are read and cut down.
 */
export async function gamesBetween(l: CatalogLeague, from: number, to: number) {
  const months = await Promise.all(monthsBetween(from, to).map((m) => readSharedJson(`${SITE}/${l.s}/${encodeURIComponent(l.l)}/scoreboard?dates=${m}&limit=1000`, fetch)));
  return months.flatMap((json) => (json ? matchesOf(json, l.s, l.l) : [])).filter((g) => { const t = Date.parse(g.kickoff); return t >= from && t <= to; });
}

/** A league's games in one UTC month (YYYYMM), team colours filled in from its club list: My schedule's whole leagues. */
export async function readLeagueMonth(l: CatalogLeague, month: string): Promise<Match[] | null> {
  const m = /^(\d{4})(\d{2})$/.exec(month);
  if (!m) return null;
  const from = Date.UTC(Number(m[1]), Number(m[2]) - 1, 1), to = Date.UTC(Number(m[1]), Number(m[2]), 1) - 1;
  const [games, clubs] = await Promise.all([gamesBetween(l, from, to), clubsOf(l).catch(() => [])]);
  return paint(games, clubs).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
}

/** The league's clubs, from ESPN's list of its teams. */
export async function clubsOf(l: CatalogLeague): Promise<Club[]> {
  const json = await readSharedJson(`${SITE}/${l.s}/${encodeURIComponent(l.l)}/teams?limit=200`, fetch);
  const teams: Entry[] = json?.sports?.[0]?.leagues?.[0]?.teams ?? [];
  return teams.map((x) => x?.team).filter((t) => t && ESPN_ID.test(String(t.id ?? "")) && t.displayName)
    .map((t) => ({ slug: teamSlug(l.l, String(t.id)), espnId: String(t.id), name: String(t.displayName), abbr: typeof t.abbreviation === "string" ? t.abbreviation : null, color: colorOf(t.color) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Scoreboards and schedules often carry no team colour: take it (and the abbreviation) from the club list. */
export function paint(games: Match[], clubs: Club[]): Match[] {
  const byId = new Map(clubs.map((c) => [c.espnId, c]));
  for (const g of games) for (const side of [g.home, g.away]) {
    const club = side.id ? byId.get(side.id) : undefined;
    if (!club) continue;
    side.color ??= club.color;
    side.abbr ??= club.abbr;
  }
  return games;
}

async function tablesFor(l: CatalogLeague): Promise<Table[] | null> {
  const json = await readSharedJson(standingsUrl(intelOf(l)), fetch);
  if (!json) return null;
  const tables = tablesOf(json, l.s);
  for (const t of tables) for (const r of t.rows) r.slug = teamSlug(l.l, r.espnId);
  return tables.length ? tables : null;
}

function upcomingOf(games: Match[]) {
  return games.filter(g => g.state === "pre").sort((a, b) => a.kickoff.localeCompare(b.kickoff)).slice(0, FIXTURES);
}

// Forecast lists use the same fixtures and fallback team colours as league pages.
// They have no use for standings, player leaders or news.
export async function readUpcoming(league: CatalogLeague, now: number) {
  const [around, clubs] = await Promise.all([
    gamesBetween(league, now - RECENT_DAYS * 86_400_000, now + UPCOMING_DAYS * 86_400_000),
    clubsOf(league),
  ]);
  return paint(upcomingOf(around), clubs);
}

export async function readLeague(slug: string, now = Date.now()): Promise<LeagueView | null> {
  const league = BY_SLUG.get(slug);
  if (!league) return null;
  const [tables, leadersJson, around, news, clubs] = await Promise.all([
    tablesFor(league),
    readSharedJson(leadersUrl(intelOf(league)), fetch),
    gamesBetween(league, now - RECENT_DAYS * 86_400_000, now + UPCOMING_DAYS * 86_400_000),
    readNews([{ sport: league.s, league: league.l }]).then((n) => n.articles).catch(() => [] as Article[]),
    clubsOf(league),
  ]);
  paint(around, clubs);
  const recent = around.filter((g) => g.state === "post" || g.state === "in").sort((a, b) => b.kickoff.localeCompare(a.kickoff)).slice(0, FIXTURES);
  const upcoming = upcomingOf(around);
  return { league, slug, tables, leaders: leadersJson ? leadersOf(leadersJson, league.s) : null, recent, upcoming, news: news.slice(0, 8), clubs };
}

// ---- One team ---------------------------------------------------------------------------------

export type TeamView = {
  league: CatalogLeague; leagueSlug: string;
  team: { slug: string; espnId: string; name: string; short: string; abbr: string | null; color: string | null; standing: string | null; record: string | null; location: string | null };
  position: { rank: number; table: string | null; of: number; cells: string[]; columns: string[] } | null;
  stats: SeasonStats; momentum: Momentum; recent: Match[]; upcoming: Match[]; squad: SquadGroup[] | null; news: Article[];
  /** A game of this team's in play by ESPN's schedule (it can lag the scoreboard by a few minutes). */
  live: Match | null;
};

/** A team's whole season in its league, played and to come (the same ESPN reads as its page), oldest first. */
export async function readTeamSeason(slug: string): Promise<Match[] | null> {
  const parsed = parseTeamSlug(slug);
  if (!parsed) return null;
  const { league: l, espnId } = parsed;
  const base = `${SITE}/${l.s}/${encodeURIComponent(l.l)}/teams/${espnId}`;
  const [played, fixtures] = await Promise.all([
    readSharedJson(`${base}/schedule`, fetch),
    l.s === "soccer" ? readSharedJson(`${base}/schedule?fixture=true`, fetch) : Promise.resolve(null),
  ]);
  if (!played && !fixtures) return null;
  const byId = new Map([...(played ? matchesOf(played, l.s, l.l) : []), ...(fixtures ? matchesOf(fixtures, l.s, l.l) : [])].map((g) => [g.id, g]));
  return [...byId.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff));
}

export async function readTeam(slug: string): Promise<TeamView | null> {
  const parsed = parseTeamSlug(slug);
  if (!parsed) return null;
  const { league: l, espnId } = parsed;
  const base = `${SITE}/${l.s}/${encodeURIComponent(l.l)}/teams/${espnId}`;
  const [info, played, fixtures, tables, roster, news, clubs] = await Promise.all([
    readSharedJson(base, fetch),
    readSharedJson(`${base}/schedule`, fetch),
    // Football's schedule lists only played games; ?fixture=true gives the ones to come.
    l.s === "soccer" ? readSharedJson(`${base}/schedule?fixture=true`, fetch) : Promise.resolve(null),
    tablesFor(l),
    readSharedJson(rosterUrl(intelOf(l), espnId), fetch),
    readTeamNews({ sport: l.s, league: l.l }, espnId),
    clubsOf(l),
  ]);
  const t = info?.team;
  if (!t?.displayName) return null;
  const games = [...(played ? matchesOf(played, l.s, l.l) : []), ...(fixtures ? matchesOf(fixtures, l.s, l.l) : [])];
  const byId = new Map(games.map((g) => [g.id, g]));
  const all = paint([...byId.values()], clubs);
  const finished = all.filter((g) => g.done && g.home.score !== null && g.away.score !== null).sort((a, b) => b.kickoff.localeCompare(a.kickoff));
  const mine = (g: Match) => (g.home.id === espnId ? "home" : "away");
  const results = finished.map((g) => { const s = mine(g); const us = g[s].score!, them = g[s === "home" ? "away" : "home"].score!; return { home: s === "home", scored: us, conceded: them, kickoff: g.kickoff }; });
  let position: TeamView["position"] = null;
  for (const table of tables ?? []) {
    const row = table.rows.find((r) => r.espnId === espnId);
    if (row) { position = { rank: row.rank, table: table.name, of: table.rows.length, cells: row.cells, columns: table.columns }; break; }
  }
  return {
    league: l, leagueSlug: slugOf(l.l),
    team: {
      slug, espnId, name: String(t.displayName), short: String(t.shortDisplayName ?? t.displayName), abbr: typeof t.abbreviation === "string" ? t.abbreviation : null,
      color: colorOf(t.color), standing: typeof t.standingSummary === "string" ? t.standingSummary : null,
      record: typeof t.record?.items?.[0]?.summary === "string" ? t.record.items[0].summary : null, location: typeof t.location === "string" ? t.location : null,
    },
    position,
    stats: seasonStats(results),
    momentum: momentumOf(results.map((r) => (r.scored > r.conceded ? "W" : r.scored < r.conceded ? "L" : "D"))),
    recent: finished.slice(0, 10),
    upcoming: all.filter((g) => g.state === "pre").sort((a, b) => a.kickoff.localeCompare(b.kickoff)).slice(0, 8),
    live: all.find((g) => g.state === "in") ?? null,
    squad: roster ? squadOf(roster, l.s) : null,
    news,
  };
}

// ---- Top 3: a league's week and a side's form -------------------------------------------------

export type LeagueWeek = { league: CatalogLeague; slug: string; tables: Table[] | null; games: Match[] };
const LIVE_LOOKBACK = 4 * 3_600_000;

/** A league's table and every game from a few hours ago (for those still on) to `days` ahead, coloured from its club list. */
export async function readLeagueWeek(slug: string, days: number, now = Date.now()): Promise<LeagueWeek | null> {
  const league = BY_SLUG.get(slug);
  if (!league) return null;
  const [tables, games, clubs] = await Promise.all([
    tablesFor(league),
    gamesBetween(league, now - LIVE_LOOKBACK, now + days * 86_400_000),
    clubsOf(league),
  ]);
  paint(games, clubs);
  return { league, slug, tables, games: games.filter((g) => g.state === "pre" || g.state === "in").sort((a, b) => a.kickoff.localeCompare(b.kickoff)) };
}

export type TeamForm = { stats: SeasonStats; momentum: Momentum };

/** A side's season in its league from its ESPN schedule: home and away records, last five, hot or cold. */
export async function readTeamForm(slug: string): Promise<TeamForm | null> {
  const parsed = parseTeamSlug(slug);
  if (!parsed) return null;
  const { league: l, espnId } = parsed;
  const json = await readSharedJson(`${SITE}/${l.s}/${encodeURIComponent(l.l)}/teams/${espnId}/schedule`, fetch);
  if (!json) return null;
  const finished = matchesOf(json, l.s, l.l).filter((g) => g.done && g.home.score !== null && g.away.score !== null).sort((a, b) => b.kickoff.localeCompare(a.kickoff));
  const results = finished.map((g) => {
    const home = g.home.id === espnId;
    return { home, scored: (home ? g.home : g.away).score!, conceded: (home ? g.away : g.home).score!, kickoff: g.kickoff };
  });
  return { stats: seasonStats(results), momentum: momentumOf(results.map((r) => (r.scored > r.conceded ? "W" : r.scored < r.conceded ? "L" : "D"))) };
}

// ---- One footballer -----------------------------------------------------------------------------

/** A footballer's card and overview in a league (src/espn/player.ts); null when ESPN has no such player. */
export async function readPlayer(leagueSlug: string, id: string): Promise<PlayerView | UsPlayerView | null> {
  const l = BY_SLUG.get(leagueSlug);
  if (!l || !hasPlayerPages(l) || !ESPN_ID.test(id)) return null;
  const urls = playerUrls(l.l, id, l.s);
  const [card, overview] = await Promise.all([readSharedJson(urls.card, fetch), readSharedJson(urls.overview, fetch)]);
  if (!card) return null;
  return l.s === "soccer" ? playerOf(card, overview, id, l.l) : usPlayerOf(card, overview, id);
}
