import { coordinates, winSeries, type Position } from "./fields";
/**
 * The Sports Intel page's Scores tab: every game of a day in the leagues the page knows, and the
 * details of one game when an admin opens it. Both come from ESPN's public endpoints, the ones the
 * Sports Intel collectors and the live scores already read, and nothing is stored.
 *
 * A day is one scoreboard per league (shared for 45 seconds with the live scores, so open tabs and
 * the two features fetch each once). A game is its ESPN summary: key events, commentary, team
 * statistics, line-ups, box score, leaders, injuries, form, head to head, officials and TV. Each is
 * reduced here to what the page shows, so the page receives a few kilobytes, not ESPN's hundreds.
 */
import { type Entry, type ScoresCache, readSharedJson } from "./scores";
import { momentumOf, type Momentum } from "./leagues-parse";

const SITE = "https://site.api.espn.com/apis/site/v2/sports";
/** Football summaries come from ESPN's web host, as the soccer collector reads them. */
const SUMMARY_HOST: Record<string, string> = { soccer: "https://site.web.api.espn.com/apis/site/v2/sports" };
const SPORTS = new Set(["soccer", "basketball", "hockey", "football", "baseball"]);
/** College scoreboards list only featured games unless asked for the whole division. */
const GROUPS: Record<string, number> = { "mens-college-basketball": 50, "womens-college-basketball": 50, "college-football": 80 };
const LEAGUE = /^[a-z0-9][a-z0-9._-]{0,40}$/;
const DATE = /^\d{8}$/;
const ID = /^\d{1,12}$/;
export const MAX_LEAGUES = 80;
/** The date picker reaches this far either side of today. */
export const MAX_DAYS = 60;
const PARALLEL = 8;

export type League = { sport: string; league: string };
/** id: ESPN's team id, which the Teams tab's starred clubs are matched on. */
/** abbr and color (hex, no #) draw the team's badge on ScoreVane, which shows no crests. */
export type Side = { id: string | null; name: string; short: string; abbr: string | null; color: string | null; logo: string | null; score: number | null; record: string | null; winner: boolean };
export type Mark = { side: "home" | "away"; clock: string; who: string; kind: "goal" | "pen" | "og" | "red" };
/** ESPN's resale listing for a game: the lowest price (USD), how many are on sale and the event's page. */
export type Tickets = { low: number | null; available: number | null; url: string };
export type Match = {
  location?:Position;
  /** Set when ESPN's scoreboard lists tickets for the game (most NFL, NBA, NHL and Premier League games). */
  tickets?: Tickets;
  id: string; sport: string; league: string; kickoff: string; state: string | null; detail: string | null; done: boolean;
  home: Side; away: Side; tv: string[]; venue: string | null; note: string | null; marks: Mark[]; link: string | null;
  /** Set on a preseason game (spring training, NFL preseason): ESPN's season type 1. */
  preseason?: true;
  /** Set when ESPN has not fixed the start time yet (its timeValid false): the day holds, the time does not. */
  tbd?: true;
};

const dayOf = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)));
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const num = (value: unknown) => {
  const n = Number(value);
  return value !== undefined && value !== null && value !== "" && Number.isFinite(n) ? n : null;
};
const unique = (list: Array<string | null>) => [...new Set(list.filter((x): x is string => !!x))];

/** The page's day: a date (YYYYMMDD, within 60 days of today) and the leagues to read; null if anything is wrong. */
export function parseDayRequest(body: unknown, now = new Date()): { date: string; leagues: League[] } | null {
  const { date, leagues } = (body ?? {}) as { date?: unknown; leagues?: unknown };
  if (typeof date !== "string" || !DATE.test(date) || Number.isNaN(dayOf(date))) return null;
  if (Math.abs(dayOf(date) - now.getTime()) > (MAX_DAYS + 1) * 86_400_000) return null;
  if (!Array.isArray(leagues) || leagues.length === 0 || leagues.length > MAX_LEAGUES) return null;
  const out = new Map<string, League>();
  for (const raw of leagues) {
    const { sport, league } = (raw ?? {}) as Record<string, unknown>;
    if (typeof sport !== "string" || !SPORTS.has(sport) || typeof league !== "string" || !LEAGUE.test(league)) return null;
    out.set(`${sport}/${league}`, { sport, league });
  }
  return { date, leagues: [...out.values()] };
}

