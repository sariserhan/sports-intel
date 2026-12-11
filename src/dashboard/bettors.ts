import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { attachBooks, type Books } from "./books.js";
import type { Board, BoardGame, BoardLeg } from "./builder.js";

/**
 * The paper bettors on the Results tab: 22 imaginary bettors, each given $500 of paper money on
 * 8 Dec 2026, who bet once a day, at BetMGM's price where BetMGM has one (PRICE_ORDER). Five groups (football, the NBA, the NFL,
 * the NHL, and every sport the engine prices), each with a safe, a medium, an aggressive and a
 * 10-leg bettor, and a 30-leg bettor in football and the mix (the owner's choice: the American
 * leagues alone have too few games for one).
 *
 * The owner's brief: each bettor decides for itself what to bet and how much, may skip a day with
 * nothing worth playing, and aims to end with as much money as it can without going broke; one
 * that cannot afford a $10 bet is eliminated. Its chance of each leg is the engine's calibrated
 * chance (the board's `c`); its price is BetMGM's, or the next book's in PRICE_ORDER. Nearly every bet loses a few per cent on average
 * to the bookmaker's margin, so each plays its style with stakes small enough to outlast a bad run
 * (the owner chose this over waiting only for prices above the fair chance).
 *
 * Every decision is a fixed rule written below, run once a day by the daily collection after
 * the books' prices are fetched, and kept in research/bettors/ledger.json, which the run commits so
 * the record outlives any cache. A rerun on the same day only settles: it never bets twice.
 */
export const LEDGER_PATH = "research/bettors/ledger.json";
export const START_BANKROLL = 500;
/**
 * The smallest bet a bettor may place (the owner's choice, 11 Dec 2026: $1 was too small to be a
 * real bet). A smaller stake is raised to it; below it, with nothing open, a bettor is out.
 */
export const MIN_STAKE = 10;
/** A game must be at least this far off to be bet, so a late run never bets on a game under way. */
const LEAD_MS = 10 * 60_000;
/** The safe, medium and aggressive bettors bet on the next day's games; the long parlays on the next four. */
const DAY_MS = 26 * 3_600_000;
const LONG_MS = 4 * 24 * 3_600_000;
/** A leg with no result this long after kickoff (a postponed game) is void, as a bookmaker would make it. */
const VOID_AFTER_MS = 7 * 24 * 3_600_000;
/** No bettor has more than this share of its money riding on open bets at once. */
const MAX_OPEN_SHARE = 0.2;
/** Below this, a bettor halves its stakes to stay in the game. */
const CAREFUL_BELOW = 200;

export type Group = "soccer" | "nba" | "nfl" | "nhl" | "mix";
export type Style = "safe" | "medium" | "aggressive" | "ten" | "thirty";
export const GROUPS: ReadonlyArray<{ key: Group; title: string; has: (g: Pick<BoardGame, "sport" | "competition">) => boolean }> = [
  { key: "soccer", title: "Soccer", has: (g) => g.sport === "soccer" },
  { key: "nba", title: "NBA", has: (g) => g.competition === "nba" },
  { key: "nfl", title: "NFL", has: (g) => g.competition === "nfl" },
  { key: "nhl", title: "NHL", has: (g) => g.competition === "nhl" },
  { key: "mix", title: "Mix of all", has: () => true },
];
export const STYLES: Record<Style, { title: string; plays: string }> = {
  safe: { title: "Safe", plays: "Up to two single bets a day on strong favourites in any market (a 72% chance or more), 5% of its money each, more when the price is good." },
  medium: { title: "Medium risk", plays: "One double or treble a day, together about a 35-65% chance, from the legs in any market that return most per dollar, about 3% of its money." },
  aggressive: { title: "Aggressive", plays: "Each day at most one underdog single at odds of 2.5 to 8, and one 3-5 leg parlay with an 8-30% chance from the legs in any market that return most per dollar, about 1-1.5% of its money each." },
  ten: { title: "10-leg parlay", plays: "One parlay at a time, of up to 10 of the games in the next four days with the likeliest legs, in each the leg in any market that returns most per dollar, 1% of its money. Fewer legs when fewer games are priced." },
  thirty: { title: "30-leg parlay", plays: "One parlay at a time, of up to 30 of the games in the next four days with the likeliest legs, in each the leg in any market that returns most per dollar, 0.5% of its money. Fewer legs when fewer games are priced." },
};
/** The bettors' names, by group and style: plain, so each says what it is (the owner's choice). */
const SHORT: Record<Group, string> = { soccer: "Soccer", nba: "NBA", nfl: "NFL", nhl: "NHL", mix: "Mix" };
const STYLE_SHORT: Record<Style, string> = { safe: "Safe", medium: "Medium", aggressive: "Aggressive", ten: "10-leg", thirty: "30-leg" };
/** No 30-leg bettor in the NBA, NFL or NHL: alone they have too few games for one (the owner's choice). */
const HAS_THIRTY: ReadonlySet<Group> = new Set(["soccer", "mix"]);
export const NAMES: Record<Group, Partial<Record<Style, string>>> = Object.fromEntries((Object.keys(SHORT) as Group[]).map((g) =>
  [g, Object.fromEntries((Object.keys(STYLE_SHORT) as Style[]).filter((st) => st !== "thirty" || HAS_THIRTY.has(g)).map((st) => [st, `${SHORT[g]} ${STYLE_SHORT[st]}`]))])) as Record<Group, Partial<Record<Style, string>>>;
