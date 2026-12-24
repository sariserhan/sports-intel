import { summaryUrl as matchUrl } from "./matches";
import { LIVE_SHARE_MS, readSharedJson } from "./scores";




/**
 * The live check behind Build a slip's Check my slip button.
 *
 * The page is a snapshot saved each morning. When a visitor evaluates a slip, the
 * page sends the slip's games here, and this reads each game's ESPN summary at that
 * moment: whether it has started, its current DraftKings prices, and who ESPN lists
 * as out or doubtful. It returns those facts unchanged; every chance and every rule
 * is applied by the page, from the same numbers the morning build used, so the
 * engine's arithmetic lives in one place (the Sports Intel project).
 *
 * Only ESPN's public endpoints are read, the same ones the Sports Intel collectors
 * use, and only for the games on one slip.
 */

/** ESPN's sport path for each Sports Intel sport. Anything else is refused. */
const SPORTS: Record<string, string> = { soccer: "soccer", basketball: "basketball", hockey: "hockey", football: "football", baseball: "baseball" };
export const MAX_GAMES = 40;
const PARALLEL = 6;

export type LiveRequest = { id: string; sport: string; league: string };
export type LivePrices = {
  H: number; D?: number; A: number; line: number | null; over: number | null; under: number | null;
  hcap: number | null; hcap_home: number | null; hcap_away: number | null; open: Record<string, number>;
};
export type LiveGame = {
  /** pre, in or post, as ESPN has it; null when the summary could not be read. */
  state: string | null; detail: string | null; kickoff: string | null;
  prices: LivePrices | null;
  out: { home: Array<[string, string]>; away: Array<[string, string]> } | null;
};

/** Validates the page's request: a list of games with a numeric id, a known sport and a plain league code. */
export function parseLiveRequest(body: unknown): LiveRequest[] | null {
  const games = (body as { games?: unknown })?.games;
  if (!Array.isArray(games) || games.length === 0 || games.length > MAX_GAMES) return null;
  const out: LiveRequest[] = [];
  for (const game of games) {
    const { id, sport, league } = (game ?? {}) as Record<string, unknown>;
    if (typeof id !== "string" || !/^\d{1,12}$/.test(id)) return null;
    if (typeof sport !== "string" || !Object.hasOwn(SPORTS, sport)) return null;
    if (typeof league !== "string" || !/^[a-z0-9][a-z0-9._-]{0,40}$/.test(league)) return null;
    out.push({ id, sport, league });
  }
  return out;
}

/** An American price, as a number or text ("+230", "-285", "EVEN"), to decimal odds. */
export function american(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim().toUpperCase();
  if (["EVEN", "EV", "PK"].includes(text)) return 2;
  const number = Number(text.replace(/^\+/, ""));
  if (!Number.isFinite(number) || number === 0) return null;
  return number > 0 ? 1 + number / 100 : 1 + 100 / -number;
}

const num = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(String(value).replace(/^\+/, ""));
  return Number.isFinite(number) ? number : null;
};

type Entry = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- ESPN's JSON, read defensively

/** collect.py markets(): the home side's spread with both prices, and the opening money lines. */
function markets(o: Entry) {
  const spread = o.pointSpread ?? {};
  const moneyline = o.moneyline ?? {};
  const line = num(spread.home?.close?.line) ?? num(o.spread);
  const open: Record<string, number> = {};
  for (const [key, side] of [["H", "home"], ["D", "draw"], ["A", "away"]] as const) {
    const price = american(moneyline[side]?.open?.odds);
    if (price) open[key] = price;
  }
  return { hcap: line, hcap_home: american(o.homeTeamOdds?.spreadOdds), hcap_away: american(o.awayTeamOdds?.spreadOdds), open };
}

/** The first priced bookmaker entry, as the collectors read it: three-way for football, two-way elsewhere. */
export function pricesOf(summary: Entry, sport: string): LivePrices | null {
  const entries: Entry[] = sport === "soccer" ? (summary.odds ?? summary.pickcenter ?? []) : (summary.pickcenter ?? summary.odds ?? []);
  for (const o of entries) {
    const H = american(o.homeTeamOdds?.moneyLine);
    const A = american(o.awayTeamOdds?.moneyLine);
    const D = american(o.drawOdds?.moneyLine);
    const total = { line: num(o.overUnder), over: american(o.overOdds), under: american(o.underOdds) };
    if (sport === "soccer") {
      if (H && D && A && Math.min(H, D, A) > 1) return { H, D, A, ...total, ...markets(o) };
    } else if (H && A && Math.min(H, A) > 1) return { H, A, ...total, ...markets(o) };
  }
  return null;
}

/** us_games.py absences(): players ESPN lists as Out or Doubtful, by side. */
export function absencesOf(summary: Entry): LiveGame["out"] {
  const side: Record<string, "home" | "away"> = {};
  for (const c of summary.header?.competitions?.[0]?.competitors ?? []) if (c?.team?.id) side[c.team.id] = c.homeAway;
  if (Object.keys(side).length !== 2) return null;
  const out: NonNullable<LiveGame["out"]> = { home: [], away: [] };
  for (const team of summary.injuries ?? []) {
    const v = side[team?.team?.id];
    if (!v) continue;
    for (const injury of team.injuries ?? []) {
      const name = injury?.athlete?.displayName;
      if (name && (injury.status === "Out" || injury.status === "Doubtful")) out[v].push([name, injury.status]);
    }
  }
  return out;
}

export function liveGameOf(summary: Entry, sport: string): LiveGame {
  const competition = summary.header?.competitions?.[0] ?? {};
  const status = competition.status?.type ?? {};
  return {
    state: typeof status.state === "string" ? status.state : null,
    detail: status.shortDetail ?? status.detail ?? null,
    kickoff: typeof competition.date === "string" ? competition.date : null,
    prices: pricesOf(summary, sport),
    out: absencesOf(summary),
  };
}

const UNREAD: LiveGame = { state: null, detail: null, kickoff: null, prices: null, out: null };

/** ESPN's summary address for a game, on the host each sport's collector reads. */
export const summaryUrl = (game: LiveRequest) => matchUrl(SPORTS[game.sport]!, game.league, game.id);

export async function readOne(game: LiveRequest, request: typeof fetch): Promise<LiveGame> {
  const data = await readSharedJson(summaryUrl(game), request, undefined, Date.now(), LIVE_SHARE_MS);
  return data ? liveGameOf(data, game.sport) : UNREAD;
}

/** Reads every game, a few at a time. A game ESPN does not answer for comes back unread, not as an error. */
export async function readLiveGames(games: LiveRequest[], read: (game: LiveRequest) => Promise<LiveGame> = (game) => readOne(game, fetch)) {
  const out: Record<string, LiveGame> = {};
  const queue = [...new Map(games.map((game) => [game.id, game])).values()];
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
    for (let game = queue.shift(); game; game = queue.shift()) out[game.id] = await read(game);
  }));
  return { checkedAt: new Date().toISOString(), games: out };
}

/** The same read without the cache, for tests that hand in their own fetch. */
export const readWith = (request: typeof fetch) => (game: LiveRequest) => readOne(game, request);