/** One game to open: its sport, league and ESPN id; null if anything is wrong. */
export function parseMatchRequest(body: unknown): { sport: string; league: string; id: string } | null {
  const { sport, league, id } = (body ?? {}) as Record<string, unknown>;
  if (typeof sport !== "string" || !SPORTS.has(sport) || typeof league !== "string" || !LEAGUE.test(league)) return null;
  if (typeof id !== "string" || !ID.test(id)) return null;
  return { sport, league, id };
}

export const dayUrl = (b: League, date: string) => {
  const group = GROUPS[b.league];
  return `${SITE}/${b.sport}/${encodeURIComponent(b.league)}/scoreboard?dates=${date}&limit=1000${group ? `&groups=${group}` : ""}`;
};
export const summaryUrl = (sport: string, league: string, id: string) => `${SUMMARY_HOST[sport] ?? SITE}/${sport}/${encodeURIComponent(league)}/summary?event=${id}`;

/** ESPN's team colour as six hex digits, or null. */
export const colorOf = (value: unknown) => (typeof value === "string" && /^[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : null);
const logoOf = (team: Entry) => text(team?.logo) ?? text(team?.logos?.[0]?.href);
const espnLink = (links: Entry) => {
  const list: Entry[] = Array.isArray(links) ? links : [];
  return text((list.find((l) => Array.isArray(l?.rel) && (l.rel.includes("summary") || l.rel.includes("gamecast"))) ?? list[0])?.href);
};

function sideOf(c: Entry, started: boolean): Side {
  const team = c?.team ?? {};
  return {
    id: /^\d{1,12}$/.test(String(team.id ?? "")) ? String(team.id) : null,
    name: text(team.displayName) ?? text(team.name) ?? "", short: text(team.shortDisplayName) ?? text(team.abbreviation) ?? text(team.displayName) ?? "",
    abbr: text(team.abbreviation), color: colorOf(team.color),
    logo: logoOf(team), score: started ? num(typeof c?.score === "object" ? c.score?.value ?? c.score?.displayValue : c?.score) : null,
    record: text(c?.records?.[0]?.summary) ?? text(c?.record?.[0]?.displayValue) ?? text(c?.form), winner: c?.winner === true,
  };
}

/**
 * The first ticket listing on a scoreboard game: "Tickets as low as $181", its count and its Vivid Seats page.
 * ESPN's own affiliate tag (wsUser) is taken off the address, so ScoreVane's visitors do not earn for ESPN.
 */
export function ticketsOf(list: unknown): Tickets | null {
  const t = Array.isArray(list) ? (list[0] as Entry) : null;
  const raw = text(t?.links?.[0]?.href);
  if (!t || !raw) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" || !/(^|\.)vividseats\.com$/.test(url.hostname)) return null;
  url.searchParams.delete("wsUser");
  const price = /\$\s*([\d,]+(?:\.\d{1,2})?)/.exec(text(t.summary) ?? "");
  const low = price ? Number(price[1]!.replace(/,/g, "")) : null;
  const available = num(t.numberAvailable);
  return { low: low !== null && Number.isFinite(low) && low > 0 ? low : null, available: available !== null && available >= 0 ? Math.round(available) : null, url: url.toString() };
}

/** Every game on one scoreboard, for the day view. */
export function matchesOf(board: Entry, sport: string, league: string): Match[] {
  const out: Match[] = [];
  for (const event of board?.events ?? []) {
    const c = event?.competitions?.[0];
    const by: Record<string, Entry> = {};
    for (const x of c?.competitors ?? []) if (x?.homeAway) by[x.homeAway] = x;
    if (!event?.id || !by.home || !by.away) continue;
    const status = (c?.status ?? event.status)?.type ?? {};
    const state = text(status.state);
    const started = state === "in" || state === "post";
    const homeId = String(by.home.team?.id ?? by.home.id ?? "");
    const marks: Mark[] = [];
    for (const d of c?.details ?? []) {
      const red = d?.redCard === true;
      if (!(d?.scoringPlay === true || red) || d?.shootout === true) continue;
      const who = text(d?.athletesInvolved?.[0]?.shortName) ?? text(d?.athletesInvolved?.[0]?.displayName) ?? (red ? "Red card" : "Goal");
      marks.push({ side: String(d?.team?.id ?? "") === homeId ? "home" : "away", clock: text(d?.clock?.displayValue) ?? "", who, kind: red ? "red" : d?.ownGoal ? "og" : d?.penaltyKick ? "pen" : "goal" });
    }
    out.push({
      location:coordinates(c.venue?.geo ?? c.venue?.address?.geo ?? c.venue),
      id: String(event.id), sport, league, kickoff: text(event.date) ?? "", state, detail: text(status.shortDetail) ?? text(status.detail), done: status.completed === true,
      home: sideOf(by.home, started), away: sideOf(by.away, started),
      tv: unique([...(c?.broadcasts ?? []).flatMap((b: Entry) => (Array.isArray(b?.names) ? b.names : [text(b?.media?.shortName)])), ...(c?.geoBroadcasts ?? []).map((b: Entry) => text(b?.media?.shortName))]),
      venue: [text(c?.venue?.fullName), text(c?.venue?.address?.city)].filter(Boolean).join(", ") || null,
      note: text(c?.notes?.[0]?.headline) ?? text(c?.altGameNote), marks, link: espnLink(event.links),
      ...(event?.season?.type === 1 ? { preseason: true as const } : {}),
      ...(c?.timeValid === false ? { tbd: true as const } : {}),
      ...((): { tickets?: Tickets } => { const t = status.completed === true ? null : ticketsOf(c?.tickets); return t ? { tickets: t } : {}; })(),
    });
  }
  return out;
}

/** Every league's games on the day, a few scoreboards at a time; a league ESPN did not answer comes back null. */
export async function readDay(date: string, leagues: League[], request: typeof fetch = fetch, cache?: ScoresCache, now = Date.now(), maxAge?: number) {
  const out: Record<string, Match[] | null> = {};
  const queue = [...leagues];
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
    for (let b = queue.shift(); b; b = queue.shift()) {
      const json = await readSharedJson(dayUrl(b, date), request, cache, now, maxAge);
      out[`${b.sport}/${b.league}`] = json === null ? null : matchesOf(json, b.sport, b.league);
    }
  }));
  return { checkedAt: new Date(now).toISOString(), date, leagues: out };
}

