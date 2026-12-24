/**
 * A footballer's page (/leagues/<league>/players/<name>--<ESPN id>), read from ESPN's athlete card and
 * its overview: who they are, this season by competition, the last five games and the next one. No
 * photos. The NBA's and the NFL's players have pages of their own shape (us-player.ts).
 */
import { slugify } from "./catalog";
import { text } from "./leagues-parse";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Entry = any;

const ATHLETES = "https://site.web.api.espn.com/apis/common/v3/sports";
export const playerUrls = (league: string, id: string, sport = "soccer") => {
  const base = `${ATHLETES}/${encodeURIComponent(sport)}/${encodeURIComponent(league)}/athletes/${encodeURIComponent(id)}`;
  return { card: base, overview: `${base}/overview` };
};

/** The US leagues with player pages (ESPN codes); football has them in every league. */
export const US_PLAYER_LEAGUES: ReadonlySet<string> = new Set(["nba", "nfl", "nhl", "college-football", "mens-college-basketball", "womens-college-basketball"]);
export const hasPlayerPages = (league: { s: string; l: string }) => league.s === "soccer" || US_PLAYER_LEAGUES.has(league.l);

export const PLAYER_SLUG = /^([a-z0-9-]{0,80})--(\d{1,12})$/;
export const playerPath = (leagueSlug: string, name: string, id: string) => `/leagues/${leagueSlug}/players/${slugify(name)}--${id}`;
export const parsePlayerSlug = (slug: string) => { const m = PLAYER_SLUG.exec(slug); return m ? { names: m[1]!, id: m[2]! } : null; };

export type PlayerSeason = { comp: string; starts: number | null; goals: number | null; assists: number | null; shots: number | null; onTarget: number | null; yellow: number | null; red: number | null };
export type PlayerGame = { id: string; date: string; opponent: string; home: boolean; score: string | null; result: "W" | "D" | "L" | null; started: boolean | null; goals: number | null; assists: number | null; comp: string | null };
export type PlayerNext = { id: string; league: string | null; kickoff: string; home: { id: string; name: string }; away: { id: string; name: string }; tv: string[]; tbd: boolean };
export type PlayerView = {
  sport: "soccer"; id: string; name: string; position: string | null; age: number | null; nationality: string | null; jersey: string | null; height: string | null;
  team: { id: string; name: string } | null; seasons: PlayerSeason[]; recent: PlayerGame[]; next: PlayerNext | null;
};

const count = (v: unknown) => { const n = Number(v); return v !== undefined && v !== null && v !== "" && Number.isFinite(n) ? n : null; };
/** One row's value under a label (ESPN's labels: STRT, G, A, SHOT, SOG, YC, RC; APP in the game log). */
const at = (labels: unknown, row: unknown, label: string) => {
  const i = Array.isArray(labels) ? labels.indexOf(label) : -1;
  return i >= 0 && Array.isArray(row) ? row[i] : undefined;
};

/** The next game from an athlete overview (every sport writes it the same way). */
export function nextOf(overview: Entry): PlayerNext | null {
  const ng = overview?.nextGame?.league;
  const ev = Array.isArray(ng?.events) ? ng.events[0] : null;
  if (!ev || !text(ev.id) || !text(ev.date)) return null;
  const side = (h: string) => (ev.competitors ?? []).find((c: Entry) => c?.homeAway === h);
  const home = side("home"), away = side("away");
  if (!text(home?.displayName) || !text(away?.displayName)) return null;
  return {
    id: text(ev.id)!, league: text(ng?.slug), kickoff: new Date(ev.date).toISOString(), tbd: ev.timeValid === false,
    home: { id: String(home.id ?? ""), name: text(home.displayName)! }, away: { id: String(away.id ?? ""), name: text(away.displayName)! },
    tv: [...new Set<string>((ev.broadcasts ?? []).map((b: Entry) => text(b?.shortName) ?? text(b?.name)).filter(Boolean))],
  };
}

/** The card (athletes/<id>) and its overview reduced to the page; null when ESPN has no such player. */
export function playerOf(card: Entry, overview: Entry, id: string, league: string): PlayerView | null {
  const a = card?.athlete;
  const name = text(a?.displayName);
  if (!name) return null;
  const teamId = text(a?.team?.id);
  const teamName = text(a?.team?.displayName) ?? text(a?.team?.name);

  const st = overview?.statistics ?? {};
  const seasons: PlayerSeason[] = (Array.isArray(st.splits) ? st.splits : []).flatMap((s: Entry): PlayerSeason[] => {
    const comp = text(s?.displayName);
    if (!comp) return [];
    const v = (label: string) => count(at(st.labels, s?.stats, label));
    return [{ comp, starts: v("STRT"), goals: v("G"), assists: v("A"), shots: v("SHOT"), onTarget: v("SOG"), yellow: v("YC"), red: v("RC") }];
  });
  // The page's own league first, then the rest with the most goals first.
  const leagueName = text(card?.league?.name) ?? (text(overview?.nextGame?.league?.slug) === league ? text(overview?.nextGame?.league?.name) : null);
  seasons.sort((x, y) => Number(leagueName !== null && y.comp.includes(leagueName)) - Number(leagueName !== null && x.comp.includes(leagueName)) || (y.goals ?? 0) - (x.goals ?? 0));

  const log = overview?.gameLog ?? {};
  const table = Array.isArray(log.statistics) ? log.statistics[0] : null;
  const events = log.events ?? {};
  const recent: PlayerGame[] = (Array.isArray(table?.events) ? table.events : []).flatMap((row: Entry): PlayerGame[] => {
    const gid = text(row?.eventId);
    const e = gid ? events[gid] : null;
    const opponent = text(e?.opponent?.displayName);
    const date = text(e?.gameDate);
    if (!gid || !opponent || !date) return [];
    const r = text(e?.gameResult);
    const app = text(at(table.labels, row?.stats, "APP"));
    return [{
      id: gid, date, opponent, home: text(e?.atVs) === "vs", score: text(e?.score), result: r === "W" || r === "D" || r === "L" ? r : null,
      started: app === "Started" ? true : app ? false : null, goals: count(at(table.labels, row?.stats, "G")), assists: count(at(table.labels, row?.stats, "A")),
      comp: text(e?.leagueShortName) ?? text(e?.leagueName),
    }];
  });

  return {
    sport: "soccer", id, name, position: text(a?.position?.displayName), age: count(a?.age), nationality: text(a?.citizenship), jersey: text(a?.jersey), height: text(a?.displayHeight),
    team: teamId && teamName ? { id: teamId, name: teamName } : null, seasons, recent, next: nextOf(overview),
  };
}
