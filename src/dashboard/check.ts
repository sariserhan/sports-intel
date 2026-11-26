import { AVAILABILITY, NEWS_WINDOW_DAYS, type NewsItem } from "./news.js";
import type { Leg } from "./slips.js";
import { club } from "./slips.js";
import { COLD_POINTS, HOT_POINTS, ordinal, record, streakText, type Standing } from "./standings.js";

/**
 * One line of the check run on a pick before it may go on a slip. `blocks` holds the
 * pick back; everything else is shown so the reader can judge it.
 */
export type Check = { tone: "for" | "against" | "info" | "missing"; text: string; blocks: boolean; link?: { url: string; publisher: string | null; seenAt: Date } };

type Venue = "home" | "away";
const other = (venue: Venue): Venue => (venue === "home" ? "away" : "home");

/** The side a pick needs to avoid losing, if it backs one. A draw, no-draw or goals pick backs neither. */
export const backedSide = (side: Leg["side"]): Venue | null =>
  side === "home" || side === "home-draw" ? "home" : side === "away" || side === "draw-away" ? "away" : null;

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));
const lastFivePoints = (standing: Standing) => standing.form.reduce((total, result) => total + (result === "W" ? 3 : result === "D" ? 1 : 0), 0);

const LABEL: Record<NewsItem["category"], string> = {
  injury: "Injury", suspension: "Suspension", recovery: "Back from injury", expected_lineup: "Expected line-up", confirmed_lineup: "Line-up",
  manager_press: "Manager", transfer_rumor: "Rumour", official_announcement: "Club statement",
};

/** A later recovery headline for the same named player clears an injury. */
function cleared(item: NewsItem, all: readonly NewsItem[]) {
  return item.category === "injury" && item.player !== null
    && all.some((later) => later.category === "recovery" && later.player === item.player && later.seenAt > item.seenAt);
}

/**
 * An absence counts against the backed side only when a report names the player, or the
 * club itself confirmed it. Headlines are claims about a player, not an injury list, and
 * "Arsenal injury update" alone says nothing about who is out.
 */
const isAbsence = (item: NewsItem, all: readonly NewsItem[]) =>
  (item.category === "injury" || item.category === "suspension") && (item.certainty === "confirmed" || item.certainty === "reported")
  && (item.player !== null || item.certainty === "confirmed") && !cleared(item, all);

function newsLine(item: NewsItem, team: string, backed: Venue | null, venue: Venue, all: readonly NewsItem[]): Check {
  const who = item.player ? `${item.player} (${team})` : team;
  const certainty = item.certainty === "confirmed" ? "confirmed by the club" : item.certainty === "rumored" ? "rumour" : "reported";
  // A rumour is a rumour already; saying so twice reads as a stutter.
  const label = item.category === "transfer_rumor" ? LABEL[item.category] : `${LABEL[item.category]}, ${certainty}`;
  const text = `${label}: ${who}. “${item.headline}”`;
  const link = { url: item.url, publisher: item.publisher, seenAt: item.seenAt };
  if (isAbsence(item, all)) return backed === venue ? { tone: "against", text: `Against it: ${text}`, blocks: true, link } : backed ? { tone: "for", text, blocks: false, link } : { tone: "info", text, blocks: false, link };
  if (AVAILABILITY.has(item.category) && item.certainty !== "rumored") {
    // Unnamed or unconfirmed injury news: worth a look, too vague to hold a pick back.
    const against = item.category !== "recovery" && backed === venue;
    return { tone: against ? "against" : "info", text: against ? `Against it, unnamed: ${text}` : text, blocks: false, link };
  }
  return { tone: "info", text, blocks: false, link };
}

/**
 * Everything checked before a pick may go on a slip: each side's table, home or away
 * record, streak and heat, and its team news from the week before kickoff.
 *
 * A pick is held back when the side it backs has a named or confirmed absence, is cold,
 * or meets an opponent that is hot, or has lost three in a row. These are fixed rules on
 * what is known; none of them changes the model's probabilities, and none is tested.
 */
export function preMatchCheck(leg: Leg): Check[] {
  const { match } = leg;
  const backed = backedSide(leg.side);
  const name: Record<Venue, string> = { home: club(match.home), away: club(match.away) };
  const out: Check[] = [];

  for (const venue of ["home", "away"] as const) {
    const standing = match.table?.[venue];
    if (!standing) {
      out.push({ tone: "missing", text: `${name[venue]}: no league table yet this season`, blocks: false });
      continue;
    }
    out.push({ tone: "info", blocks: false, text: `${name[venue]}: ${ordinal(standing.rank)}, ${standing.played} played, ${record(standing)}, ${standing.points} points, goal difference ${signed(standing.goalDifference)}. ${venue === "home" ? "At home" : "Away"} ${record(standing[venue])}` });
  }

  for (const venue of ["home", "away"] as const) {
    const standing = match.table?.[venue];
    if (!standing) continue;
    const mine = backed === venue;
    const theirs = backed === other(venue);
    if (standing.heat === "cold") out.push({ tone: mine ? "against" : theirs ? "for" : "info", blocks: mine, text: `${mine ? "Against it: " : ""}${name[venue]} is cold: ${lastFivePoints(standing)} points from the last 5 (${COLD_POINTS} or fewer)` });
    if (standing.heat === "hot") out.push({ tone: theirs ? "against" : mine ? "for" : "info", blocks: theirs, text: `${theirs ? "Against it: " : ""}${name[venue]} is hot: ${lastFivePoints(standing)} points from the last 5 (${HOT_POINTS} or more)` });
    if (standing.streak) {
      const losing = standing.streak.kind === "lost" || standing.streak.kind === "winless";
      const blocks = mine && standing.streak.kind === "lost";
      out.push({ tone: mine && losing ? "against" : theirs && losing ? "for" : "info", blocks, text: `${blocks ? "Against it: " : ""}${name[venue]} ${streakText(standing.streak)}` });
    }
  }

  const news = match.news;
  if (!news) {
    out.push({ tone: "missing", text: "Team news was not checked for this match", blocks: false });
    return out;
  }
  for (const venue of ["home", "away"] as const) {
    if (!news.linked[venue]) out.push({ tone: "missing", text: `${name[venue]}: not matched to the news feed, so its team news was not checked`, blocks: false });
    else if (news[venue].length === 0) out.push({ tone: "info", text: `${name[venue]}: no team news in the ${NEWS_WINDOW_DAYS} days before kickoff`, blocks: false });
    else out.push(...news[venue].map((item) => newsLine(item, name[venue], backed, venue, news[venue])));
  }
  return out;
}

export const blockers = (leg: Leg) => preMatchCheck(leg).filter((line) => line.blocks);