export type Row = { label: string; home: string; away: string };
export type Moment = { chance?:number; clock: string; side: "home" | "away" | null; kind: string; text: string; score?: string; assist?: string; reason?: string };
export type Player = { name: string; jersey: string | null; pos: string | null; off: boolean; on: boolean; at?: string; goals?: number; card?: "yellow" | "red" };
export type Standing = { rank: number; team: string; logo: string | null; played: string; won: string; drawn: string; lost: string; diff: string; points: string; mine: boolean };
export type Meeting = { date: string; home: string; away: string; hs: string; as: string; comp: string | null };
export type Box = { labels: string[]; rows: Array<{ name: string; starter: boolean; stats: string[] }> };
/** One of a side's last games before this one, from ESPN's lastFiveGames, from that side's view. */
export type Recent = { date: string; opponent: string; opponentLogo: string | null; home: boolean; scored: number; conceded: number; result: "W" | "D" | "L"; comp: string | null };
export function previewStats(summary: Entry, side: Entry, home: boolean) {
  const goalie = summary?.goalies?.[home ? "homeTeam" : "awayTeam"]?.athletes ?? [];
  const starter = goalie.find((p: Entry) => p.starter === true || p.isStarter === true);
  const record = (side?.record ?? []).find((r: Entry) => r.type === "vsconf");
  return {
    conference: String(record?.summary ?? ""),
    goalie: starter?.displayName ? String(starter.displayName) : "",
    goalies: goalie.map((p: Entry) => p.displayName).filter(Boolean).join(", "),
  };
}

export type PreviewStats = ReturnType<typeof previewStats>;

export type MatchDetail = {
  winSeries?: number[];
  referee?:string;
  preview?: { home: PreviewStats; away: PreviewStats };
  match: Match; periods: { home: string[]; away: string[] } | null;
  info: Array<[string, string]>; tv: Array<{ name: string; kind: string | null }>;
  moments: Moment[]; stats: Row[]; commentary: Array<{ clock: string; text: string; score?: string }>;
  lineups: { home: { formation: string | null; starters: Player[]; subs: Player[] }; away: { formation: string | null; starters: Player[]; subs: Player[] } } | null;
  box: { home: Box; away: Box } | null; leaders: { home: Array<[string, string, string]>; away: Array<[string, string, string]> } | null;
  injuries: { home: Array<[string, string]>; away: Array<[string, string]> } | null;
  form: { home: string[]; away: string[] } | null;
  /** Each side's last five in any competition, newest first, and whether that makes it hot or cold. */
  recent: { home: Recent[]; away: Recent[] } | null; momentum: { home: Momentum; away: Momentum } | null;
  h2h: string | null; meetings: Meeting[]; table: { name: string | null; rows: Standing[] } | null; winChance: number | null;
  line: string | null; weather: string | null; news: Array<{ headline: string; link: string | null }>; link: string | null;
};

