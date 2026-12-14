import { describe, expect, it } from "vitest";

import { attachUsAnalyst, gap, marketHome, renderAnalyst, renderUsAnalyst, type Analyst, type AnalystGame, type UsAnalyst } from "../../src/dashboard/analyst.js";

const f = (p: [number, number, number]) => ({ p, goals: [1.6, 0.9] as [number, number], over25: 0.5, btts: 0.45, score: "1-0", score_p: 0.12 });
const game = (o: Partial<AnalystGame> = {}): AnalystGame => ({
  id: "g1", league: "ger.1", kickoff: "2026-12-06T14:30Z", home: "Bayern Munich", away: "SC Paderborn 07", early: f([0.7, 0.18, 0.12]),
  xi: {
    home: { formation: "4-2-3-1", players: [["Manuel Neuer", "G"]], out: [], injured: [{ name: "Michael Olise", t: "Olise verletzt", p: "kicker", at: "2026-12-03T10:00Z", u: "https://kicker.de/x" }],
      key: [{ name: "Harry Kane", impact: 0.17, missing: null }, { name: "Michael Olise", impact: 0.46, missing: "reported out: Olise verletzt (kicker)" }] },
    away: { formation: "4-4-2", players: [["<script>", "G"]], out: [] },
  },
  style: { home: { press: [8, 0] }, away: { press: [14, 2] } }, market: [0.82, 0.11, 0.07], ...o,
});
const analyst = (games: AnalystGame[]): Analyst => ({ built: "2026-12-05T06:00Z", games: Object.fromEntries(games.map((g) => [g.id, g])), record: {}, tested: null });

describe("the Analyst tab", () => {
  it("shows each game's last meetings from the weekly board, by game id", () => {
    const html = renderAnalyst(analyst([game(), game({ id: "g2" })]), { g1: { h2h: [["2025-04-12", 0, 4, 0]], sim: { home: { w: 30, d: 3, l: 1, n: 34, share: 0.35 } } } });
    expect(html).toContain('<li><span class="h lost">SC Paderborn 07</span><span class="board"><span class="lose">0</span><span class="win">4</span></span><span class="w won">Bayern Munich</span><span class="when">Apr 2025</span></li>');
    expect(html.match(/Last meetings/g)).toHaveLength(1);
    expect(html).toContain("Bayern Munich at home since 2019, against sides as strong as SC Paderborn 07: <b>won 30</b>, drew 3, lost 1");
  });

  it("says when there is nothing yet", () => {
    expect(renderAnalyst(null)).toContain("No football Analyst forecasts yet");
  });

  it("shows the forecast, the bookmakers, key players missing and the style words, escaped", () => {
    const html = renderAnalyst(analyst([game()]));
    // Which result and which way: the Analyst 70% on Bayern to win, the bookmakers 82%.
    expect(html).toContain(">Analyst 70% on Bayern Munich win, bookmakers 82%</span>");
    expect(html).toContain(`Key player out: <span class="who">Bayern Munich</span> Michael Olise`);
    expect(html).toContain("presses hard");
    expect(html).toContain("sits off");
    expect(html).not.toContain("<script>");
  });

  it("shows chances above 75% in green, and no others", () => {
    const html = renderAnalyst(analyst([game({ early: f([0.76, 0.14, 0.1]), market: null })]));
    expect(html).toContain('<b><span class="an-sure">76%</span></b>');
    // Once in the folded summary and once in the opened forecast.
    expect(html.match(/class="an-sure"/g)).toHaveLength(2);
    expect(renderAnalyst(analyst([game({ early: f([0.75, 0.15, 0.1]), market: null })]))).not.toContain('class="an-sure"');
  });

  it("says a key player is not starting, rather than out, once line-ups are confirmed", () => {
    const html = renderAnalyst(analyst([game({ confirmed: f([0.7, 0.18, 0.12]) })]));
    expect(html).toContain("Key player not starting: ");
    expect(html).not.toContain("Key player out: ");
  });

  it("measures disagreement on the confirmed forecast once there is one", () => {
    expect(gap(game())).toBeCloseTo(0.12);
    expect(gap(game({ confirmed: f([0.8, 0.12, 0.08]) }))).toBeCloseTo(0.02);
    expect(gap(game({ market: null }))).toBeNull();
  });
});

describe("the US Analyst", () => {
  const soon = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  const us: UsAnalyst = {
    built: "2026-12-14T05:20Z",
    games: {
      "1": { league: "nba", kickoff: soon(5), home: "Cavaliers", away: "Spurs <b>", p: 0.62, set: "ratings" },
      "2": { league: "nhl", kickoff: soon(6), home: "Rangers", away: "Bruins", p: 0.55, set: "ratings" },
      "3": { league: "nba", kickoff: soon(-30), home: "Old", away: "Game", p: 0.5, set: "ratings" },
    },
    eval: { from: "2025-11", leagues: { nba: { scores: { ratings: { games: 1312, favourite_won: 0.6745, log_loss: 0.61 }, bookmakers: { games: 1312, favourite_won: 0.6791, log_loss: 0.58 },
      agreement: { set: "ratings", agree_share: 0.8537, agree_all: { games: 1120, favourite_won: 0.7071 }, disagree_all: { games: 192, favourite_won: 0.5156 } } } } } },
  };
  const board = [
    { id: "1", legs: [{ m: "winner", s: "home", p: 1.5, pf: 0.64 }, { m: "winner", s: "away", p: 2.7, pf: 0.36 }] },
    { id: "2", legs: [{ m: "winner", s: "home", p: 2.2 }, { m: "winner", s: "away", p: 1.7 }] },
  ];

  it("reads the bookmakers' home chance from Pinnacle, else the board's price, without margin", () => {
    expect(marketHome(board[0])).toBeCloseTo(0.64, 6);
    expect(marketHome(board[1])).toBeCloseTo((1 / 2.2) / (1 / 2.2 + 1 / 1.7), 6);
    expect(marketHome(undefined)).toBeNull();
  });

  it("puts each game's home-win chance on the board games it covers", () => {
    const b = { games: [{ id: "1" }, { id: "9" }] as Array<{ id: string; [k: string]: unknown }> };
    expect(attachUsAnalyst(b, us)).toEqual({ built: us.built, games: 1 });
    expect(b.games[0]!.ua).toEqual({ p: 0.62 });
    expect(b.games[1]!.ua).toBeUndefined();
  });

  it("lists the coming games with both chances, whether the favourites match, and its record", () => {
    const html = renderUsAnalyst(us, board);
    expect(html).toContain("Same favourite as the bookmakers");
    expect(html).toContain("Analyst picks Rangers, bookmakers Bruins");
    expect(html).toContain("Spurs &#60;b&#62;");
    expect(html).not.toContain("Spurs <b>");
    expect(html).not.toContain(">Old<");
    expect(html).toContain("71%");
    expect(renderAnalyst(null, {}, us, board)).toContain("American sports");
  });
});