export type Bettor = { id: string; group: Group; style: Style; name: string };
export const BETTORS: Bettor[] = GROUPS.flatMap(({ key }) => (Object.keys(STYLES) as Style[]).filter((style) => NAMES[key][style]).map((style) => ({ id: `${key}-${style}`, group: key, style, name: NAMES[key][style]! })));

export type BetLeg = {
  id: string; sport: string; competition: string; kickoff: string; home: string; away: string;
  m: string; s: string; l: number | null; t: string; price: number; chance: number;
  /** Whose price it was bet at (PRICE_ORDER); missing on legs bet before 8 Dec 2026's fallback, all BetMGM. */ book?: string;
  result?: "won" | "lost" | "void" | null; score?: string;
};
export type Ticket = {
  id: string; bettor: string; placed: string; legs: BetLeg[]; stake: number; price: number; chance: number;
  status: "open" | "won" | "lost" | "void"; payout: number | null; settled: string | null; why: string;
};
export type Ledger = {
  version: 1; started: string | null; start: number; book: string;
  tickets: Ticket[];
  /** Each bettor's balance (free cash: stakes on open bets already out of it) after each run, by date. */
  history: Record<string, Array<[string, number]>>;
  /** The dates the bettors have placed bets on, so a rerun the same day never bets again. */
  days: string[];
  /** What each bettor decided on each day, in a few words, for the page. */
  notes: Record<string, Array<[string, string]>>;
};
export type Result = { hs: number; as: number; finish?: string | null; sport?: string };

export const emptyLedger = (): Ledger => ({ version: 1, started: null, start: START_BANKROLL, book: "betmgm first", tickets: [], history: {}, days: [], notes: {} });

export function loadLedger(path = LEDGER_PATH): Ledger | null {
  if (!existsSync(path)) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as Ledger;
    return data && data.version === 1 && Array.isArray(data.tickets) ? data : null;
  } catch {
    return null;
  }
}

/** Finished games by id from the two collectors' files, as research/review.py reads them. */
export function loadResults(paths = ["research/engine/matches.json", "research/multi/games.json"]) {
  const out = new Map<string, Result>();
  for (const path of paths) {
    if (!existsSync(path)) continue;
    try {
      for (const g of JSON.parse(readFileSync(path, "utf8")) as Array<{ id: string; hs?: number | null; as?: number | null; finish?: string | null; sport?: string }>) {
        if (g.hs !== null && g.hs !== undefined && g.as !== null && g.as !== undefined) out.set(String(g.id), { hs: g.hs, as: g.as, finish: g.finish ?? null, sport: g.sport });
      }
    } catch {
      // An unreadable file leaves its games unsettled until the next run.
    }
  }
  return out;
}

