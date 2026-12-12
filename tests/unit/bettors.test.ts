import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { BETTORS, DEFAULT_SETTINGS, NAMES, loadBettorSettings, booksUsed, decide, emptyLedger, eliminated, money, runBettors, settle, settleLeg, stakeFor, stats, type Candidate, type Ledger, type Result, type Ticket } from "../../src/dashboard/bettors.js";
import { BETTORS_SCRIPT, nextBet, nextRun, phaseOf, renderBettors } from "../../src/dashboard/bettors-page.js";
import type { Books } from "../../src/dashboard/books.js";
import type { Board, BoardGame } from "../../src/dashboard/builder.js";

const NOW = new Date("2026-12-09T05:30:00Z");
const hours = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();

/** A Premier League game with a home favourite, the draw and an away underdog, BetMGM prices from `books`. */
function game(id: string, home: string, away: string, kickoff: string, c: [number, number, number], p: [number, number, number], o: Partial<BoardGame> = {}): BoardGame {
  return {
    id, sport: "soccer", competition: "eng.1", kickoff, home, away, hold: { home: [], away: [], total: [] },
    legs: [
      { m: "winner", s: "home", l: null, t: `${home} to win`, p: p[0], f: c[0], c: c[0], u: true },
      { m: "winner", s: "draw", l: null, t: "Draw", p: p[1], f: c[1], c: c[1], u: true },
      { m: "winner", s: "away", l: null, t: `${away} to win`, p: p[2], f: c[2], c: c[2], u: true },
    ], ...o,
  };
}
const TEAMS = ["Arsenal", "Chelsea", "Liverpool", "Everton", "Fulham", "Brentford", "Leeds United", "Burnley", "Wolves", "Spurs", "Brighton", "Bournemouth", "Newcastle", "Sunderland", "Aston Villa", "West Ham", "Crystal Palace", "Nottingham Forest", "Manchester City", "Manchester United"];
function board(n = 10): Board {
  const games = Array.from({ length: n }, (_, i) => game(`g${i}`, TEAMS[(2 * i) % 20]!, TEAMS[(2 * i + 1) % 20]!, hours(6 + i), [0.78, 0.14, 0.08], [1.25, 6.5, 11]));
  return { games, history: {} };
}
/** BetMGM's prices for the board, as books.json carries them. */
function books(b: Board, mgm = (p: number) => p): Books {
  return {
    fetched: NOW.toISOString(), sports: {}, credits: null, note: null,
    soccer: { "en.1": { at: NOW.toISOString(), markets: ["h2h"], events: b.games.map((g) => ({ home: g.home, away: g.away, commence: g.kickoff, books: { betmgm: { at: NOW.toISOString(), h2h: { home: mgm(g.legs[0]!.p), draw: mgm(g.legs[1]!.p), away: mgm(g.legs[2]!.p) } } } })) } },
  };
}
const cand = (game: string, chance: number, price: number, kickoff = hours(5)): Candidate => ({ id: game, game, sport: "soccer", competition: "eng.1", kickoff, home: "H", away: "A", m: "winner", s: "home", l: null, t: `${game} to win`, price, chance, value: chance * price });

