import { LEAGUES, slugOf } from "./catalog";

/**
 * The Sports Intel Leagues and Teams tabs' readings of ESPN, with no database in them, so the unit
 * tests can run them: the grouped table, the scoring leaders, a club's squad and the season numbers
 * counted from a club's games. sports-intel-leagues.ts does the reading.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Entry = any;

export const SITE = "https://site.api.espn.com/apis/site/v2/sports";
export const STANDINGS = "https://site.api.espn.com/apis/v2/sports";
export const WEB_V2 = "https://site.web.api.espn.com/apis/site/v2/sports";
export const WEB_V3 = "https://site.web.api.espn.com/apis/site/v3/sports";

export type IntelLeague = { slug: string; code: string; sport: string };
/** The competitions ScoreVane follows, with ESPN's code and sport for each. */
export const INTEL_LEAGUES: IntelLeague[] = LEAGUES.map((c) => ({ slug: slugOf(c.l), code: c.l, sport: c.s }));
export const BY_SLUG = new Map(INTEL_LEAGUES.map((l) => [l.slug, l]));

const SLUG = /^[a-z0-9][a-z0-9-]{0,119}$/;
export const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
export const https = (value: unknown) => { const v = text(value); return v && /^https:\/\//.test(v) ? v : null; };

/** { league: slug } for one league, or {} for the list of them. */
export function parseLeagueRequest(body: unknown): { slug: string | null; top?: true } | null {
  if (!body || typeof body !== "object") return null;
  if ((body as { top?: unknown }).top === true) return { slug: null, top: true };
  const slug = (body as { league?: unknown }).league;
  if (slug === undefined || slug === null || slug === "") return { slug: null };
  return typeof slug === "string" && BY_SLUG.has(slug) ? { slug } : null;
}

/** { team: slug }: one of LeagueCred's clubs. */
export function parseTeamRequest(body: unknown): { slug: string } | null {
  if (!body || typeof body !== "object") return null;
  const slug = (body as { team?: unknown }).team;
  return typeof slug === "string" && SLUG.test(slug) ? { slug } : null;
}

// ---- ESPN's table, grouped -------------------------------------------------------------------

export type TableRow = { rank: number; espnId: string; team: string; slug: string | null; logo: string | null; note: { color: string; text: string } | null; cells: string[] };
export type Table = { name: string | null; columns: string[]; rows: TableRow[] };

/** The columns each sport's table shows, as ESPN's stat names and the heading for each. */
const COLUMNS: Record<string, Array<[string, string]>> = {
  soccer: [["gamesPlayed", "P"], ["wins", "W"], ["ties", "D"], ["losses", "L"], ["pointsFor", "GF"], ["pointsAgainst", "GA"], ["pointDifferential", "GD"], ["points", "Pts"]],
  basketball: [["wins", "W"], ["losses", "L"], ["winPercent", "PCT"], ["gamesBehind", "GB"], ["Home", "Home"], ["Road", "Away"], ["Last Ten Games", "L10"], ["streak", "Strk"]],
  hockey: [["gamesPlayed", "GP"], ["wins", "W"], ["losses", "L"], ["otLosses", "OTL"], ["points", "Pts"], ["pointsFor", "GF"], ["pointsAgainst", "GA"], ["streak", "Strk"]],
  football: [["wins", "W"], ["losses", "L"], ["ties", "T"], ["winPercent", "PCT"], ["pointsFor", "PF"], ["pointsAgainst", "PA"], ["streak", "Strk"]],
  baseball: [["wins", "W"], ["losses", "L"], ["winPercent", "PCT"], ["gamesBehind", "GB"], ["Home", "Home"], ["Road", "Away"], ["streak", "Strk"]],
};

/** Every table in ESPN's standings: one for a league, one per conference, division or group otherwise. */
export function tablesOf(payload: Entry, sport: string): Table[] {
  const cols = COLUMNS[sport] ?? COLUMNS.soccer!;
  const one = (node: Entry, name: string | null): Table | null => {
    const entries: Entry[] = node?.standings?.entries ?? [];
    if (!entries.length) return null;
    const rows = entries.flatMap((entry: Entry, i: number): TableRow[] => {
      const id = text(entry?.team?.id), team = text(entry?.team?.displayName);
      if (!id || !team) return [];
      const stats: Entry[] = entry?.stats ?? [];
      const find = (name: string) => stats.find((s) => s?.name === name || s?.displayName === name || s?.type === name.toLowerCase());
      const rank = Number(find("rank")?.value ?? find("playoffSeed")?.value) || i + 1;
      const note = entry?.note && text(entry.note.description) && /^#?[0-9a-f]{6}$/i.test(String(entry.note.color ?? "")) ? { color: `#${String(entry.note.color).replace("#", "")}`, text: text(entry.note.description)! } : null;
      return [{ rank, espnId: id, team, slug: null, logo: https(entry?.team?.logos?.[0]?.href), note, cells: cols.map(([stat]) => text(find(stat)?.displayValue) ?? "–") }];
    }).sort((a, b) => a.rank - b.rank);
    return rows.length ? { name, columns: cols.map(([, label]) => label), rows } : null;
  };
  const children: Entry[] = payload?.children ?? [];
  const tables = children.length ? children.map((c) => one(c, text(c?.name))).filter((t): t is Table => !!t) : [one(payload, text(payload?.name))].filter((t): t is Table => !!t);
  if (tables.length === 1) tables[0]!.name = null;
  return tables;
}

export type TopClub = { rank: number; table: string | null; espnId: string; team: string; slug: string | null; logo: string | null };
export const TOP_N = 3;

/** The first three of each table: a league's top three, or each conference's or group's. */
export function topOf(tables: Table[], n = TOP_N): TopClub[] {
  return tables.flatMap((t) => t.rows.slice(0, n).map((r) => ({ rank: r.rank, table: t.name, espnId: r.espnId, team: r.team, slug: r.slug, logo: r.logo })));
}

// ---- Leaders --------------------------------------------------------------------------------

export type Leader = { name: string; id?: string | null; team: string | null; value: string; detail: string | null };
export type LeaderBoard = { title: string; leaders: Leader[] };
const MAX_BOARDS = 4;
const MAX_PER_BOARD = 10;

/** Football's goals and assists (ESPN's statistics feed), or the US sports' first categories (its leaders feed). */
export function leadersOf(payload: Entry, sport: string): LeaderBoard[] {
  const cats: Entry[] = sport === "soccer" ? payload?.stats ?? [] : payload?.leaders?.categories ?? [];
  return cats.slice(0, MAX_BOARDS).flatMap((c: Entry): LeaderBoard[] => {
    const title = text(c?.displayName) ?? text(c?.name);
    const leaders = (c?.leaders ?? []).slice(0, MAX_PER_BOARD).flatMap((x: Entry): Leader[] => {
      const name = text(x?.athlete?.displayName);
      if (!name) return [];
      const team = text(x?.athlete?.team?.displayName) ?? text(x?.team?.displayName) ?? text(x?.team?.abbreviation) ?? text(x?.athlete?.team?.abbreviation);
      // Football's displayValue reads "Matches: 15, Goals: 13"; the value is the count.
      const shown = text(x?.displayValue);
      // Baseball's displayValue is a whole stat line ("179-567, 42 HR, ..."): the number alone then.
      const value = sport === "soccer" ? String(Math.round(Number(x?.value) || 0)) : shown && shown.length <= 12 ? shown : numberOf(x?.value);
      const played = sport === "soccer" ? /Matches:\s*(\d+)/.exec(String(x?.displayValue ?? ""))?.[1] : null;
      const id = text(x?.athlete?.id);
      return [{ name, ...(id ? { id } : {}), team, value, detail: played ? `${played} games` : null }];
    });
    return title && leaders.length ? [{ title, leaders }] : [];
  });
}

const numberOf = (v: unknown) => { const n = Number(v); if (!Number.isFinite(n)) return ""; return n > 0 && n < 1 ? n.toFixed(3).replace(/^0/, "") : Number.isInteger(n) ? String(n) : n.toFixed(1); };
/** ESPN's roster group names, "InjuredReserveOrOut" to "Injured reserve or out". */
export const groupTitle = (raw: string) => { const words = raw.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase(); return words.charAt(0).toUpperCase() + words.slice(1); };
export const leadersUrl = (l: IntelLeague) => (l.sport === "soccer" ? `${WEB_V2}/soccer/${encodeURIComponent(l.code)}/statistics` : `${WEB_V3}/${l.sport}/${encodeURIComponent(l.code)}/leaders?limit=${MAX_PER_BOARD}`);
export const standingsUrl = (l: IntelLeague) => `${STANDINGS}/${l.sport}/${encodeURIComponent(l.code)}/standings`;
export const rosterUrl = (l: IntelLeague, espnId: string) => `${SITE}/${l.sport}/${encodeURIComponent(l.code)}/teams/${encodeURIComponent(espnId)}/roster`;

// ---- Squad ----------------------------------------------------------------------------------

export type SquadPlayer = { id?:string; name: string; jersey: string | null; pos: string | null; age: number | null; nation: string | null; injury: string | null; stats: string | null };
export type SquadGroup = { title: string; players: SquadPlayer[] };
const POSITION_GROUPS: Array<[RegExp, string]> = [[/^(G|GK)$/i, "Goalkeepers"], [/^(D|CB|LB|RB|DF)$/i, "Defenders"], [/^(M|CM|DM|AM|MF)$/i, "Midfielders"], [/^(F|FW|ST|CF|LW|RW)$/i, "Forwards"]];

/** A club's squad from ESPN's roster: football grouped by line, the US sports by ESPN's own groups. */
export function squadOf(payload: Entry, sport: string): SquadGroup[] {
  const athletes: Entry[] = payload?.athletes ?? [];
  const player = (a: Entry): SquadPlayer | null => {
    const name = text(a?.displayName) ?? text(a?.fullName);
    if (!name) return null;
    const injury = (a?.injuries ?? []).map((i: Entry) => text(i?.status) ?? text(i?.type?.description)).find(Boolean) ?? null;
    let stats: string | null = null;
    if (sport === "soccer") {
      const cats: Entry[] = a?.statistics?.splits?.categories ?? [];
      const stat = (n: string) => { for (const c of cats) for (const s of c?.stats ?? []) if (s?.name === n) return Number(s.value) || 0; return 0; };
      const apps = stat("appearances");
      if (apps) stats = `${apps} app${apps === 1 ? "" : "s"} · ${stat("totalGoals")} G · ${stat("goalAssists")} A`;
    }
    return { ...(/^\d{1,12}$/.test(String(a?.id)) ? {id:String(a.id)} : {}), name, jersey: text(a?.jersey), pos: text(a?.position?.abbreviation), age: Number.isFinite(a?.age) ? Number(a.age) : null, nation: text(a?.citizenship) ?? text(a?.birthPlace?.country), injury, stats };
  };
  if (athletes.length && Array.isArray(athletes[0]?.items)) {
    return athletes.map((g: Entry) => ({ title: groupTitle(text(g?.position) ?? "Players"), players: (g.items as Entry[]).map(player).filter((p): p is SquadPlayer => !!p) })).filter((g) => g.players.length);
  }
  const players = athletes.map(player).filter((p): p is SquadPlayer => !!p);
  if (sport !== "soccer") return players.length ? [{ title: "Roster", players }] : [];
  const groups = POSITION_GROUPS.map(([, title]) => ({ title, players: [] as SquadPlayer[] }));
  const other: SquadPlayer[] = [];
  for (const p of players) {
    const at = POSITION_GROUPS.findIndex(([re]) => re.test(p.pos ?? ""));
    (at >= 0 ? groups[at]!.players : other).push(p);
  }
  return [...groups, { title: "Others", players: other }].filter((g) => g.players.length);
}

// ---- Season numbers from LeagueCred's own fixtures ------------------------------------------

export type Played = { home: boolean; scored: number; conceded: number; kickoff: string };
export type Split = { played: number; won: number; drawn: number; lost: number; scored: number; conceded: number };
export type SeasonStats = { all: Split; home: Split; away: Split; form: Array<"W" | "D" | "L">; streak: string | null; cleanSheets: number; failedToScore: number; biggestWin: string | null; heaviestLoss: string | null };

/** Home and away records, form, the current run and the extremes, from a club's finished games. */
export function seasonStats(games: Played[]): SeasonStats {
  const empty = (): Split => ({ played: 0, won: 0, drawn: 0, lost: 0, scored: 0, conceded: 0 });
  const all = empty(), home = empty(), away = empty();
  const sorted = [...games].sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  const results: Array<"W" | "D" | "L"> = [];
  let cleanSheets = 0, failedToScore = 0, best: Played | null = null, worst: Played | null = null;
  for (const g of sorted) {
    const r = g.scored > g.conceded ? "W" : g.scored < g.conceded ? "L" : "D";
    results.push(r);
    for (const s of [all, g.home ? home : away]) {
      s.played++; s.scored += g.scored; s.conceded += g.conceded;
      if (r === "W") s.won++; else if (r === "L") s.lost++; else s.drawn++;
    }
    if (g.conceded === 0) cleanSheets++;
    if (g.scored === 0) failedToScore++;
    if (r === "W" && (!best || g.scored - g.conceded > best.scored - best.conceded)) best = g;
    if (r === "L" && (!worst || g.conceded - g.scored > worst.conceded - worst.scored)) worst = g;
  }
  let streak: string | null = null;
  if (results.length) {
    const last = results.at(-1)!;
    let n = 0;
    for (let i = results.length - 1; i >= 0 && results[i] === last; i--) n++;
    if (n >= 2) streak = `${n} ${last === "W" ? "wins" : last === "L" ? "defeats" : "draws"} in a row`;
  }
  const score = (g: Played | null) => (g ? `${g.scored}-${g.conceded}` : null);
  return { all, home, away, form: results.slice(-5).reverse(), streak, cleanSheets, failedToScore, biggestWin: score(best), heaviestLoss: score(worst) };
}


// ---- Top 3: how a side comes into a game ---------------------------------------------------------

export type Momentum = { form: Array<"W" | "D" | "L">; temp: "hot" | "cold" | null; label: string | null };

/**
 * Whether a side comes in hot or cold, from its latest results, newest first (up to ten, so a run
 * longer than five still counts). Hot: four wins in the last five, or three in a row. Cold: three
 * defeats in the last five, three in a row, or five games without a win. Otherwise the run worth
 * naming, if any (unbeaten in four, two wins in a row), with no temperature.
 */
export function momentumOf(results: Array<"W" | "D" | "L">): Momentum {
  const form = results.slice(0, 5);
  if (!form.length) return { form, temp: null, label: null };
  const run = (ok: (r: "W" | "D" | "L") => boolean) => { let n = 0; while (n < results.length && ok(results[n]!)) n++; return n; };
  const wins = run((r) => r === "W"), losses = run((r) => r === "L"), unbeaten = run((r) => r !== "L"), winless = run((r) => r !== "W");
  const w5 = form.filter((r) => r === "W").length, l5 = form.filter((r) => r === "L").length;
  if (wins >= 3) return { form, temp: "hot", label: `${wins} wins in a row` };
  if (losses >= 3) return { form, temp: "cold", label: `${losses} defeats in a row` };
  if (w5 >= 4) return { form, temp: "hot", label: `${w5} wins in the last ${form.length}` };
  if (l5 >= 3) return { form, temp: "cold", label: `${l5} defeats in the last ${form.length}` };
  if (winless >= 5) return { form, temp: "cold", label: `${winless} games without a win` };
  if (unbeaten >= 4) return { form, temp: null, label: `Unbeaten in ${unbeaten}` };
  if (wins === 2) return { form, temp: null, label: "2 wins in a row" };
  if (losses === 2) return { form, temp: null, label: "2 defeats in a row" };
  return { form, temp: null, label: null };
}