/** markets.settle: 1 won, 0 lost, null void. Football winner and double chance settle on 90 minutes. */
export function settleLeg(leg: Pick<BetLeg, "m" | "s" | "l">, hs: number, as: number, finish?: string | null, sport?: string): 1 | 0 | null {
  const level90 = finish === "AET" || finish === "FT-Pens";
  const { m, s } = leg;
  if (m === "winner") {
    if (s === "draw") return level90 || hs === as ? 1 : 0;
    if (level90) return 0;
    if (hs === as) return sport === "football" ? null : 0;
    return (hs > as) === (s === "home") ? 1 : 0;
  }
  if (m === "double_chance") {
    if (level90 || hs === as) return 1;
    return (hs > as) === (s === "home") ? 1 : 0;
  }
  if (m === "handicap") {
    const [mine, theirs] = s === "home" ? [hs, as] : [as, hs];
    const d = mine + (leg.l ?? 0) - theirs;
    return d === 0 ? null : d > 0 ? 1 : 0;
  }
  if (m === "total") {
    if (level90) return null;
    const d = hs + as - (leg.l ?? 0);
    return d === 0 ? null : (d > 0) === (s === "over") ? 1 : 0;
  }
  return null;
}

const cents = (x: number) => Math.round(x * 100) / 100;
const product = (xs: number[]) => xs.reduce((a, b) => a * b, 1);

/** Settles every open ticket it can. A lost leg loses the ticket at once; a void leg counts at 1.00. */
export function settle(ledger: Ledger, results: Map<string, Result>, now: Date) {
  let changed = 0;
  for (const t of ledger.tickets) {
    if (t.status !== "open") continue;
    for (const leg of t.legs) {
      if (leg.result) continue;
      const r = results.get(leg.id);
      if (r) {
        const won = settleLeg(leg, r.hs, r.as, r.finish, r.sport ?? leg.sport);
        leg.result = won === null ? "void" : won ? "won" : "lost";
        leg.score = `${r.hs}-${r.as}`;
      } else if (now.getTime() - Date.parse(leg.kickoff) > VOID_AFTER_MS) leg.result = "void";
    }
    const lost = t.legs.some((l) => l.result === "lost");
    const done = t.legs.every((l) => l.result);
    if (!lost && !done) continue;
    changed += 1;
    t.settled = now.toISOString();
    if (lost) { t.status = "lost"; t.payout = 0; continue; }
    const live = t.legs.filter((l) => l.result === "won");
    if (!live.length) { t.status = "void"; t.payout = t.stake; continue; }
    t.status = "won";
    t.payout = cents(t.stake * product(live.map((l) => l.price)));
  }
  return changed;
}

/** A bettor's money: free cash, the stakes it has riding, and both together. */
export function money(ledger: Ledger, bettor: string) {
  let cash = ledger.start;
  let open = 0;
  for (const t of ledger.tickets) {
    if (t.bettor !== bettor) continue;
    cash -= t.stake;
    if (t.status === "open") open += t.stake;
    else cash += t.payout ?? 0;
  }
  return { cash: cents(cash), open: cents(open), total: cents(cash + open) };
}
export const eliminated = (ledger: Ledger, bettor: string) => { const m = money(ledger, bettor); return m.cash < MIN_STAKE && m.open === 0; };

/**
 * Whose price a bettor takes, in order: BetMGM, where the owner bets, and when BetMGM has none the
 * other US books on the same call, then the board's own price (DraftKings through ESPN), which every
 * board leg has. Pinnacle is left out: it is the sharp yardstick and takes no US bets. Kalshi and
 * Polymarket are left out too: their fees are charged per contract, not built into the price.
 */
export const PRICE_ORDER = ["betmgm", "draftkings", "fanduel", "betrivers", "espnbet"] as const;
export const BOOK_LABELS: Record<string, string> = { betmgm: "BetMGM", draftkings: "DraftKings", fanduel: "FanDuel", betrivers: "BetRivers", espnbet: "ESPN Bet", board: "DraftKings" };
export function bestAvailable(leg: Pick<BoardLeg, "p" | "x">): { price: number; book: string } | null {
  for (const b of PRICE_ORDER) { const p = leg.x?.[b]; if (p && p > 1.01) return { price: p, book: b }; }
  return leg.p > 1.01 ? { price: leg.p, book: "board" } : null;
}

/** One leg a bettor may back: priced (BetMGM first), the engine has not held its side back, and it is still to play. */
export type Candidate = BetLeg & { value: number; game: string };
const backs = (leg: BoardLeg) => (leg.s === "home" || leg.s === "away" ? leg.s : "total");