/** AccuWeather's icon numbers, which ESPN passes on as gameInfo.weather.conditionId. */
const CONDITIONS: Record<string, string> = {
  1: "Sunny", 2: "Mostly sunny", 3: "Partly sunny", 4: "Intermittent clouds", 5: "Hazy sunshine", 6: "Mostly cloudy", 7: "Cloudy", 8: "Dreary",
  11: "Fog", 12: "Showers", 13: "Mostly cloudy with showers", 14: "Partly sunny with showers", 15: "Thunderstorms", 16: "Mostly cloudy with thunderstorms",
  17: "Partly sunny with thunderstorms", 18: "Rain", 19: "Flurries", 20: "Mostly cloudy with flurries", 21: "Partly sunny with flurries", 22: "Snow",
  23: "Mostly cloudy with snow", 24: "Ice", 25: "Sleet", 26: "Freezing rain", 29: "Rain and snow", 30: "Hot", 31: "Cold", 32: "Windy", 33: "Clear",
  34: "Mostly clear", 35: "Partly cloudy", 36: "Intermittent clouds", 37: "Hazy moonlight", 38: "Mostly cloudy", 39: "Partly cloudy with showers",
  40: "Mostly cloudy with showers", 41: "Partly cloudy with thunderstorms", 42: "Mostly cloudy with thunderstorms", 43: "Mostly cloudy with flurries", 44: "Mostly cloudy with snow",
};

/** ESPN's weather for the game in one line, or null when its summary has none (it has it mostly for the NFL). */
export function weatherOf(w: Entry): string | null {
  if (!w || typeof w !== "object") return null;
  const temp = num(w.temperature);
  const sky = text(w.displayValue) ?? CONDITIONS[String(w.conditionId ?? "")] ?? null;
  const gust = num(w.gust);
  const rain = num(w.precipitation);
  const parts = [temp !== null ? `${Math.round(temp)}°F` : null, sky, gust ? `gusts ${Math.round(gust)} mph` : null, rain ? `${Math.round(rain)}% chance of rain` : null].filter(Boolean);
  return temp === null && !sky ? null : parts.join(", ");
}

const MOMENT_KINDS: Array<[RegExp, string]> = [[/own-goal|own goal/, "og"], [/penalty---missed|missed/, "miss"], [/penalty/, "pen"], [/goal/, "goal"], [/red-card|second-yellow/, "red"], [/yellow-card/, "yellow"], [/substitution/, "sub"]];
/** ESPN gives some football shares as fractions ("0.3" for "On Target %"): shown as whole percentages. */
const percent = (label: string, value: string) => (/%$/.test(label) && /^0?\.\d+$/.test(value) ? `${Math.round(Number(value) * 100)}` : value);
const MAX_COMMENTARY = 150;
const MAX_PLAYS = 60;

