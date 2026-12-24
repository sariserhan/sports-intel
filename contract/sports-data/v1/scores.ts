import { sportsFetch } from "./transport";
/**
 * Live scores for the Sports Intel page. The page is a snapshot built a few times a day; while an
 * admin has it open it asks here every 15 minutes (every minute while one of its games is in play)
 * for the games that have started and have no
 * result yet, as ESPN scoreboards: one per league and day (US Eastern, as ESPN files them), which
 * covers every game in it in one small read. This returns each game's state, ESPN's short status
 * ("FT", "AET", "67'", "Final/OT") and score, unchanged; the page settles its legs itself.
 *
 * Only ESPN's public scoreboard endpoint is read, the one the Sports Intel collectors use. Nothing
 * is stored.
 */

const SITE = "https://site.api.espn.com/apis/site/v2/sports";
const SPORTS = new Set(["soccer", "basketball", "hockey", "football", "baseball"]);
/** College scoreboards list only featured games unless asked for the whole division (as research/multi/us_games.py does). */
const GROUPS: Record<string, number> = { "mens-college-basketball": 50, "womens-college-basketball": 50, "college-football": 80 };
const LEAGUE = /^[a-z0-9][a-z0-9._-]{0,40}$/;
const DATE = /^\d{8}$/;
export const MAX_BOARDS = 30;
/** A day this far from today is refused: the page only asks about games of the last two days. */
const MAX_DAYS_AWAY = 4;
const TIMEOUT_MS = 8000;
const PARALLEL = 6;
/** How long one read of a scoreboard is shared: open tabs checking every minute fetch it from ESPN once. */
export const SHARE_MS = 45_000;
export const LIVE_SHARE_MS = 8_000;
const CACHE_MAX = 300;

export type BoardRequest = { sport: string; league: string; date: string };
export type ScoreEvent = { id: string; home: string; away: string; kickoff: string; state: string | null; detail: string | null; done: boolean; hs: number | null; as: number | null };
export type Entry = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- ESPN's JSON, read defensively

const dayOf = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)));
export const boardKey = (b: BoardRequest) => `${b.sport}/${b.league}/${b.date}`;

/** The page's list of scoreboards, checked, without repeats; null if anything is wrong with it. */
export function parseScoresRequest(body: unknown, now = new Date()): BoardRequest[] | null {
  const boards = (body as { boards?: unknown } | null)?.boards;
  if (!Array.isArray(boards) || boards.length === 0 || boards.length > MAX_BOARDS) return null;
  const out = new Map<string, BoardRequest>();
  for (const raw of boards) {
    const b = (raw ?? {}) as Record<string, unknown>;
    if (typeof b.sport !== "string" || !SPORTS.has(b.sport) || typeof b.league !== "string" || !LEAGUE.test(b.league)) return null;
    if (typeof b.date !== "string" || !DATE.test(b.date) || Number.isNaN(dayOf(b.date))) return null;
    if (Math.abs(dayOf(b.date) - now.getTime()) > MAX_DAYS_AWAY * 86_400_000) return null;
    const board = { sport: b.sport, league: b.league, date: b.date };
    out.set(boardKey(board), board);
  }
  return [...out.values()];
}

const score = (value: unknown) => {
  const n = Number(value);
  return value !== undefined && value !== null && value !== "" && Number.isFinite(n) ? Math.trunc(n) : null;
};

/** Each game on one scoreboard: its teams, kickoff, state and score (null before it starts). */
export function eventsOf(board: Entry): ScoreEvent[] {
  const out: ScoreEvent[] = [];
  for (const event of board?.events ?? []) {
    const competition = event?.competitions?.[0];
    const side: Record<string, Entry> = {};
    for (const c of competition?.competitors ?? []) if (c?.homeAway) side[c.homeAway] = c;
    if (!event?.id || !side.home || !side.away) continue;
    const status = (competition?.status ?? event.status)?.type ?? {};
    const state = typeof status.state === "string" ? status.state : null;
    const started = state === "in" || state === "post";
    out.push({
      id: String(event.id), home: side.home.team?.displayName ?? "", away: side.away.team?.displayName ?? "",
      kickoff: typeof event.date === "string" ? event.date : "", state, detail: status.shortDetail ?? status.detail ?? null,
      done: status.completed === true,
      hs: started ? score(side.home.score) : null, as: started ? score(side.away.score) : null,
    });
  }
  return out;
}

export function scoreboardUrl(b: BoardRequest) {
  const group = GROUPS[b.league];
  return `${SITE}/${b.sport}/${encodeURIComponent(b.league)}/scoreboard?dates=${b.date}&limit=1000${group ? `&groups=${group}` : ""}`;
}

/** Each scoreboard's latest read (or the one under way), per server instance, as ESPN sent it; a
 * failed read is not kept. The Scores tab's day view shares these reads. */
export type ScoresCache = Map<string, { at: number; read: Promise<Entry | null> }>;
const shared: ScoresCache = new Map();

/** ESPN's JSON at url, shared for up to maxAge milliseconds; null if ESPN did not answer. */
export function readSharedJson(url: string, request: typeof fetch, cache: ScoresCache = shared, now = Date.now(), maxAge = SHARE_MS): Promise<Entry | null> {
  const hit = cache.get(url);
  if (hit && now - hit.at < maxAge) return hit.read;
  const read: Promise<Entry | null> = readJson(url, request).then((json) => {
    if (json === null && cache.get(url)?.read === read) cache.delete(url);
    return json;
  });
  cache.delete(url);
  cache.set(url, { at: now, read });
  for (const [key, entry] of cache) if (cache.size > CACHE_MAX || now - entry.at >= SHARE_MS) cache.delete(key); else break;
  return read;
}

// No cache option: a page that reads ESPN stays cacheable (ISR); routes read it fresh anyway.
async function readJson(url: string, request: typeof fetch): Promise<Entry | null> {
  try {
    const response = await sportsFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: "application/json" } }, request);
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/** Reads every scoreboard, a few at a time, sharing a read made in the last 45 seconds. One ESPN does
 * not answer comes back null, not as an error. */
export async function readScores(boards: BoardRequest[], request: typeof fetch = fetch, cache: ScoresCache = shared, now = Date.now()) {
  const out: Record<string, ScoreEvent[] | null> = {};
  const queue = [...boards];
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
    for (let b = queue.shift(); b; b = queue.shift()) { const json = await readSharedJson(scoreboardUrl(b), request, cache, now); out[boardKey(b)] = json === null ? null : eventsOf(json); }
  }));
  return { checkedAt: new Date().toISOString(), boards: out };
}
