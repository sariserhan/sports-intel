import { it, expect } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { parseBookEvents, type Books } from "../../src/dashboard/books.js";
import type { BoardGame } from "../../src/dashboard/builder.js";
import type { V4Data } from "../../src/dashboard/v4.js";
import type { V5Data } from "../../src/dashboard/v5.js";
import { evaluate, midpoint, recordValue } from "../../src/dashboard/value-v2.js";

const at = "2026-12-17T10:00:00.000Z",
  kickoff = "2026-12-17T12:00:00Z",
  now = Date.parse(at);
const game = {
  id: "123",
  competition: "eng.1",
  sport: "soccer",
  kickoff,
  home: "Everton",
  away: "Tottenham",
  legs: [{ m: "winner", s: "home", l: null, p: 2.1 }],
} as BoardGame;
const event = { home: game.home, away: game.away, commence: kickoff };
const books = {
  soccer: {
    "en.1": {
      events: [
        {
          ...event,
          books: {
            pinnacle: { at, h2h: { home: 2, draw: 4, away: 4 } },
            betmgm: { at, h2h: { home: 2.2 } },
          },
        },
      ],
    },
  },
} as unknown as Books;
const odds = (p: number) => ({ bid: p - 0.01, ask: p + 0.01, depth: 20 });
const venue = { ...event, home_ask: odds(0.5), away_ask: odds(0.25), draw_ask: odds(0.25) };
const exchanges = { fetched: at, kalshi: [venue], polymarket: [venue], faults: [] };
const v4 = {
  byId: new Map([["123", { kickoff, issuedAt: at, probabilities: { V4: [0.5, 0.25, 0.25] } }]]),
} as unknown as V4Data;
const v5 = (abstain = false) =>
  ({
    payload: { games: [{ id: "123", kickoff, issuedAt: at, abstain, probabilities: { V5: [0.55, 0.2, 0.25] } }] },
  }) as unknown as V5Data;
it("only publishes categorical agreement, respects abstentions and expires quotes", () => {
  const rows = evaluate([game], books, exchanges, v4, v5(), now);
  expect(rows[0]?.signal.rating).toBe("strong");
  expect(JSON.stringify(rows[0]?.signal)).not.toMatch(/price|bid|ask|probabilities|0\.5/);
  expect(evaluate([game], books, exchanges, v4, v5(true), now)[0]?.signal).toMatchObject({
    rating: "limited",
    votes: { v5: null },
  });
  expect(evaluate([game], books, null, null, null, now)[0]?.signal.votes.exchange).toBeNull();
  expect(evaluate([game], books, { ...exchanges, fetched: "2026-12-16T10:00Z" }, v4, v5(), now)[0]?.signal.rating).toBe(
    "limited",
  );
  expect(evaluate([game], books, exchanges, v4, v5(), Date.parse(kickoff))).toEqual([]);
  expect(
    evaluate([{ ...game, kickoff: "2026-12-17T12:05Z" }], books, exchanges, v4, v5(), now)[0]?.signal.votes,
  ).toEqual({ exchange: true, v4: null, v5: null });
});
it("requires complete, uncrossed, narrow markets and rejects inadequate known depth", () => {
  for (const q of [
    undefined,
    { bid: null, ask: 0.51 },
    { bid: 0.51, ask: 0.49 },
    { bid: 0.44, ask: 0.51 },
    { ...odds(0.5), depth: 1 },
  ])
    expect(midpoint([odds(0.5), q])).toBeNull();
  expect(midpoint([odds(0.5), odds(0.5)])?.chances).toEqual([0.5, 0.5]);
});
it("uses both back and lay, swaps teams, and does not double-count Betfair regions", () => {
  const uk = parseBookEvents(
    JSON.stringify([
      {
        home_team: game.away,
        away_team: game.home,
        commence_time: kickoff,
        bookmakers: ["betfair_ex_uk", "smarkets", "betfair_ex_eu"].map((key) => ({
          key,
          last_update: at,
          markets: ["h2h", "h2h_lay"].map((key, i) => ({
            key,
            outcomes: [
              { name: game.home, price: 2 + i * 0.04 },
              { name: game.away, price: 4 + i * 0.05 },
              { name: "Draw", price: 4 + i * 0.05 },
            ],
          })),
        })),
      },
    ]),
    null,
  );
  const [r] = evaluate([game], books, null, v4, null, now, uk);
  expect(r?.signal).toMatchObject({ rating: "supported", venues: ["betfair", "smarkets"], depth: false });
});
it("retains the price at first publication and never records an expired signal", () => {
  const dir = mkdtempSync(tmpdir() + "/v2-"),
    path = dir + "/log";
  try {
    const rows = evaluate([game], books, exchanges, v4, v5(), now);
    recordValue(rows, new Date(kickoff), path);
    recordValue(rows, new Date(now), path);
    recordValue(
      rows.map((r) => ({ ...r, price: 4 })),
      new Date(now + 1000),
      path,
    );
    expect(Object.values(JSON.parse(readFileSync(path, "utf8")))).toMatchObject([{ price: 2.2, found: at }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