/** One game's ESPN summary, reduced to what the page shows. */
export function detailOf(summary: Entry, sport: string, league: string, id: string): MatchDetail {
  const c = summary?.header?.competitions?.[0] ?? {};
  const board = { events: [{ id, date: c.date, competitions: [{ ...c, venue: summary?.gameInfo?.venue, broadcasts: [], geoBroadcasts: [] }], links: summary?.header?.links }] };
  const match = matchesOf(board, sport, league)[0] ?? ({ id, sport, league, kickoff: "", state: null, detail: null, done: false, home: sideOf({}, false), away: sideOf({}, false), tv: [], venue: null, note: null, marks: [], link: null } as Match);
  const by: Record<string, Entry> = {};
  for (const x of c.competitors ?? []) if (x?.homeAway) by[x.homeAway] = x;
  const homeId = String(by.home?.team?.id ?? by.home?.id ?? "");
  const sideOfTeam = (teamId: unknown): "home" | "away" | null => (teamId === undefined || teamId === null || teamId === "" ? null : String(teamId) === homeId ? "home" : "away");
  const periods = by.home?.linescores && by.away?.linescores
    ? { home: by.home.linescores.map((l: Entry) => String(l?.displayValue ?? l?.value ?? "")), away: by.away.linescores.map((l: Entry) => String(l?.displayValue ?? l?.value ?? "")) } : null;

  const gi = summary?.gameInfo ?? {};
  const info: Array<[string, string]> = [];
  const venue = [text(gi.venue?.fullName), text(gi.venue?.address?.city), text(gi.venue?.address?.state) ?? text(gi.venue?.address?.country)].filter(Boolean).join(", ");
  if (venue) info.push(["Venue", venue]);
  const weather = weatherOf(gi.weather ?? summary?.weather);
  if (weather) info.push(["Weather", weather]);
  if (num(gi.attendance)) info.push(["Attendance", Number(gi.attendance).toLocaleString("en-US")]);
  const officials = (gi.officials ?? []).map((o: Entry) => [text(o?.displayName) ?? text(o?.fullName), text(o?.position?.displayName)]).filter((o: Array<string | null>) => o[0]);
  if (officials.length) info.push(["Officials", officials.map((o: Array<string | null>) => (o[1] ? `${o[0]} (${o[1]})` : o[0])).join(", ")]);
  const note = text(c.notes?.[0]?.headline) ?? text(summary?.header?.gameNote);
  if (note) info.push(["Note", note]);

  const tv = new Map<string, string | null>();
  for (const b of summary?.broadcasts ?? []) {
    const name = text(b?.media?.shortName) ?? text(b?.media?.name) ?? text(b?.station);
    if (name && !tv.has(name)) tv.set(name, text(b?.type?.shortName));
  }

  const moments: Moment[] = [];
  if (sport === "soccer") {
    for (const k of summary?.keyEvents ?? []) {
      const type = String(k?.type?.type ?? "");
      const kind = k?.ownGoal ? "og" : MOMENT_KINDS.find(([re]) => re.test(type))?.[1];
      if (!kind) continue;
      const names = (k?.participants ?? []).map((p: Entry) => text(p?.athlete?.displayName)).filter(Boolean);
      const scoring = kind === "goal" || kind === "pen" || kind === "og";
      // A goal lists its scorer, then any assist; a substitution the player on, then the one off.
      const line = kind === "sub" && names.length >= 2 ? `${names[0]} on for ${names[1]}` : (scoring ? names[0] : names.join(", ")) || text(k?.shortText) || text(k?.text) || "";
      const said = text(k?.text) ?? "";
      const assist = /Assisted by ([^.]+?)(?: with | following |\.|$)/.exec(said)?.[1] ?? (scoring ? names[1] : undefined);
      const reason = kind === "yellow" || kind === "red" ? /\bfor (?:a |an )?(.+?)\.?$/.exec(said)?.[1] : undefined;
      moments.push({ clock: text(k?.clock?.displayValue) ?? "", side: sideOfTeam(k?.team?.id), kind, text: line, ...(assist ? { assist } : {}), ...(reason ? { reason } : {}) });
    }
  } else {
    const byPlay=new Map<string,number>();
    if(Array.isArray(summary?.winprobability))for(const point of summary.winprobability){
      const value=winSeries([point])[0];
      if(point?.playId!=null && value!=null)byPlay.set(String(point.playId),value);
    }
    for (const p of (summary?.plays ?? summary?.scoringPlays ?? []).filter((p: Entry) => p?.scoringPlay === true)) {
      moments.push({ chance:byPlay.get(String(p.id)), clock: [text(p?.period?.displayValue), text(p?.clock?.displayValue)].filter(Boolean).join(" "), side: sideOfTeam(p?.team?.id), kind: "score", text: text(p?.text) ?? "", score: num(p?.awayScore) !== null ? `${p.awayScore}-${p.homeScore}` : undefined });
    }
  }

  const stats: Row[] = [];
  const teams: Entry[] = summary?.boxscore?.teams ?? [];
  const home = teams.find((t) => t?.homeAway === "home") ?? teams.find((t) => String(t?.team?.id) === homeId);
  const away = teams.find((t) => t !== home);
  if (home && away) {
    const theirs = new Map<string, string>((away.statistics ?? []).map((s: Entry) => [String(s?.name ?? s?.label), String(s?.displayValue ?? "")]));
    for (const s of home.statistics ?? []) {
      const key = String(s?.name ?? s?.label);
      if (!theirs.has(key)) continue;
      const label = text(s?.label) ?? text(s?.abbreviation) ?? key;
      stats.push({ label, home: percent(label, String(s?.displayValue ?? "")), away: percent(label, theirs.get(key)!) });
    }
  }

  const commentary: MatchDetail["commentary"] = [];
  if (Array.isArray(summary?.commentary)) {
    for (const x of [...summary.commentary].reverse().slice(0, MAX_COMMENTARY)) {
      const t = text(x?.text);
      if (t) commentary.push({ clock: text(x?.time?.displayValue) ?? "", text: t });
    }
  } else if (Array.isArray(summary?.plays)) {
    for (const p of [...summary.plays].reverse().slice(0, MAX_PLAYS)) {
      const t = text(p?.text);
      if (t) commentary.push({ clock: [text(p?.period?.displayValue), text(p?.clock?.displayValue)].filter(Boolean).join(" "), text: t, score: num(p?.awayScore) !== null ? `${p.awayScore}-${p.homeScore}` : undefined });
    }
  }

  let lineups: MatchDetail["lineups"] = null;
  /** When each player came on or went off, from the substitutions. */
  const swaps = new Map<string, string>();
  for (const k of summary?.keyEvents ?? []) {
    if (!/substitution/.test(String(k?.type?.type ?? ""))) continue;
    for (const p of k?.participants ?? []) { const n = text(p?.athlete?.displayName); if (n && !swaps.has(n)) swaps.set(n, text(k?.clock?.displayValue) ?? ""); }
  }
  const rosters: Entry[] = summary?.rosters ?? [];
  if (sport === "soccer" && rosters.length === 2 && rosters.some((r) => (r?.roster ?? []).length)) {
    const pick = (r: Entry) => {
      const roster: Entry[] = r?.roster ?? [];
      const player = (p: Entry): Player => {
        const name = text(p?.athlete?.displayName) ?? "";
        const out: Player = { name, jersey: text(p?.jersey), pos: text(p?.position?.abbreviation), off: p?.subbedOut === true, on: p?.subbedIn === true };
        const at = swaps.get(name);
        if (at) out.at = at;
        const goals = moments.filter((m) => ["goal", "pen"].includes(m.kind) && m.text === name).length;
        if (goals) out.goals = goals;
        const card = moments.some((m) => m.kind === "red" && m.text === name) ? "red" : moments.some((m) => m.kind === "yellow" && m.text === name) ? "yellow" : null;
        if (card) out.card = card;
        return out;
      };
      return { formation: text(r?.formation), starters: roster.filter((p) => p?.starter === true).map(player), subs: roster.filter((p) => p?.starter !== true).map(player) };
    };
    const h = rosters.find((r) => r?.homeAway === "home") ?? rosters[0];
    const a = rosters.find((r) => r !== h);
    lineups = { home: pick(h), away: pick(a) };
  }

  let box: MatchDetail["box"] = null;
  const players: Entry[] = summary?.boxscore?.players ?? [];
  if (sport !== "soccer" && players.length === 2) {
    const read = (team: Entry): Box => {
      const group = team?.statistics?.[0] ?? {};
      const labels: string[] = (group.labels ?? group.names ?? []).slice(0, 10).map(String);
      const rows = (group.athletes ?? []).filter((a: Entry) => !a?.didNotPlay).map((a: Entry) => ({ name: text(a?.athlete?.shortName) ?? text(a?.athlete?.displayName) ?? "", starter: a?.starter === true, stats: (a?.stats ?? []).slice(0, 10).map(String) }));
      return { labels, rows };
    };
    const h = players.find((p) => String(p?.team?.id) === homeId) ?? players[1];
    const a = players.find((p) => p !== h);
    box = { home: read(h), away: read(a) };
  }

  const leadersOf = (teamId: string) => {
    const team = (summary?.leaders ?? []).find((l: Entry) => String(l?.team?.id) === teamId);
    return (team?.leaders ?? []).slice(0, 4).map((cat: Entry) => [text(cat?.displayName) ?? "", text(cat?.leaders?.[0]?.athlete?.displayName) ?? "", text(cat?.leaders?.[0]?.displayValue) ?? ""] as [string, string, string]).filter((x: string[]) => x[1]);
  };
  const awayId = String(by.away?.team?.id ?? "");
  const leaders = sport !== "soccer" && (summary?.leaders ?? []).length ? { home: leadersOf(homeId), away: leadersOf(awayId) } : null;

  const injuriesOf = (teamId: string) => ((summary?.injuries ?? []).find((t: Entry) => String(t?.team?.id) === teamId)?.injuries ?? [])
    .slice(0, 15).map((i: Entry) => [text(i?.athlete?.displayName) ?? "", text(i?.status) ?? text(i?.type?.description) ?? ""] as [string, string]).filter((x: string[]) => x[0]);
  const injuries = (summary?.injuries ?? []).length ? { home: injuriesOf(homeId), away: injuriesOf(awayId) } : null;

  const formOf = (teamId: string) => ((summary?.lastFiveGames ?? []).find((t: Entry) => String(t?.team?.id) === teamId)?.events ?? [])
    .map((e: Entry) => text(e?.gameResult)).filter(Boolean) as string[];
  const form = (summary?.lastFiveGames ?? []).length ? { home: formOf(homeId), away: formOf(awayId) } : null;
  const recentOf = (teamId: string): Recent[] => ((summary?.lastFiveGames ?? []).find((t: Entry) => String(t?.team?.id) === teamId)?.events ?? [])
    .flatMap((e: Entry): Recent[] => {
      const home = String(e?.homeTeamId) === teamId;
      const hs = Number(e?.homeTeamScore), as = Number(e?.awayTeamScore);
      const result = text(e?.gameResult);
      const opponent = text(e?.opponent?.displayName);
      if (!opponent || !Number.isFinite(hs) || !Number.isFinite(as) || (result !== "W" && result !== "D" && result !== "L")) return [];
      return [{ date: text(e?.gameDate) ?? "", opponent, opponentLogo: espnHref(e?.opponent?.logo, ESPN_IMAGE), home, scored: home ? hs : as, conceded: home ? as : hs, result, comp: text(e?.competitionName) ?? text(e?.leagueAbbreviation) ?? text(e?.leagueName) }];
    })
    .sort((a: Recent, b: Recent) => b.date.localeCompare(a.date));
  const recent = (summary?.lastFiveGames ?? []).length ? { home: recentOf(homeId), away: recentOf(awayId) } : null;
  const momentum = recent ? { home: momentumOf(recent.home.map((r) => r.result)), away: momentumOf(recent.away.map((r) => r.result)) } : null;

  const group = summary?.standings?.groups?.[0];
  const names = new Set([match.home.name, match.away.name].filter(Boolean));
  const stat = (e: Entry, name: string) => String((e?.stats ?? []).find((x: Entry) => x?.name === name)?.displayValue ?? "");
  const rows: Standing[] = (group?.standings?.entries ?? []).map((e: Entry, i: number) => ({
    rank: Number(stat(e, "rank")) || i + 1, team: typeof e?.team === "string" ? e.team : text(e?.team?.displayName) ?? "", logo: espnHref(typeof e?.logo === "string" ? e.logo : e?.logo?.[0]?.href, ESPN_IMAGE),
    played: stat(e, "gamesPlayed"), won: stat(e, "wins"), drawn: stat(e, "ties"), lost: stat(e, "losses"), diff: stat(e, "pointDifferential"), points: stat(e, "points"),
    mine: false,
  })).filter((r: Standing) => r.team);
  for (const r of rows) r.mine = names.has(r.team) || [match.home.short, match.away.short].includes(r.team);
  const table = rows.length ? { name: text(group?.header) ?? text(summary?.standings?.header), rows: rows.sort((a, b) => a.rank - b.rank) } : null;
  // Only meetings played: a US season series also lists its games still to come, with no score.
  const meetings: Meeting[] = (summary?.seasonseries?.[0]?.events ?? []).filter((ev: Entry) => ev?.statusType?.completed === true || ev?.status === "post").slice(0, 10).map((ev: Entry) => {
    const by2: Record<string, Entry> = {};
    for (const c of ev?.competitors ?? []) if (c?.homeAway) by2[c.homeAway] = c;
    return { date: text(ev?.date) ?? "", home: text(by2.home?.team?.displayName) ?? "", away: text(by2.away?.team?.displayName) ?? "", hs: String(by2.home?.score ?? ""), as: String(by2.away?.score ?? ""), comp: text(ev?.competitionName) };
  }).filter((m: Meeting) => m.home && m.away);
  const wp = (summary?.winprobability ?? []).at?.(-1);
  const pick = summary?.pickcenter?.[0];
  const line = pick ? [text(pick?.details), num(pick?.overUnder) !== null ? `total ${pick.overUnder}` : null, text(pick?.provider?.name)].filter(Boolean).join(" · ") || null : null;

  return {
    ...(sport === "soccer" ? {} : { preview: { home: previewStats(summary,by.home,true), away: previewStats(summary,by.away,false) } }),
    match: { ...match, tv: [...tv.keys()] }, periods, info, tv: [...tv].map(([name, kind]) => ({ name, kind })), moments, stats, commentary, lineups, box, leaders, injuries, form, recent, momentum,
    referee: officials.find((o:string[])=>/^referee$/i.test(o[1] ?? ""))?.[0] ?? undefined,
    winSeries: winSeries(summary?.winprobability),
    h2h: text(summary?.seasonseries?.[0]?.summary), meetings, table, winChance: num(wp?.homeWinPercentage), line, weather,
    news: (summary?.news?.articles ?? []).slice(0, 3).map((a: Entry) => ({ headline: text(a?.headline) ?? "", link: text(a?.links?.web?.href) })).filter((a: { headline: string }) => a.headline),
    link: match.link,
  };
}