describe("the paper bettors", () => {
  it("are 22: five styles in soccer and the mix, no 30-leg bettor in the NBA, NFL or NHL, each with a name", () => {
    expect(BETTORS).toHaveLength(22);
    expect(BETTORS.filter((b) => b.style === "thirty").map((b) => b.group)).toEqual(["soccer", "mix"]);
    expect(new Set(BETTORS.map((b) => b.name)).size).toBe(22);
    expect(NAMES.nba.thirty).toBeUndefined();
  });

  it("settles a leg as the engine does: football on 90 minutes, a push void", () => {
    expect(settleLeg({ m: "winner", s: "home", l: null }, 2, 1)).toBe(1);
    expect(settleLeg({ m: "winner", s: "home", l: null }, 1, 1, "AET")).toBe(0);
    expect(settleLeg({ m: "winner", s: "draw", l: null }, 2, 1, "FT-Pens")).toBe(1);
    expect(settleLeg({ m: "winner", s: "home", l: null }, 20, 20, null, "football")).toBeNull();
    expect(settleLeg({ m: "total", s: "over", l: 5.5 }, 3, 3)).toBe(1);
    expect(settleLeg({ m: "handicap", s: "away", l: 1.5 }, 2, 1)).toBe(1);
    expect(settleLeg({ m: "handicap", s: "home", l: -1 }, 2, 1)).toBeNull();
  });

  it("sizes a stake from the bettor's money, smaller below $200, at least $10, never over its free cash or the open ceiling", () => {
    expect(stakeFor(0.05, 0.96, 500, 500, 0)).toBe(25);
    expect(stakeFor(0.05, 1.1, 500, 500, 0)).toBe(37.5);
    expect(stakeFor(0.05, 0.8, 500, 500, 0)).toBe(12.5);
    // Under $10 is raised to $10: $150 at 5%, halved, is $3.75; the 30-leg parlay's 0.5% of $500 is $2.50.
    expect(stakeFor(0.05, 0.96, 150, 150, 0)).toBe(10);
    expect(stakeFor(0.005, 0.96, 500, 500, 0)).toBe(10);
    // $10 must fit under the open-bets ceiling ($100 of $500) and in the free cash, or the bet is sat out.
    expect(stakeFor(0.05, 0.96, 500, 500, 85)).toBe(15);
    expect(stakeFor(0.05, 0.96, 500, 500, 95)).toBe(0);
    expect(stakeFor(0.05, 0.96, 9.5, 60, 50.5)).toBe(0);
    expect(stakeFor(0.05, 0.96, 0.8, 0.8, 0)).toBe(0);
  });

  it("decides by style: safe singles on favourites, a medium double, an underdog and a short parlay, and long parlays capped at their length", () => {
    const legs = [cand("a", 0.8, 1.22), cand("b", 0.76, 1.27), cand("c", 0.74, 1.3), cand("d", 0.62, 1.55), cand("e", 0.3, 3.1), cand("f", 0.55, 1.75)];
    const safe = decide("safe", legs, []);
    // Every slip must pay 1.80 times its stake: no favourite does alone, so the three likeliest together (2.01).
    expect(safe.map((p) => p.legs.map((l) => l.id))).toEqual([["a", "b", "c"]]);
    // With the owner's minimum payout at 1.20, singles on the two strongest favourites again.
    expect(decide("safe", legs, [], 1.2).map((p) => p.legs.map((l) => l.id))).toEqual([["a"], ["b"]]);
    for (const style of ["safe", "medium", "aggressive"] as const) for (const p of decide(style, legs, [])) expect(p.legs.reduce((a, l) => a * l.price, 1)).toBeGreaterThanOrEqual(1.8);
    const medium = decide("medium", legs, []);
    expect(medium).toHaveLength(1);
    const chance = medium[0]!.legs.reduce((a, l) => a * l.chance, 1);
    expect(chance).toBeGreaterThanOrEqual(0.35);
    expect(chance).toBeLessThanOrEqual(0.65);
    const aggressive = decide("aggressive", legs, []);
    expect(aggressive[0]!.legs.map((l) => l.id)).toEqual(["e"]);
    expect(aggressive[1]!.legs.length).toBeGreaterThanOrEqual(3);
    expect(aggressive[1]!.legs.some((l) => l.id === "e")).toBe(false);
    const many = Array.from({ length: 40 }, (_, i) => cand(`m${i}`, 0.7 + (i % 10) / 100, 1.3, hours(i)));
    expect(decide("ten", [], many)[0]!.legs).toHaveLength(10);
    expect(decide("thirty", [], many)[0]!.legs).toHaveLength(30);
    // Fewer games than its length: the longest parlay there is, and it says so.
    const few = decide("thirty", [], many.slice(0, 7))[0]!;
    expect(few.legs).toHaveLength(7);
    expect(few.why).toContain("only 7 in the window");
    expect(decide("ten", [], many.slice(0, 1))).toEqual([]);
  });

  it("takes the leg in any market that returns most per dollar, never two legs of one game", () => {
    const leg = (game: string, m: string, s: string, chance: number, price: number, at = 5): Candidate => ({ ...cand(game, chance, price, hours(at)), m, s, l: m === "winner" ? null : 4.5 });
    // Each game: a favourite returning 93.6 cents on the dollar, and a handicap or total returning 95.5.
    const long = Array.from({ length: 12 }, (_, i) => [leg(`g${i}`, "winner", "home", 0.8, 1.17, i), leg(`g${i}`, i % 2 ? "total" : "handicap", i % 2 ? "over" : "away", 0.5, 1.91, i)]).flat();
    const ten = decide("ten", [], long)[0]!.legs;
    expect(ten).toHaveLength(10);
    expect(new Set(ten.map((l) => l.id)).size).toBe(10);
    expect(new Set(ten.map((l) => l.m))).toEqual(new Set(["handicap", "total"]));
    // A coin flip at 1.91 pays the 1.80 minimum alone, and returns most per dollar.
    expect(decide("medium", long, [])[0]!.legs).toMatchObject([{ m: expect.not.stringMatching(/^winner$/) }]);
    // At a 2.20 minimum it needs a double, and mixes them: a 50% total beside an 80% favourite makes 40%; two coin flips make only 25%.
    const medium = decide("medium", long, [], 2.2)[0]!.legs;
    expect(new Set(medium.map((l) => l.id)).size).toBe(medium.length);
    expect(medium.some((l) => l.m === "winner")).toBe(true);
    expect(medium.some((l) => l.m !== "winner")).toBe(true);
  });

  it("bets at BetMGM's price first, skipping a held-back side, and never twice on one day", () => {
    const b = board();
    b.games[0]!.hold.home = ["backed side cold"];
    const ledger = emptyLedger();
    const r = runBettors(ledger, b, books(b, (p) => Math.round(p * 1.03 * 100) / 100), new Map(), NOW);
    expect(r.bet).toBe(true);
    expect(r.placed).toBeGreaterThan(0);
    const legs = ledger.tickets.flatMap((t) => t.legs);
    expect(legs.every((l) => l.price === Math.round(b.games.find((g) => g.id === l.id)!.legs.find((x) => x.s === l.s)!.p * 1.03 * 100) / 100)).toBe(true);
    expect(legs.some((l) => l.id === "g0" && l.s === "home")).toBe(false);
    expect(legs.every((l) => l.book === "betmgm")).toBe(true);
    // Only soccer is priced, so the NBA, NFL and NHL bettors sit out and say why.
    expect(ledger.tickets.some((t) => t.bettor.startsWith("nba"))).toBe(false);
    expect(ledger.notes["nba-safe"]![0]![1]).toBe("sat out: no NBA games priced in the next day");
    expect(ledger.notes["nba-ten"]![0]![1]).toBe("sat out: no NBA games priced in the next four days");
    const again = runBettors(ledger, b, books(b), new Map(), new Date(NOW.getTime() + 3_600_000));
    expect(again.placed).toBe(0);
    expect(ledger.days).toEqual(["2026-12-09"]);
    for (const x of BETTORS) expect(money(ledger, x.id).total).toBe(500);
  });

  it("takes the next book's price where BetMGM has none, and the board's own price where no book has one", () => {
    const b = board();
    const priced = books(b);
    // BetMGM has no price for g0; DraftKings, on the same call, has.
    const ev = priced.soccer["en.1"]!.events[0]!;
    ev.books = { draftkings: ev.books.betmgm! };
    const ledger = emptyLedger();
    runBettors(ledger, b, priced, new Map(), NOW);
    const legs = ledger.tickets.flatMap((t) => t.legs);
    expect(legs.filter((l) => l.id === "g0").every((l) => l.book === "draftkings")).toBe(true);
    expect(legs.filter((l) => l.id !== "g0").every((l) => l.book === "betmgm")).toBe(true);
    // No books file at all: every leg at the board's price.
    const bare = emptyLedger();
    expect(runBettors(bare, board(), null, new Map(), NOW).placed).toBeGreaterThan(0);
    expect(bare.tickets.flatMap((t) => t.legs).every((l) => l.book === "board")).toBe(true);
    expect(renderBettors(bare)).toMatch(/<span class="muted small">DraftKings · \d+%<\/span>/);
    expect(booksUsed(ledger, "soccer").draftkings).toBeGreaterThan(0);
    expect(renderBettors(ledger)).toMatch(/Prices taken: BetMGM \d+%/);
    expect(renderBettors(ledger)).toContain("0 bets settled so far");
  });

  it("says why it sat out when games were priced but none fit its style", () => {
    // Every favourite at 1.10: under the safe bettor's 1.15, so it has games but nothing to bet.
    const b = board();
    for (const g of b.games) g.legs[0]!.p = 1.1;
    const ledger = emptyLedger();
    runBettors(ledger, b, null, new Map(), NOW);
    expect(ledger.notes["soccer-safe"]![0]![1]).toBe("sat out: 10 games priced, but none gave favourites of 72% or more that together pay 1.80 or more");
  });

  it("uses the owner's rules: the file's stake and payout, records them, and shows them in a form", () => {
    const dir = mkdtempSync(join(tmpdir(), "bettor-settings-"));
    try {
      const file = join(dir, "s.json");
      expect(loadBettorSettings(file)).toEqual(DEFAULT_SETTINGS);
      writeFileSync(file, JSON.stringify({ minStake: 25, minPayout: 2.5, setAt: "2026-12-11T10:00:00Z" }));
      expect(loadBettorSettings(file)).toEqual({ minStake: 25, minPayout: 2.5, setAt: "2026-12-11T10:00:00Z" });
      for (const bad of ["{", JSON.stringify({ minStake: 0, minPayout: 2 }), JSON.stringify({ minStake: 10, minPayout: 1 }), JSON.stringify({ minStake: 10 })]) {
        writeFileSync(file, bad);
        expect(loadBettorSettings(file)).toEqual(DEFAULT_SETTINGS);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const ledger = emptyLedger();
    runBettors(ledger, board(), null, new Map(), NOW, { minStake: 25, minPayout: 2.5, setAt: "2026-12-11T10:00:00Z" });
    expect(ledger.settings).toEqual({ minStake: 25, minPayout: 2.5, setAt: "2026-12-11T10:00:00Z" });
    expect(ledger.tickets.length).toBeGreaterThan(0);
    for (const bet of ledger.tickets) {
      expect(bet.stake).toBeGreaterThanOrEqual(25);
      expect(bet.price).toBeGreaterThanOrEqual(2.5);
    }
    const html = renderBettors(ledger, "/admin/sports-intel/settings");
    expect(html).toContain('data-action="/admin/sports-intel/settings"');
    expect(html).toMatch(/name="minStake"[^>]*value="25"/);
    expect(html).toMatch(/name="minPayout"[^>]*value="2.50"/);
    expect(html).toContain("each slip paying at least 2.50 times its stake");
    // The local page has nowhere to save: the form shows the rules with its button off.
    expect(renderBettors(null)).toMatch(/<button type="submit" class="primary" disabled>/);
    expect(renderBettors(null)).toContain("(the defaults)");
    expect(stakeFor(0.005, 0.96, 500, 500, 0, 25)).toBe(25);
    expect(stakeFor(0.05, 0.96, 20, 500, 0, 25)).toBe(0);
  });

  it("does not bet without a board, and keeps the day open for a later run", () => {
    const ledger = emptyLedger();
    expect(runBettors(ledger, null, null, new Map(), NOW).bet).toBe(false);
    expect(ledger.days).toEqual([]);
    expect(ledger.started).toBeNull();
  });

  it("settles a won parlay at its legs' prices, a void leg at 1.00, and a lost leg at once", () => {
    const ledger: Ledger = { ...emptyLedger(), started: NOW.toISOString() };
    const leg = (id: string, price: number) => ({ id, sport: "soccer", competition: "eng.1", kickoff: hours(-30), home: "H", away: "A", m: "winner", s: "home", l: null, t: "H to win", price, chance: 0.7 });
    ledger.tickets.push(
      { id: "t1", bettor: "soccer-medium", placed: hours(-40), legs: [leg("w1", 1.5), leg("v1", 1.4)], stake: 10, price: 2.1, chance: 0.49, status: "open", payout: null, settled: null, why: "" },
      { id: "t2", bettor: "soccer-ten", placed: hours(-40), legs: [leg("l1", 1.3), leg("later", 1.3)], stake: 5, price: 1.69, chance: 0.49, status: "open", payout: null, settled: null, why: "" },
    );
    ledger.tickets[1]!.legs[1]!.kickoff = hours(48);
    const results = new Map<string, Result>([["w1", { hs: 2, as: 0 }], ["v1", { hs: 1, as: 1, finish: "AET" }], ["l1", { hs: 0, as: 1 }]]);
    // A draw after extra time loses a winner bet (it settles on 90 minutes); make v1 a postponed game instead.
    results.delete("v1");
    ledger.tickets[0]!.legs[1]!.kickoff = hours(-24 * 8);
    expect(settle(ledger, results, NOW)).toBe(2);
    expect(ledger.tickets[0]).toMatchObject({ status: "won", payout: 15 });
    expect(ledger.tickets[0]!.legs[1]!.result).toBe("void");
    expect(ledger.tickets[1]).toMatchObject({ status: "lost", payout: 0 });
    expect(money(ledger, "soccer-medium").total).toBe(505);
    expect(money(ledger, "soccer-ten").total).toBe(495);
    // Expected: 10 × (0.49 × 2.1 − 1) = 0.29.
    // The balance: the stake left it when placed ($490), the win's full return came back in ($15).
    expect(money(ledger, "soccer-medium").cash).toBe(505);
    expect(money(ledger, "soccer-ten").cash).toBe(495);
    expect(stats(ledger, "soccer-medium")).toMatchObject({ settled: 1, won: 1, profit: 5, expectedProfit: 0.29 });
  });

  it("eliminates a bettor that cannot afford a $10 bet, and it bets no more", () => {
    const ledger: Ledger = { ...emptyLedger(), started: NOW.toISOString(), start: 500 };
    ledger.tickets.push({ id: "x", bettor: "soccer-safe", placed: hours(-50), legs: [], stake: 491, price: 1.2, chance: 0.8, status: "lost", payout: 0, settled: hours(-20), why: "" });
    expect(eliminated(ledger, "soccer-safe")).toBe(true);
    const b = board();
    runBettors(ledger, b, books(b), new Map(), NOW);
    expect(ledger.tickets.filter((t) => t.bettor === "soccer-safe")).toHaveLength(1);
    expect(renderBettors(ledger)).toContain("Eliminated");
  });

  it("says when each bettor bets next: the next daily run, or after its parlay settles", () => {
    expect(nextRun(new Date("2026-12-12T03:00:00Z")).toISOString()).toBe("2026-12-12T05:20:00.000Z");
    expect(nextRun(new Date("2026-12-12T05:20:00Z")).toISOString()).toBe("2026-12-13T05:20:00.000Z");
    const ledger = emptyLedger();
    ledger.started = "2026-12-12T05:20:00Z";
    ledger.days = ["2026-12-12"];
    const now = new Date("2026-12-12T09:00:00Z");
    const byId = (id: string) => BETTORS.find((b) => b.id === id)!;
    // Today's run has bet: tomorrow's.
    expect(nextBet(ledger, byId("nba-safe"), now)).toContain('datetime="2026-12-13T05:20:00.000Z"');
    // A 30-leg parlay whose last game kicks off Monday 20:00: the run after it is settled, Tuesday.
    const leg = (id: string, kickoff: string) => ({ id, sport: "soccer", competition: "eng.1", kickoff, home: "A", away: "B", m: "winner", s: "home", l: null, t: "A to win", price: 1.5, chance: 0.6 });
    ledger.tickets = [{ id: "p", bettor: "mix-thirty", placed: "2026-12-12T05:20:00Z", legs: [leg("1", "2026-12-12T15:00:00Z"), leg("2", "2026-12-14T20:00:00Z")], stake: 1, price: 50, chance: 0.02, status: "open", payout: null, settled: null, why: "t" }];
    const parlay = nextBet(ledger, byId("mix-thirty"), now);
    expect(parlay).toContain("Next bet after its parlay, by");
    expect(parlay).toContain('datetime="2026-12-15T05:20:00.000Z"');
    expect(parlay).toContain('data-after="2026-12-15T00:00:00.000Z"');
    // The page shows it beside each name, on the leaderboard and on the card.
    expect(renderBettors(ledger, null, now).match(/class="bt-next /g)!.length).toBe(BETTORS.length * 2);
  });

  it("lists every bettor's bets under All bets, by where each stands, filterable by bettor", () => {
    const ledger = emptyLedger();
    ledger.started = "2026-12-10T05:30:00Z";
    const leg = (id: string, kickoff: string, result?: "won" | "lost") => ({ id, sport: "soccer", competition: "eng.1", kickoff, home: "Arsenal", away: "Everton", m: "winner", s: "home", l: null, t: "Arsenal to win", price: 1.5, chance: 0.6, ...(result ? { result, score: "2-0" } : {}) });
    const ticket = (id: string, bettor: string, status: Ticket["status"], legs: Ticket["legs"], settled: string | null = null): Ticket => ({ id, bettor, placed: "2026-12-10T05:30:00Z", legs, stake: 10, price: 2.25, chance: 0.36, status, payout: status === "won" ? 22.5 : status === "lost" ? 0 : status === "void" ? 10 : null, settled, why: "test" });
    const now = new Date("2026-12-11T16:00:00Z");
    ledger.tickets = [
      ticket("future", "nba-safe", "open", [leg("1", "2026-12-12T01:00:00Z")]),
      ticket("playing", "soccer-medium", "open", [leg("2", "2026-12-11T15:00:00Z"), leg("3", "2026-12-12T15:00:00Z")]),
      ticket("won", "soccer-safe", "won", [leg("4", "2026-12-10T15:00:00Z", "won")], "2026-12-11T06:00:00Z"),
      ticket("lost", "mix-thirty", "lost", [leg("5", "2026-12-10T15:00:00Z", "lost")], "2026-12-11T07:00:00Z"),
    ];
    expect(ledger.tickets.map((t) => phaseOf(t, now))).toEqual(["waiting", "play", "won", "lost"]);
    const html = renderBettors(ledger, null, now);
    const all = html.slice(html.indexOf('class="card bt-all"'), html.indexOf('data-group="soccer" hidden'));
    // In play first, then not started, then finished, newest first.
    expect([...all.matchAll(/data-phase="(\w+)" data-bettor="([\w-]+)"/g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(["play soccer-medium", "waiting nba-safe", "lost mix-thirty", "won soccer-safe"]);
    for (const [key, n] of [["all", 4], ["waiting", 1], ["play", 1], ["won", 1], ["lost", 1]] as const) expect(all).toContain(`data-count="${key}">${n}<`);
    expect(all).not.toContain('data-phase="void" aria-pressed');
    expect(all).toContain('data-count="new">4<');
    expect(all).toContain("placed ");
    expect(all).toContain('<option value="group:nba">All NBA bettors</option>');
    expect(all).toContain('<option value="mix-thirty">Mix 30-leg</option>');
    expect(all).toContain('<span class="badge neutral" data-ticket-out>Not started</span>');
    expect(all).toContain("$20.00 in play, +$2.50 on finished bets");
    expect(() => new Function(BETTORS_SCRIPT)).not.toThrow();
  });

  it("shows a leaderboard, a chart and a card per bettor under each group, escaped", () => {
    const b = board();
    b.games[1]!.home = "<script>";
    const ledger = emptyLedger();
    runBettors(ledger, b, books(b), new Map(), NOW);
    const html = renderBettors(ledger);
    expect(html.match(/class="sport-tab bt-tab"/g)).toHaveLength(6);
    expect(html.match(/<details class="bt-card/g)).toHaveLength(22);
    expect(html).toContain("Soccer Safe");
    expect(html).toContain("Mix 30-leg");
    expect(html).toContain("BetMGM's price where BetMGM has one");
    expect(html).toContain("Leaderboard");
    // A placed bet is out of the balance at once and shows as in play, on the leaderboard and the card's header.
    const safe = stats(ledger, "soccer-safe");
    expect(safe.cash).toBeLessThan(500);
    expect(safe.cash + safe.openStake).toBe(500);
    expect(html).toContain("Balance <b>$" + safe.cash.toFixed(2) + "</b>");
    expect(html).toMatch(/\d bets? in play · \$/);
    expect(html).toContain("Pays if it wins");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
    expect(renderBettors(null)).toContain("first bets in the next daily run");
    // A long record shows only the latest settled bets, and says so.
    const many = emptyLedger();
    many.started = NOW.toISOString();
    for (let i = 0; i < 40; i += 1) many.tickets.push({ id: `t${i}`, bettor: "nba-safe", placed: hours(-100 + i), legs: [], stake: 1, price: 1.2, chance: 0.8, status: "lost", payout: 0, settled: hours(-90 + i), why: "" });
    const long = renderBettors(many);
    expect(long).toContain("40, the latest 30 shown");
  });
});
