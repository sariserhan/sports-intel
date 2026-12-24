/**
 * An NBA or NFL player's page, read from ESPN's athlete card and overview (the same two addresses as a
 * footballer's, under the sport's own path). The numbers differ by position, a quarterback's from a
 * linebacker's, so nothing is fixed here: the columns are ESPN's own, grouped as ESPN groups them
 * (Passing, Rushing; Tackles, Interceptions), each with its full name for the header's title.
 */
import { text } from "./leagues-parse";
import { nextOf, type PlayerNext } from "./player";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Entry = any;

export type StatColumn = { label: string; title: string };
export type StatGroup = { title: string | null; columns: StatColumn[] };
/** The season lines (this regular season, the last five games, the career), under grouped columns. */
export type UsSeason = { title: string | null; groups: StatGroup[]; rows: Array<{ label: string; cells: string[] }> };
export type UsGame = { id: string; date: string; opponent: string; home: boolean; score: string | null; result: "W" | "L" | "T" | null };
/** One group of the game log (all of it in basketball; Passing, Rushing and so on in the NFL). */
export type UsGameLog = { title: string | null; columns: StatColumn[]; rows: Array<{ game: UsGame; cells: string[] }> };
/** The card's headline numbers with the player's league rank: "Passing Yards 3,759, 1st". */
export type UsHeadline = { label: string; value: string; rank: string | null };

export type UsPlayerView = {
  sport: "us"; id: string; name: string; position: string | null; age: number | null; jersey: string | null;
  height: string | null; weight: string | null; college: string | null; experience: string | null; draft: string | null; birthPlace: string | null;
  team: { id: string; name: string } | null;
  headlineTitle: string | null; headline: UsHeadline[];
  season: UsSeason | null; games: UsGameLog[]; next: PlayerNext | null;
};

/** ESPN's season lines the page leaves out: a projection is not a record. */
const SKIP_SPLITS = /projected/i;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (x === null || x === undefined ? "" : String(x))) : []);
const columnsOf = (labels: string[], titles: string[]) => labels.map((label, i) => ({ label, title: titles[i] || label }));

/** The statistics block's columns cut into ESPN's categories; one untitled group when the counts do not add up. */
function groupsOf(st: Entry, columns: StatColumn[]): StatGroup[] {
  const cats: Entry[] = Array.isArray(st?.categories) ? st.categories : [];
  const counts = cats.map((c) => Number(c?.count) || 0);
  if (cats.length < 2 || counts.reduce((a, b) => a + b, 0) !== columns.length) return [{ title: null, columns }];
  let at = 0;
  return cats.map((c, i) => {
    const group = { title: text(c?.displayName), columns: columns.slice(at, at + counts[i]!) };
    at += counts[i]!;
    return group;
  });
}

export function usPlayerOf(card: Entry, overview: Entry, id: string): UsPlayerView | null {
  const a = card?.athlete;
  const name = text(a?.displayName);
  if (!name) return null;
  const teamId = text(a?.team?.id), teamName = text(a?.team?.displayName) ?? text(a?.team?.name);

  const summary = a?.statsSummary;
  const headline: UsHeadline[] = (Array.isArray(summary?.statistics) ? summary.statistics : []).flatMap((s: Entry): UsHeadline[] => {
    const label = text(s?.displayName), value = text(s?.displayValue);
    return label && value ? [{ label, value, rank: text(s?.rankDisplayValue) }] : [];
  });

  const st = overview?.statistics;
  const labels = strings(st?.labels);
  let season: UsSeason | null = null;
  if (labels.length) {
    const columns = columnsOf(labels, strings(st?.displayNames));
    const rows = (Array.isArray(st?.splits) ? st.splits : []).flatMap((s: Entry) => {
      const label = text(s?.displayName);
      const cells = strings(s?.stats);
      return label && !SKIP_SPLITS.test(label) && cells.length === labels.length ? [{ label, cells }] : [];
    });
    if (rows.length) season = { title: text(st?.displayName), groups: groupsOf(st, columns), rows };
  }

  const log = overview?.gameLog ?? {};
  const events = log.events ?? {};
  const gameOf = (gid: string): UsGame | null => {
    const e = events[gid];
    const opponent = text(e?.opponent?.displayName), date = text(e?.gameDate);
    if (!opponent || !date) return null;
    const r = text(e?.gameResult);
    return { id: gid, date, opponent, home: text(e?.atVs) === "vs", score: text(e?.score), result: r === "W" || r === "L" || r === "T" ? r : null };
  };
  const games: UsGameLog[] = (Array.isArray(log.statistics) ? log.statistics : []).flatMap((t: Entry): UsGameLog[] => {
    const cols = strings(t?.labels);
    if (!cols.length) return [];
    const rows = (Array.isArray(t?.events) ? t.events : []).flatMap((row: Entry) => {
      const gid = text(row?.eventId);
      const game = gid ? gameOf(gid) : null;
      const cells = strings(row?.stats);
      return game && cells.length === cols.length ? [{ game, cells }] : [];
    });
    // Basketball's one table is called "totals": no title is better than that.
    const title = text(t?.displayName);
    return rows.length ? [{ title: title && !/^totals$/i.test(title) ? title.charAt(0).toUpperCase() + title.slice(1) : null, columns: columnsOf(cols, strings(t?.displayNames)), rows }] : [];
  });

  return {
    sport: "us", id, name, position: text(a?.position?.displayName), age: Number.isFinite(Number(a?.age)) && a?.age !== null ? Number(a.age) : null,
    jersey: text(a?.jersey), height: text(a?.displayHeight), weight: text(a?.displayWeight), college: text(a?.college?.name),
    experience: text(a?.displayExperience), draft: text(a?.displayDraft), birthPlace: text(a?.displayBirthPlace),
    team: teamId && teamName ? { id: teamId, name: teamName } : null,
    headlineTitle: text(summary?.displayName), headline, season, games, next: nextOf(overview),
  };
}