/** One game's details; null if ESPN did not answer. */
export async function readMatch(sport: string, league: string, id: string, request: typeof fetch = fetch, cache?: ScoresCache, now = Date.now(), maxAge?: number) {
  const json = await readSharedJson(summaryUrl(sport, league, id), request, cache, now, maxAge);
  return json === null ? null : detailOf(json, sport, league, id);
}

export const MAX_NEWS_LEAGUES = 12;
const MAX_ARTICLES = 24;
export type Article = { id: string; headline: string; summary: string | null; published: string | null; image: string | null; link: string | null; league: string; byline: string | null };

/** The news panel's leagues: up to 12, each a sport and a league; null if anything is wrong. */
export function parseNewsRequest(body: unknown): League[] | null {
  const leagues = (body as { leagues?: unknown } | null)?.leagues;
  if (!Array.isArray(leagues) || leagues.length === 0 || leagues.length > MAX_NEWS_LEAGUES) return null;
  const out = new Map<string, League>();
  for (const raw of leagues) {
    const { sport, league } = (raw ?? {}) as Record<string, unknown>;
    if (typeof sport !== "string" || !SPORTS.has(sport) || typeof league !== "string" || !LEAGUE.test(league)) return null;
    out.set(`${sport}/${league}`, { sport, league });
  }
  return [...out.values()];
}