export function candidates(board: Board, group: Group, now: Date, horizon: number): Candidate[] {
  const has = GROUPS.find((g) => g.key === group)!.has;
  const out: Candidate[] = [];
  const t0 = now.getTime();
  for (const g of board.games) {
    const at = Date.parse(g.kickoff);
    if (!has(g) || !(at > t0 + LEAD_MS) || at > t0 + horizon) continue;
    for (const leg of g.legs) {
      const priced = bestAvailable(leg);
      if (!priced || leg.e || (g.hold?.[backs(leg)] ?? []).length) continue;
      const { price, book } = priced;
      out.push({ id: g.id, sport: g.sport, competition: g.competition, kickoff: g.kickoff, home: g.home, away: g.away, m: leg.m, s: leg.s, l: leg.l, t: leg.t, price, book, chance: leg.c, value: leg.c * price, game: g.id });
    }
  }
  return out;
}

/** The best-valued leg of each game, so no ticket backs two legs of one game. */
function bestPerGame(legs: Candidate[], score: (c: Candidate) => number) {
  const by = new Map<string, Candidate>();
  for (const c of legs) { const was = by.get(c.game); if (!was || score(c) > score(was)) by.set(c.game, c); }
  return [...by.values()].sort((a, b) => score(b) - score(a) || a.kickoff.localeCompare(b.kickoff) || a.id.localeCompare(b.id));
}

/**
 * The legs a bettor may combine: any market (winner, double chance, handicap, total), at least a
 * 45% chance, so a coin-flip handicap or total can sit beside a favourite; a game's legs all stay in
 * the pool, and the best-returning `size` of them are kept (bestCombo takes one per game).
 */
const LEG_MIN = 0.45;
const byValue = (legs: Candidate[], minValue: number, size: number) =>
  legs.filter((c) => c.chance >= LEG_MIN && c.value >= minValue).sort((a, b) => b.value - a.value || a.kickoff.localeCompare(b.kickoff) || a.id.localeCompare(b.id)).slice(0, size);

/** The combination of `min`-`max` legs from distinct games whose chance falls in [lo, hi] with the best value. */
function bestCombo(pool: Candidate[], min: number, max: number, lo: number, hi: number) {
  let best: Candidate[] | null = null;
  let bestValue = -1;
  const walk = (start: number, pick: Candidate[]) => {
    if (pick.length >= min) {
      const chance = product(pick.map((c) => c.chance));
      const value = chance * product(pick.map((c) => c.price));
      if (chance >= lo && chance <= hi && value > bestValue) { best = [...pick]; bestValue = value; }
    }
    if (pick.length === max) return;
    for (let i = start; i < pool.length; i += 1) if (!pick.some((c) => c.game === pool[i]!.game)) walk(i + 1, [...pick, pool[i]!]);
  };
  walk(0, []);
  return best as Candidate[] | null;
}

type Proposal = { legs: Candidate[]; share: number; why: string };
const pc = (x: number) => `${Math.round(x * 100)}%`;
const strip = ({ value: _v, game: _g, ...leg }: Candidate): BetLeg => leg;

/** What each style needs, said when a bettor sits out with games to choose from. */
export const NEEDS: Record<Style, string> = {
  safe: "a favourite of 72% or more at 1.15 or better",
  medium: "2-3 legs of 45% or more that together make 35-65%",
  aggressive: "an underdog at 2.50-8.00, or a 3-5 leg parlay of 8-30%",
  ten: "at least 2 games with a leg of 65% or more at 1.10 or better",
  thirty: "at least 2 games with a leg of 65% or more at 1.10 or better",
};

