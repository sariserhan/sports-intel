import { BY_CODE, BY_SLUG, LEAGUES, slugOf, type CatalogLeague } from "../../contract/sports-data/v1/catalog.js";
import { parseDayRequest, readDay, parseMatchRequest, readMatch, parseNewsRequest, readNews, type League, type Match } from "../../contract/sports-data/v1/matches.js";
import { parseScoresRequest, readScores } from "../../contract/sports-data/v1/scores.js";
import { parseLiveRequest, readLiveGames } from "../../contract/sports-data/v1/live.js";
import { parseTeamSlug, readLeague, readLeagueWeek, readTeam, teamSlug } from "../../contract/sports-data/v1/leagues.js";
import { topOf } from "../../contract/sports-data/v1/leagues-parse.js";

const known = (item: League) => BY_CODE.get(item.league)?.s === item.sport;
const listing = (l: CatalogLeague) => ({ slug: slugOf(l.l), code: l.l, sport: l.s, name: l.n, short: l.n, country: null, logo: null });

function fixture(g: Match) {
  const side = (s: Match["home"]) => ({ ...s, slug: s.id ? teamSlug(g.league, s.id) : null });
  return { ...g, espnId: g.id, status: g.done ? "finished" : g.state === "in" ? "live" : "scheduled",
    home: side(g.home), away: side(g.away) };
}

// Only run on opening Top 3. Bound parallel reads; share concurrent clicks.
async function topWeek() {
  const queue = [...LEAGUES];
  const weeks = new Map<string, Awaited<ReturnType<typeof readLeagueWeek>>>();
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let l = queue.shift(); l; l = queue.shift()) {
      weeks.set(l.l, await readLeagueWeek(slugOf(l.l), 7).catch(() => null));
    }
  }));
  const noTable: string[] = [];
  const leagues = LEAGUES.flatMap(l => {
    const week = weeks.get(l.l);
    const top = week?.tables ? topOf(week.tables) : [];
    if (!week || !top.length) { noTable.push(l.n); return []; }
    const ids = new Set(top.map(t => t.espnId));
    const games = week.games.filter(g => ids.has(g.home.id ?? "") || ids.has(g.away.id ?? "")).map(fixture);
    return [{ league: listing(l), top, games }];
  });
  return { checkedAt: new Date().toISOString(), days: 7, leagues, noTable };
}
let pending: ReturnType<typeof topWeek> | undefined;

export async function sportsReply(path: string, body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  switch (path) {
    case "/sports/matches": {
      const day = parseDayRequest(body);
      return day?.leagues.every(known) ? readDay(day.date, day.leagues) : null;
    }
    case "/sports/match": {
      const g = parseMatchRequest(body);
      return g && known(g) ? readMatch(g.sport, g.league, g.id) : null;
    }
    case "/sports/scores": {
      const boards = parseScoresRequest(body);
      return boards?.every(known) ? readScores(boards) : null;
    }
    case "/sports/news": {
      const leagues = parseNewsRequest(body);
      return leagues?.every(known) ? readNews(leagues) : null;
    }
    case "/sports/live": {
      const games = parseLiveRequest(body);
      return games?.every(known) ? readLiveGames(games) : null;
    }
    case "/sports/leagues": {
      if ("top" in body && body.top === true) return pending ??= topWeek().finally(() => { pending = undefined; });
      if (!("league" in body)) return { leagues: LEAGUES.map(listing) };
      if (typeof body.league !== "string" || !BY_SLUG.has(body.league)) return null;
      const v = await readLeague(body.league);
      return v && { league: listing(v.league), tables: v.tables, leaders: v.leaders, news: v.news,
        fixtures: { recent: v.recent.map(fixture), upcoming: v.upcoming.map(fixture) } };
    }
    case "/sports/team": {
      if (!("team" in body) || typeof body.team !== "string" || !parseTeamSlug(body.team)) return null;
      const v = await readTeam(body.team);
      if (!v) return null;
      const league = listing(v.league);
      const row = (g: Match) => {
        const home = g.home.id === v.team.espnId;
        const opponent = home ? g.away : g.home;
        return { home, kickoff: g.kickoff, opponent: opponent.name, opponentLogoUrl: opponent.logo,
          teamScore: (home ? g.home : g.away).score, opponentScore: opponent.score, leagueName: league.name };
      };
      return { ...v, league, leagues: [{ ...league, covered: true }], recent: v.recent.map(row), upcoming: v.upcoming.map(row) };
    }
    default: return null;
  }
}