export const newsUrl = (b: League) => `${SITE}/${b.sport}/${encodeURIComponent(b.league)}/news?limit=10`;
/** The same feed narrowed by ESPN to the stories tagged with one team. */
export const teamNewsUrl = (b: League, team: string) => `${SITE}/${b.sport}/${encodeURIComponent(b.league)}/news?team=${encodeURIComponent(team)}&limit=10`;

/** ESPN links and pictures only, over https (its feed still gives some links as http). */
const espnHref = (value: unknown, host: RegExp) => {
  const href = text(value)?.replace(/^http:\/\//, "https://") ?? null;
  return href && host.test(href) ? href : null;
};
const ESPN_PAGE = /^https:\/\/([a-z0-9-]+\.)*espn\.com\//;
const ESPN_IMAGE = /^https:\/\/([a-z0-9-]+\.)*espncdn\.com\//;

/** One league's news feed, as the page shows it. */
export function articlesOf(feed: Entry, league: string): Article[] {
  const out: Article[] = [];
  for (const a of feed?.articles ?? []) {
    const headline = text(a?.headline);
    if (!headline) continue;
    const summary = text(a?.description);
    out.push({
      id: String(a?.id ?? headline), headline, summary: summary && summary.length > 220 ? `${summary.slice(0, 217).trimEnd()}…` : summary,
      published: text(a?.published), image: espnHref(a?.images?.[0]?.url, ESPN_IMAGE), link: espnHref(a?.links?.web?.href, ESPN_PAGE), league, byline: text(a?.byline),
    });
  }
  return out;
}

/** The latest news across the leagues, newest first, each story once. */
export async function readNews(leagues: League[], request: typeof fetch = fetch, cache?: ScoresCache, now = Date.now()) {
  const feeds = await Promise.all(leagues.map(async (b) => {
    const json = await readSharedJson(newsUrl(b), request, cache, now);
    return json === null ? [] : articlesOf(json, b.league);
  }));
  const seen = new Set<string>();
  const articles = feeds.flat()
    .sort((x, y) => Date.parse(y.published ?? "") - Date.parse(x.published ?? "") || 0)
    .filter((a) => { const key = a.headline.toLowerCase(); if (seen.has(a.id) || seen.has(key)) return false; seen.add(a.id); seen.add(key); return true; })
    .slice(0, MAX_ARTICLES);
  return { checkedAt: new Date(now).toISOString(), articles };
}

/** One team's news, newest first: the Teams tab's News card. Empty if ESPN did not answer. */
export async function readTeamNews(b: League, team: string, request: typeof fetch = fetch, cache?: ScoresCache, now = Date.now()): Promise<Article[]> {
  const json = await readSharedJson(teamNewsUrl(b, team), request, cache, now).catch(() => null);
  if (json === null) return [];
  return articlesOf(json, b.league).sort((x, y) => Date.parse(y.published ?? "") - Date.parse(x.published ?? "") || 0).slice(0, 8);
}