/** What a bettor of this style would bet today from these legs, before stakes are sized. */
export function decide(style: Style, legs: Candidate[], long: Candidate[]): Proposal[] {
  const out: Proposal[] = [];
  if (style === "safe") {
    const pool = bestPerGame(legs.filter((c) => c.chance >= 0.72 && c.price >= 1.15 && c.value >= 0.95), (c) => c.value);
    for (const c of pool.slice(0, 2)) out.push({ legs: [c], share: 0.05, why: `a ${pc(c.chance)} favourite at ${c.price.toFixed(2)}` });
  } else if (style === "medium") {
    const pool = byValue(legs, 0.92, 20);
    const combo = bestCombo(pool, 2, 3, 0.35, 0.65);
    if (combo && product(combo.map((c) => c.value)) >= 0.88) out.push({ legs: combo, share: 0.03, why: `${combo.length} likely legs, together ${pc(product(combo.map((c) => c.chance)))}` });
  } else if (style === "aggressive") {
    const dog = bestPerGame(legs.filter((c) => c.price >= 2.5 && c.price <= 8 && c.value >= 0.92), (c) => c.value)[0];
    if (dog) out.push({ legs: [dog], share: 0.015, why: `an underdog at ${dog.price.toFixed(2)}, ${pc(dog.chance)} to win` });
    const pool = byValue(legs.filter((c) => c.game !== dog?.game), 0.9, 20);
    const combo = bestCombo(pool, 3, 5, 0.08, 0.3);
    if (combo && product(combo.map((c) => c.value)) >= 0.8) out.push({ legs: combo, share: 0.01, why: `a ${combo.length}-leg parlay, ${pc(product(combo.map((c) => c.chance)))} to come in` });
  } else {
    const max = style === "ten" ? 10 : 30;
    // The games are those with the likeliest legs, as before: a parlay returns its legs' returns multiplied, and every leg
    // returns under a dollar, so more legs only lose more. In each, the leg in any market that returns most per dollar:
    // a 95-cent handicap beats a 93-cent favourite, though it comes in less often (the owner's choice, 10 Dec).
    const games = bestPerGame(long.filter((c) => c.chance >= 0.65 && c.price >= 1.1), (c) => c.chance + c.value / 1000).slice(0, max);
    const pool = games.map((g) => bestPerGame(long.filter((c) => c.game === g.game && c.chance >= LEG_MIN && c.price >= 1.1), (c) => c.value)[0] ?? g);
    if (pool.length >= 2) out.push({ legs: pool.sort((a, b) => a.kickoff.localeCompare(b.kickoff)), share: style === "ten" ? 0.01 : 0.005, why: `${pool.length} of the likeliest legs${pool.length < max ? ` (only ${pool.length} in the window)` : ""}` });
  }
  return out;
}

/**
 * Stake for one proposal: its share of the bettor's money, scaled up to 1.5x for a better price
 * and down to 0.5x for a worse one, halved below $200, rounded down to 50 cents, raised to
 * MIN_STAKE when smaller, never more than its free cash or the open-bets ceiling allows: a bettor
 * that cannot put MIN_STAKE down within them sits the bet out.
 */
export function stakeFor(share: number, value: number, cash: number, total: number, open: number) {
  const scale = Math.min(1.5, Math.max(0.5, 1 + 8 * (value - 0.96)));
  const careful = total < CAREFUL_BELOW ? 0.5 : 1;
  const room = Math.max(0, total * MAX_OPEN_SHARE - open);
  const stake = Math.floor(Math.min(Math.max(total * share * scale * careful, MIN_STAKE), cash, room) * 2) / 2;
  return stake >= MIN_STAKE ? stake : 0;
}

/** Today's run: settle what has finished, then (once a day) let each bettor still in place its bets. */
export function runBettors(ledger: Ledger, board: Board | null, books: Books | null, results: Map<string, Result>, now = new Date()) {
  const settled = settle(ledger, results, now);
  const day = now.toISOString().slice(0, 10);
  let placed = 0;
  const bet = board && !ledger.days.includes(day);
  if (bet) {
    if (books) attachBooks(board, books);
    ledger.started ??= now.toISOString();
    ledger.days.push(day);
    for (const b of BETTORS) {
      const note = (text: string) => { (ledger.notes[b.id] ??= []).push([day, text]); };
      if (eliminated(ledger, b.id)) continue;
      const openTickets = ledger.tickets.filter((t) => t.bettor === b.id && t.status === "open");
      const busy = new Set(openTickets.flatMap((t) => t.legs.map((l) => l.id)));
      if ((b.style === "ten" || b.style === "thirty") && openTickets.length) { note("waited: its parlay is still running"); continue; }
      const fresh = (c: Candidate) => !busy.has(c.game);
      const long = b.style === "ten" || b.style === "thirty";
      const pool = candidates(board, b.group, now, long ? LONG_MS : DAY_MS).filter(fresh);
      const proposals = decide(b.style, long ? [] : pool, long ? pool : []);
      const made: string[] = [];
      let capped = false;
      for (const p of proposals) {
        const m = money(ledger, b.id);
        const price = cents(product(p.legs.map((c) => c.price)));
        const chance = product(p.legs.map((c) => c.chance));
        const stake = stakeFor(p.share, chance * price, m.cash, m.total, m.open);
        if (!stake) { capped = true; continue; }
        ledger.tickets.push({ id: `${day}-${b.id}-${made.length + 1}`, bettor: b.id, placed: now.toISOString(), legs: p.legs.map(strip), stake, price, chance: Math.round(chance * 10000) / 10000, status: "open", payout: null, settled: null, why: p.why });
        made.push(`$${stake.toFixed(2)} on ${p.why}`);
        placed += 1;
      }
      const games = new Set(pool.map((c) => c.game)).size;
      const title = GROUPS.find((g) => g.key === b.group)!.title;
      note(made.length ? `bet ${made.join("; ")}`
        : capped ? `held back: its stakes in play already reach ${Math.round(MAX_OPEN_SHARE * 100)}% of its money`
        : !games ? `sat out: no ${b.group === "mix" ? "" : `${title} `}games priced in the next ${long ? "four days" : "day"}`
        : `sat out: ${games} game${games === 1 ? "" : "s"} priced, but none gave ${NEEDS[b.style]}`);
    }
  }
  for (const b of BETTORS) {
    const h = (ledger.history[b.id] ??= []);
    if (!ledger.started) continue;
    // The balance: a bet's stake leaves it when placed and a win's return comes back in (the owner's choice, 9 Dec 2026).
    const balance = money(ledger, b.id).cash;
    if (h.length && h[h.length - 1]![0] === day) h[h.length - 1]![1] = balance;
    else h.push([day, balance]);
  }
  return { settled, placed, day, bet: Boolean(bet) };
}

/** Below this many settled bets, a bettor's lead or lag on its expected profit is mostly luck. */
export const ENOUGH_BETS = 100;

/** How many legs were bet at each book's price, for one group or all: BetMGM's share is the point. */
export function booksUsed(ledger: Ledger, group?: Group) {
  const out: Record<string, number> = {};
  for (const t of ledger.tickets) {
    if (group && !t.bettor.startsWith(`${group}-`)) continue;
    for (const l of t.legs) { const b = l.book ?? "betmgm"; out[b] = (out[b] ?? 0) + 1; }
  }
  return out;
}

export function saveLedger(ledger: Ledger, path = LEDGER_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(ledger, null, 1)}\n`);
}

/** A bettor's record, for the page. */
export function stats(ledger: Ledger, bettor: string) {
  const mine = ledger.tickets.filter((t) => t.bettor === bettor);
  const done = mine.filter((t) => t.status === "won" || t.status === "lost");
  const staked = done.reduce((a, t) => a + t.stake, 0);
  const returned = done.reduce((a, t) => a + (t.payout ?? 0), 0);
  const won = done.filter((t) => t.status === "won");
  const h = ledger.history[bettor] ?? [];
  const low = h.reduce((a, [, v]) => Math.min(a, v), ledger.start);
  const high = h.reduce((a, [, v]) => Math.max(a, v), ledger.start);
  return {
    ...money(ledger, bettor), openStake: money(ledger, bettor).open, bets: mine.length, settled: done.length, won: won.length, open: mine.filter((t) => t.status === "open").length,
    staked: cents(staked), profit: cents(returned - staked), roi: staked ? (returned - staked) / staked : null,
    expected: Math.round(done.reduce((a, t) => a + t.chance, 0) * 10) / 10,
    // What the settled bets should have made by the engine's chances at the prices taken: stake × (chance × price − 1).
    expectedProfit: cents(done.reduce((a, t) => a + t.stake * (t.chance * t.price - 1), 0)),
    best: won.reduce((a, t) => Math.max(a, (t.payout ?? 0) - t.stake), 0), low, high,
    out: eliminated(ledger, bettor),
  };
}
