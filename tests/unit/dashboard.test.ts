import { describe, expect, it } from "vitest";

import { arrangePredictions, type Dashboard } from "../../src/dashboard/data.js";
import { data as football } from "./football-fixture.js";
import { bettingSlips, crest, escapeHtml, formDots, lateness, renderDashboard, transferBars, triple } from "../../src/dashboard/page.js";
import { dashboardHandler, isLocalRequest } from "../../src/dashboard/server.js";
import { club, euros, heldBack, reasons } from "../../src/dashboard/slips.js";
import { SQUAD_VALUES, squadValue } from "../../src/dashboard/squad-values.js";
import { computeStandings, ordinal, standingOf, streakOf } from "../../src/dashboard/standings.js";
import { blockers, preMatchCheck } from "../../src/dashboard/check.js";
import { newsBefore, type NewsItem } from "../../src/dashboard/news.js";
import { checkList } from "../../src/dashboard/page.js";
import { safeLogo } from "../../src/dashboard/logos.js";

const PORT = 4310;
const local = { host: `127.0.0.1:${PORT}` };

const bet = (overrides: Partial<Dashboard["bets"][number]> = {}): Dashboard["bets"][number] => ({
  code: "en.1", home: "Arsenal FC", away: "Chelsea FC", selection: "home", odds: 2, model: 0.6, market: 0.5, expected: 0.2, stake: 10, kickoff: new Date("2026-11-07T15:00:00Z"), profit: null, score: null, state: "waiting", ...overrides,
});

function dashboard(overrides: Partial<Dashboard> = {}) {
  return {
    loadedAt: new Date("2026-11-07T15:00:00Z"), runs: [], bets: [], predictions: [], leagues: [], transfer: [], counts: { usable: 0, fixtures: 0 },
    ledger: { verified: true, forecasts: 180, decisions: 44, bets: 16, oddsRows: 25233, artifacts: 20 },
    forward: { totals: { fixtures: 45, predictions: 180 }, freshness: [] },
    forecasts: { settled: 0, scores: [], byType: [], underdogs: [], calibration: [] },
    paper: { pause: { status: "paused", recorded_at: new Date("2026-11-07T09:28:53Z") }, paper: null, roiInterval: null, coverage: [], budget: { storageMb: 1, transferMb: 1, computeCuHours: 0, oddsCredits: 1 } },
    ...overrides,
  } as unknown as Dashboard;
}

function call(handler: ReturnType<typeof dashboardHandler>, request: { url?: string; method?: string; headers?: Record<string, string> }) {
  return new Promise<{ status: number; body: string; headers: Record<string, string> }>((resolve) => {
    let [status, headers] = [0, {} as Record<string, string>];
    const response = {
      writeHead(code: number, sent: Record<string, string>) { [status, headers] = [code, sent]; return response; },
      end(body: string) { resolve({ status, body, headers }); },
    };
    void handler({ url: "/", method: "GET", headers: local, ...request } as never, response as never);
  });
}

describe("predictions", () => {
  const forecast = (model: string, market: string, probabilities: Record<string, number>, overrides = {}) => ({
    key: "en.1|a|b", code: "en.1", home: "Arsenal FC", away: "Chelsea FC", kickoff: new Date("2026-11-08T16:30:00Z"), day: "2026-11-08", model, market, probabilities, features: null, outcome: null, ft_home: 2, ft_away: 1, ...overrides,
  });

  it("puts every model's forecast for a match on one row, beside the market and the study's decision", () => {
    const [match] = arrangePredictions([
      forecast("lightgbm", "1x2", { home: 0.5, draw: 0.3, away: 0.2 }, { features: { dc_home: 0.4, dc_draw: 0.3, dc_away: 0.3, dr: 120, rate_home: 1.8, rate_away: 1.1 } }), forecast("elo", "1x2", { home: 0.6, draw: 0.2, away: 0.2 }),
      forecast("lightgbm", "over25", { yes: 0.55, no: 0.45 }), forecast("lightgbm", "btts", { yes: 0.6, no: 0.4 }),
    ], [{ key: "en.1|a|b", kickoff: new Date("2026-11-07T20:00:00Z"), market: { probabilities: { home: 0.45, draw: 0.3, away: 0.25 }, books: 20, observedAt: new Date() } } as never], [{ key: "en.1|a|b", decision: "bet", selection: "home", odds: "2.10" }]);
    expect(match).toMatchObject({ day: "2026-11-07", lightgbm: { home: 0.5 }, elo: { home: 0.6 }, dixonColes: { home: 0.4 }, facts: { ratingGap: 120, goalsHome: 1.8, form: null }, market: { books: 20 }, over25: 0.55, btts: 0.6, decision: { bet: true, odds: 2.1 } });
  });

  it("shows a score only once the forecast is settled", () => {
    const open = arrangePredictions([forecast("lightgbm", "1x2", { home: 0.5, draw: 0.3, away: 0.2 })], [], []);
    expect(open[0]).toMatchObject({ outcome: null, score: null, market: null, decision: null });
    const settled = arrangePredictions([forecast("lightgbm", "1x2", { home: 0.5, draw: 0.3, away: 0.2 }, { outcome: "home" })], [], []);
    expect(settled[0]).toMatchObject({ outcome: "home", score: "2-1" });
  });

  it("bolds the likeliest outcome", () => {
    expect(triple({ home: 0.2, draw: 0.3, away: 0.5 }, "Elo")).toContain("20 · 30 · <b>50</b>");
    expect(triple(null, "Elo")).toContain("none");
  });
});

describe("betting slips", () => {
  const now = new Date("2026-11-08T10:00:00Z");
  const match = (key: string, lightgbm: Record<string, number>, market: Record<string, number> | null, overrides = {}) => ({
    key, code: "en.1", home: `Home ${key}`, away: `Away ${key}`, kickoff: new Date("2026-11-08T15:00:00Z"), day: "2026-11-08", lightgbm, elo: null, dixonColes: null,
    market: market && { probabilities: market, books: 20, observedAt: now }, over25: 0.5, btts: 0.5, decision: null, outcome: null, score: null, ...overrides,
  }) as unknown as Dashboard["predictions"][number];
  const matches = [
    match("a", { home: 0.8, draw: 0.12, away: 0.08 }, { home: 0.82, draw: 0.11, away: 0.07 }),
    match("b", { home: 0.7, draw: 0.2, away: 0.1 }, { home: 0.6, draw: 0.25, away: 0.15 }),
    match("c", { home: 0.5, draw: 0.28, away: 0.22 }, { home: 0.4, draw: 0.3, away: 0.3 }),
    match("d", { home: 0.3, draw: 0.3, away: 0.4 }, { home: 0.5, draw: 0.25, away: 0.25 }),
    match("played", { home: 0.95, draw: 0.03, away: 0.02 }, null, { kickoff: new Date("2026-11-08T09:00:00Z") }),
  ];
  const [safest, everyLeague, risky, ambitious, value] = bettingSlips(matches, now);

  it("only uses matches that have not kicked off", () => {
    expect(bettingSlips(matches, now).flatMap((slip) => slip.legs).some((leg) => leg.match.key === "played")).toBe(false);
  });

  it("follows each slip's rule", () => {
    expect(safest!.legs.map((leg) => [leg.match.key, leg.side])).toEqual([["a", "home-draw"], ["b", "home-draw"], ["c", "home-draw"]]);
    expect(safest!.legs[0]!.model).toBeCloseTo(0.92);
    expect(safest!.legs[0]!.market).toBeCloseTo(0.93);
    expect(risky!.legs.map((leg) => [leg.match.key, leg.side])).toEqual([["a", "home"], ["b", "home"], ["c", "home"]]);
    expect(ambitious!.legs.map((leg) => leg.match.key)).toEqual(["a", "b", "c"]);
    expect(value!.legs.map((leg) => [leg.match.key, leg.side])).toEqual([["b", "home"], ["c", "home"]]);
  });

  it("leaves off every slip a match where the model and the market name different favourites", () => {
    // d: LightGBM expects the away side, the bookmakers the home side.
    expect(bettingSlips(matches, now).flatMap((slip) => slip.legs).some((leg) => leg.match.key === "d")).toBe(false);
    const unpriced = match("u", { home: 0.3, draw: 0.3, away: 0.4 }, null);
    expect(bettingSlips([unpriced], now)[2]!.legs.map((leg) => leg.match.key)).toEqual(["u"]);
  });

  it("never backs a result the model thinks less likely, whatever its price", () => {
    const palace = match("p", { home: 0.25, draw: 0.24, away: 0.51 }, { home: 0.17, draw: 0.22, away: 0.61 });
    const legs = bettingSlips([...matches, palace], now).flatMap((slip) => slip.legs).filter((leg) => leg.match.key === "p");
    expect(legs.length).toBeGreaterThan(0);
    expect(legs.every((leg) => leg.side.includes("away") || leg.side === "over")).toBe(true);
  });

  it("puts one or two of each league's safest picks on the weekly slip", () => {
    const italy = [match("i1", { home: 0.6, draw: 0.25, away: 0.15 }, null, { code: "it.1" }), match("i2", { home: 0.2, draw: 0.3, away: 0.5 }, null, { code: "it.1" })];
    const slip = bettingSlips([...matches, ...italy], now)[1]!;
    expect(slip.legs.map((leg) => [leg.match.code, leg.match.key])).toEqual([["en.1", "a"], ["en.1", "b"], ["it.1", "i1"], ["it.1", "i2"]]);
    expect(everyLeague!.legs.map((leg) => leg.match.key)).toEqual(["a", "b"]);
  });

  it("calls an outsider an outsider, and shows what is against it", () => {
    const palace = match("p", { home: 0.25, draw: 0.24, away: 0.51 }, { home: 0.17, draw: 0.22, away: 0.61 }, {
      home: "Crystal Palace FC", away: "Liverpool FC", facts: { ratingGap: -180, goalsHome: 1.1, goalsAway: 1.7, overChance: 0.5, form: { points: [1.2, 2.2], scored: [1, 2], conceded: [1.4, 0.8] }, rest: [7, 3] },
    });
    const why = reasons({ match: palace, side: "home", model: 0.25, market: 0.17 });
    expect(why[0]).toBe("Outsider, not the likely result: the Model gives it 25% and expects Liverpool (51%). It is here only because the market gives it 17%");
    expect(why).toContain("Against it: the team rating puts Crystal Palace 180 points below Liverpool");
    expect(why).toContain("Against it: Squad value: Crystal Palace €603M, Liverpool €1.09B (Transfermarkt, 8 Nov, entered by hand)");
    expect(why).toContain("Crystal Palace has had 4 more days' rest");
    expect(why.at(-1)).toBe("The Model is 8 points above the market's 17%");
  });

  it("builds the table once per match, whichever sources hold it", () => {
    const tables = computeStandings([
      { code: "en.1", home: "Arsenal F.C.", away: "Chelsea F.C.", ft_home: 2, ft_away: 0, date: "2026-09-01" },
      { code: "en.1", home: "Arsenal FC", away: "Chelsea FC", ft_home: 2, ft_away: 0, date: "2026-09-01" },
      { code: "en.1", home: "Chelsea FC", away: "Everton FC", ft_home: 1, ft_away: 1, date: "2026-09-08" },
      { code: "en.1", home: "Everton FC", away: "Arsenal FC", ft_home: 0, ft_away: 3, date: "2026-08-25" },
      { code: "en.1", home: "Chelsea FC", away: "Arsenal FC", ft_home: 1, ft_away: 0, date: null },
    ]);
    // The undated defeat counts in the table but has no place in the run of form.
    expect(standingOf(tables, "en.1", "Arsenal FC")).toMatchObject({ rank: 1, played: 3, won: 2, drawn: 0, lost: 1, points: 6, goalDifference: 4, form: ["W", "W"], home: { played: 1, won: 1 }, away: { played: 2, won: 1, lost: 1 } });
    // An undated result could sit anywhere in the run, so no streak or heat is claimed.
    expect(standingOf(tables, "en.1", "Arsenal FC")).toMatchObject({ streak: null, heat: null });
    expect(standingOf(tables, "en.1", "Chelsea FC")).toMatchObject({ form: ["L", "D"] });
    expect(standingOf(tables, "en.1", "Everton FC")).toMatchObject({ rank: 3, played: 2, points: 1 });
    expect(standingOf(tables, "en.1", "Liverpool FC")).toBeNull();
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"]);
  });

  it("flags a pick on a club far below its opponent in the table", () => {
    const leg = { match: match("t", { home: 0.45, draw: 0.3, away: 0.25 }, null, { home: "Crystal Palace FC", away: "Liverpool FC", table: { home: { rank: 17, played: 10, points: 9, goalDifference: -8, form: [] }, away: { rank: 2, played: 10, points: 22, goalDifference: 12, form: [] } } }), side: "home" as const, model: 0.45, market: null };
    expect(reasons(leg)).toContain("Against it: League position: Crystal Palace 17th on 9 points, Liverpool 2nd on 22");
  });

  it("draws form as ticks, dashes and crosses, oldest first, and says it in words", () => {
    const dots = formDots("Arsenal FC", ["W", "D", "L"]);
    expect(dots).toContain('<i class="w" aria-hidden="true">✓</i><i class="d" aria-hidden="true">–</i><i class="l now" aria-hidden="true">✕</i>');
    expect(dots).toContain('aria-label="Arsenal, last 3, oldest first: won, drew, lost"');
    // The away side reads newest first, so its latest game sits next to the "v".
    const away = formDots("Arsenal FC", ["W", "D", "L"], true);
    expect(away).toContain('<i class="l now" aria-hidden="true">✕</i><i class="d" aria-hidden="true">–</i><i class="w" aria-hidden="true">✓</i>');
    expect(away).toContain('aria-label="Arsenal, last 3, newest first: lost, drew, won"');
    expect(away).toContain("The ringed one on the left is the latest.");
    expect(formDots("Arsenal FC", [])).toContain("no recent form");
  });

  it("shows a logo only from LeagueCred's own image hosts, over https", () => {
    expect(safeLogo("https://r2.thesportsdb.com/images/media/team/badge/x.png")).toBe("https://r2.thesportsdb.com/images/media/team/badge/x.png");
    expect(safeLogo("http://r2.thesportsdb.com/x.png")).toBeNull();
    expect(safeLogo("https://www.thesportsdb.com/images/media/team/badge/v.png")).toBe("https://r2.thesportsdb.com/images/media/team/badge/v.png");
    expect(safeLogo("https://evil.example/x.png")).toBeNull();
    expect(safeLogo("javascript:alert(1)")).toBeNull();
    expect(crest(null)).not.toContain("<img");
    expect(crest('https://a.espncdn.com/x.png"onerror=alert(1)')).not.toContain('"onerror');
  });

  it("says when the last scheduled run failed and that a later run recovered", () => {
    const run = (event: string, conclusion: string, startedAt: string) => ({ id: 1, event, status: "completed", conclusion, createdAt: startedAt, startedAt, updatedAt: startedAt, headSha: "abcdef0", url: "https://example.test" });
    const page = renderDashboard(dashboard({ runs: [run("workflow_dispatch", "success", "2026-11-07T11:56:00Z"), run("schedule", "failure", "2026-11-07T11:47:00Z")] }));
    expect(page).toContain("Scheduled run 7 Nov: failure, later run fine");
    expect(page).toContain("A manual run at 2026-11-07 11:56 UTC succeeded.");
  });

  it("finds a squad value under the spelling our schedules use", () => {
    expect(SQUAD_VALUES).toHaveLength(100);
    expect(squadValue("Crystal Palace FC")).toBe(603.2);
    expect(squadValue("FC Internazionale Milano")).toBe(738.3);
    expect(squadValue("Sport Lisboa e Benfica")).toBe(422);
    expect(squadValue("SC Paderborn 07")).toBeNull();
    expect([euros(1090), euros(603.2), euros(null)]).toEqual(["€1.09B", "€603M", "under €138M"]);
  });

  it("drops legal suffixes from club names", () => {
    expect(club("Crystal Palace FC")).toBe("Crystal Palace");
    expect(club("Parma Calcio 1913")).toBe("Parma");
    expect(club("1. FC Köln")).toBe("1. FC Köln");
    expect(club("FC Barcelona")).toBe("Barcelona");
  });

  it("lists every league and says why one has no predictions yet", () => {
    const page = renderDashboard(dashboard({
      leagues: [{ code: "en.1", next: "2026-11-21", scheduled: 100 }, { code: "nl.1", next: null, scheduled: 0 }, { code: "tr.1", next: "2026-11-21", scheduled: 90 }],
      forward: { totals: { fixtures: 0, predictions: 0 }, freshness: [{ code: "en.1", status: "fresh" }, { code: "tr.1", status: "stale", reason: "newest result is 2026-10-25" }] },
    } as never));
    expect(page).toContain("Eredivisie");
    expect(page).toContain("Not collected yet");
    expect(page).toContain("Results behind");
    expect(page).toContain("Not forecast yet");
  });

  it("says so when no match is still to be played", () => {
    const page = renderDashboard(dashboard({ predictions: matches, loadedAt: new Date("2026-12-01T00:00:00Z") }));
    expect(page).toContain("No forecast match is still to be played");
  });
});

describe("the page", () => {
  it("escapes everything that came from a source", () => {
    expect(escapeHtml(`<script>"'&`)).not.toMatch(/[<>"']/);
    expect(renderDashboard(dashboard({ bets: [bet({ home: "<script>alert(1)</script>" })] }))).not.toContain("<script>alert");
    expect(renderDashboard(dashboard({}))).toContain('id="px-books" role="group" aria-label="Prices from"');
  });

  it("has a Scores tab that reads the day's games through LeagueCred", () => {
    const page = renderDashboard(dashboard(), { snapshot: true, matchesAction: "/admin/sports-intel/matches", matchAction: "/admin/sports-intel/match" });
    expect(page).toContain('data-panel="scores"');
    expect(page).toContain('data-matches="/admin/sports-intel/matches" data-match="/admin/sports-intel/match"');
    expect(page).toContain('id="sc-date"');
    expect(renderDashboard(dashboard())).toContain("admin page only");
  });

  it("says plainly when nothing has settled, and invents no figures", () => {
    const page = renderDashboard(dashboard());
    expect(page).toContain("No match is settled yet");
    expect(page).toContain("The bettors place their first bets in the next daily run");
    expect(page).not.toContain("NaN");
    expect(page).not.toContain("undefined");
  });

  it("raises a failed ledger, a lapsed pause and a missing run instead of hiding them", () => {
    const page = renderDashboard(dashboard({ ledger: { verified: false, message: "The ledger does not verify" }, runs: null, paper: { ...dashboard().paper, pause: undefined } }));
    expect(page).toContain("CHANGED");
    expect(page).toContain("NOT PAUSED");
    expect(page).toContain("gh command is unavailable");
  });

  it("keeps the actual start time and only measures from the planned slot", () => {
    expect(lateness({ event: "schedule", startedAt: "2026-11-07T11:47:09Z" })).toBe("6h 30m after the 05:17 slot");
    expect(lateness({ event: "workflow_dispatch", startedAt: "2026-11-07T11:47:09Z" })).toBeNull();
  });

  it("leaves what Neon received out of the outbound bars", () => {
    const bars = transferBars([{ kind: "wire-out:collect", runs: 1, bytes: 1_048_576 }, { kind: "wire-in:collect", runs: 1, bytes: 99_048_576 }]);
    expect(bars).toContain("collect");
    expect(bars).toContain("1.00 MB");
    expect(bars).not.toContain("wire-in");
  });
});

describe("the server", () => {
  it("answers only on this machine's own names", () => {
    expect(isLocalRequest(local, PORT)).toBe(true);
    expect(isLocalRequest({ host: `localhost:${PORT}` }, PORT)).toBe(true);
    expect(isLocalRequest({ host: `evil.example:${PORT}` }, PORT)).toBe(false);
    expect(isLocalRequest({}, PORT)).toBe(false);
    expect(isLocalRequest({ ...local, origin: "https://evil.example" }, PORT)).toBe(false);
  });

  it("refuses another site, and blocks scripts from elsewhere", async () => {
    let loads = 0;
    const handler = dashboardHandler(() => { loads += 1; return Promise.resolve(dashboard()); }, () => "page", PORT);
    expect((await call(handler, { headers: { host: "evil.example" } })).status).toBe(403);
    expect((await call(handler, { url: "/refresh", method: "POST", headers: { ...local, origin: "https://evil.example" } })).status).toBe(403);
    expect(loads).toBe(0);
    expect((await call(handler, {})).headers["content-security-policy"]).toContain("default-src 'none'");
    expect((await call(handler, {})).headers["content-security-policy"]).toContain("img-src https://r2.thesportsdb.com");
    expect((await call(handler, {})).headers["content-security-policy"]).not.toMatch(/img-src[^;]*\*/);
  });

  it("lets the browser name its own origin, or the Refresh button is refused", async () => {
    // Under no-referrer, browsers send "Origin: null" with a form post.
    const handler = dashboardHandler(() => Promise.resolve(dashboard()), () => "page", PORT);
    expect((await call(handler, {})).headers["referrer-policy"]).toBe("same-origin");
    expect(isLocalRequest({ ...local, origin: "null" }, PORT)).toBe(false);
  });

  it("starts a run only when asked from this machine, and never twice in ten minutes", async () => {
    let [clock, runs] = [1_000_000, 0];
    const trigger = () => { runs += 1; return Promise.resolve("started" as const); };
    const handler = dashboardHandler(() => Promise.resolve(dashboard()), () => "page", PORT, () => clock, trigger);
    expect((await call(handler, { url: "/run", method: "POST", headers: { ...local, origin: "https://evil.example" } })).status).toBe(403);
    expect(runs).toBe(0);
    expect((await call(handler, { url: "/run", method: "POST" })).headers.location).toBe("/?run=started");
    expect((await call(handler, { url: "/run", method: "POST" })).headers.location).toBe("/?run=too-soon");
    clock += 11 * 60_000;
    expect((await call(handler, { url: "/run", method: "POST" })).headers.location).toBe("/?run=started");
    expect(runs).toBe(2);
    expect((await call(handler, { url: "/?run=started" })).status).toBe(200);
    expect((await call(handler, { url: "/run" })).status).toBe(404);
  });

  it("asks before running, and posts to LeagueCred's own route from the saved copy", () => {
    expect(renderDashboard(dashboard())).toContain('action="/run"');
    expect(renderDashboard(dashboard())).toContain("data-confirm=");
    expect(renderDashboard(dashboard(), { snapshot: true, runAction: "/admin/sports-intel/run" })).toContain('action="/admin/sports-intel/run"');
  });

  it("holds one copy, so looking at the page costs no transfer", async () => {
    let [clock, loads] = [1_000_000, 0];
    const handler = dashboardHandler(() => { loads += 1; return Promise.resolve(dashboard()); }, () => "page", PORT, () => clock);
    await call(handler, {});
    await call(handler, {});
    expect(loads).toBe(1);
    await call(handler, { url: "/refresh", method: "POST" });
    expect(loads).toBe(1);
    clock += 60_000;
    expect((await call(handler, { url: "/refresh", method: "POST" })).status).toBe(303);
    expect(loads).toBe(2);
  });

  it("offers no route that changes anything", async () => {
    const handler = dashboardHandler(() => Promise.resolve(dashboard()), () => "page", PORT);
    expect((await call(handler, { url: "/refresh" })).status).toBe(404);
    expect((await call(handler, { url: "/data", method: "POST" })).status).toBe(404);
  });
});

describe("the pre-match check", () => {
  const now = new Date("2026-11-26T10:00:00Z");
  const kickoff = new Date("2026-11-28T15:00:00Z");
  const standing = (overrides = {}) => ({ rank: 5, played: 12, won: 6, drawn: 3, lost: 3, points: 21, scored: 20, conceded: 14, goalDifference: 6,
    home: { played: 6, won: 4, drawn: 1, lost: 1, points: 13 }, away: { played: 6, won: 2, drawn: 2, lost: 2, points: 8 }, form: ["W", "D", "L", "W", "D"], streak: null, heat: null, ...overrides });
  const item = (overrides: Partial<NewsItem> = {}): NewsItem => ({ team: "t-home", category: "injury", certainty: "reported", headline: "Star striker ruled out", url: "https://example.com/a", publisher: "example.com", player: "Sam Striker", seenAt: new Date("2026-11-25T08:00:00Z"), ...overrides });
  const match = (key: string, overrides: Record<string, unknown> = {}) => ({
    key, code: "en.1", home: `Home ${key}`, away: `Away ${key}`, kickoff, day: "2026-11-28", lightgbm: { home: 0.7, draw: 0.2, away: 0.1 }, elo: null, dixonColes: null,
    market: { probabilities: { home: 0.68, draw: 0.2, away: 0.12 }, books: 20, observedAt: now }, over25: 0.5, btts: 0.5, decision: null, outcome: null, score: null,
    table: { home: standing({ rank: 2 }), away: standing({ rank: 14 }) }, news: { home: [], away: [], linked: { home: true, away: true } }, ...overrides,
  }) as unknown as Dashboard["predictions"][number];
  const homeWin = (m: Dashboard["predictions"][number]) => ({ match: m, side: "home" as const, model: 0.7, market: 0.68 });
  const onSlips = (matches: Dashboard["predictions"][number][]) => new Set(bettingSlips(matches, now).filter((slip) => slip.title !== "Goals").flatMap((slip) => slip.legs.map((leg) => leg.match.key)));

  it("states each side's table, games played, W-D-L and its home or away record", () => {
    const lines = preMatchCheck(homeWin(match("a"))).map((line) => line.text);
    expect(lines).toContain("Home a: 2nd, 12 played, W6 D3 L3, 21 points, goal difference +6. At home W4 D1 L1");
    expect(lines).toContain("Away a: 14th, 12 played, W6 D3 L3, 21 points, goal difference +6. Away W2 D2 L2");
    expect(lines).toContain("Home a: no team news in the 7 days before kickoff");
  });

  it("holds back a pick whose side has a named absence, and says why", () => {
    const hurt = match("h", { news: { home: [item()], away: [], linked: { home: true, away: true } } });
    expect(blockers(homeWin(hurt)).map((line) => line.text)).toEqual(["Against it: Injury, reported: Sam Striker (Home h). “Star striker ruled out”"]);
    expect(onSlips([hurt, match("ok")])).toEqual(new Set(["ok"]));
    expect(heldBack([hurt, match("ok")], now).map((entry) => entry.leg.match.key)).toEqual(["h"]);
  });

  it("counts the opponent's absence for the pick, and lets a later return clear an injury", () => {
    const theirs = match("o", { news: { home: [], away: [item({ team: "t-away" })], linked: { home: true, away: true } } });
    expect(blockers(homeWin(theirs))).toEqual([]);
    expect(preMatchCheck(homeWin(theirs)).find((line) => line.text.includes("Sam Striker"))?.tone).toBe("for");
    const back = match("r", { news: { home: [item({ category: "recovery", headline: "Striker back in training", seenAt: new Date("2026-11-26T08:00:00Z") }), item()], away: [], linked: { home: true, away: true } } });
    expect(blockers(homeWin(back))).toEqual([]);
  });

  it("warns about unnamed injury news and rumours without holding the pick back", () => {
    const vague = match("v", { news: { home: [item({ player: null, headline: "Injury update ahead of the weekend" }), item({ category: "transfer_rumor", certainty: "rumored", headline: "Club linked with striker" })], away: [], linked: { home: true, away: true } } });
    const lines = preMatchCheck(homeWin(vague));
    expect(blockers(homeWin(vague))).toEqual([]);
    expect(lines.find((line) => line.text.startsWith("Against it, unnamed"))?.tone).toBe("against");
    expect(lines.find((line) => line.text.startsWith("Rumour: "))?.tone).toBe("info");
  });

  it("holds back a cold side, a side on a losing run, and one facing a hot opponent", () => {
    const cold = match("c", { table: { home: standing({ heat: "cold", form: ["L", "D", "L", "W", "L"] }), away: standing() } });
    const losing = match("l", { table: { home: standing({ streak: { kind: "lost", length: 3 } }), away: standing() } });
    const hot = match("x", { table: { home: standing(), away: standing({ heat: "hot", form: ["W", "W", "W", "W", "D"] }) } });
    expect(blockers(homeWin(cold)).map((line) => line.text)).toEqual(["Against it: Home c is cold: 4 points from the last 5 (4 or fewer)"]);
    expect(blockers(homeWin(losing)).map((line) => line.text)).toEqual(["Against it: Home l lost 3 in a row"]);
    expect(blockers(homeWin(hot)).map((line) => line.text)).toEqual(["Against it: Away x is hot: 13 points from the last 5 (11 or more)"]);
    expect(onSlips([cold, losing, hot])).toEqual(new Set());
  });

  it("says what it could not check instead of passing it as clear", () => {
    const unknown = match("u", { table: { home: null, away: standing() }, news: { home: [], away: [], linked: { home: false, away: true } } });
    const missing = preMatchCheck(homeWin(unknown)).filter((line) => line.tone === "missing").map((line) => line.text);
    expect(missing).toEqual(["Home u: no league table yet this season", "Home u: not matched to the news feed, so its team news was not checked"]);
  });

  it("finds runs of three or more, newest last", () => {
    expect(streakOf(["L", "W", "W", "W"])).toEqual({ kind: "won", length: 3 });
    expect(streakOf(["L", "W", "D", "W", "D"])).toEqual({ kind: "unbeaten", length: 4 });
    expect(streakOf(["W", "L", "D", "L"])).toEqual({ kind: "winless", length: 3 });
    expect(streakOf(["W", "L"])).toBeNull();
    const opponents = ["Chelsea FC", "Everton FC", "Fulham FC", "Brentford FC", "Burnley FC"];
    const tables = computeStandings(opponents.map((away, index) => ({ code: "en.1", home: "Arsenal FC", away, ft_home: 2, ft_away: index === 0 ? 2 : 0, date: `2026-10-0${index + 1}` })));
    expect(standingOf(tables, "en.1", "Arsenal FC")).toMatchObject({ streak: { kind: "won", length: 4 }, heat: "hot", form: ["D", "W", "W", "W", "W"] });
  });

  it("reads one story once, from the week before kickoff and never after it", () => {
    const items = [
      item({ seenAt: new Date("2026-11-27T08:00:00Z"), publisher: "a.com" }),
      item({ seenAt: new Date("2026-11-26T08:00:00Z"), publisher: "b.com", headline: "Star striker ruled out!" }),
      item({ seenAt: new Date("2026-11-10T08:00:00Z"), headline: "Old news" }),
      item({ seenAt: new Date("2026-11-28T16:00:00Z"), headline: "After kickoff" }),
      item({ team: "someone-else", headline: "Other club" }),
    ];
    expect(newsBefore(items, "t-home", kickoff).map((entry) => entry.publisher)).toEqual(["a.com"]);
  });

  it("escapes headlines and links only to web pages", () => {
    const html = checkList([{ tone: "info", blocks: false, text: "<b>bold</b>", link: { url: "javascript:alert(1)", publisher: "x", seenAt: now } }, { tone: "info", blocks: false, text: "ok", link: { url: "https://example.com/n", publisher: "y", seenAt: now } }]);
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="https://example.com/n"');
  });
});

describe("the Predictions tab with every other competition", () => {
  it("sits in the same table, day by day, with the Analyst as its Model, its score, and its record below", () => {
    const html = renderDashboard(dashboard({ loadedAt: new Date("2026-12-09T12:00:00Z") }), { footballPredictions: football });
    const tab = html.slice(html.indexOf('id="predictions" role="tabpanel"'));
    expect(tab).toContain('data-league="uefa.champions"');
    expect(tab).toContain(">Champions League</button>");
    // No logo for a competition outside the ten leagues, so its flag stands in, on the filter and the row.
    expect(tab).toContain('<span class="crest flag-crest" aria-hidden="true">🇪🇺</span>Champions League</button>');
    expect(tab).toContain('<div class="muted small">🇪🇺 Champions League</div>');
    expect(tab).toContain("<tr><td>🇪🇺 Champions League</td>");
    expect(tab).toContain("<th>Model</th>");
    expect(tab).toMatch(/<b>60<\/b> · 20 · 20[\s\S]*?>Analyst<\/div>/);
    expect(tab).toContain("<b>2-1</b>");
    expect(tab).toContain("Liverpool won");
    expect(tab).toContain('data-day="2026-12-08"');
    expect(tab).toContain("Every other competition: how the forecasts have done");
    expect(tab).toContain("<b>0.511</b>");
  });

  it("shows the team rating and goals model on another league's game, marked untested, and none on a cup tie", () => {
    const withModels = { ...football, leagues: ["eng.2", "uefa.champions"], games: [...football.games,
      { id: "3", league: "eng.2", kickoff: "2026-12-10T15:00Z", home: "Bolton", away: "Burnley", analyst: [0.5, 0.3, 0.2] as [number, number, number], market: null, engine: null, rating: [0.41, 0.27, 0.32] as [number, number, number], goals: [0.44, 0.26, 0.3] as [number, number, number] }] };
    const html = renderDashboard(dashboard({ loadedAt: new Date("2026-12-09T12:00:00Z") }), { footballPredictions: withModels });
    const tab = html.slice(html.indexOf('id="predictions" role="tabpanel"'));
    const bolton = tab.slice(tab.indexOf('<tr data-league="eng.2"'), tab.indexOf("</tr>", tab.indexOf('<tr data-league="eng.2"')));
    expect(bolton).toMatch(/<b>41<\/b> · 27 · 32[\s\S]*?untested here/);
    expect(bolton).toMatch(/<b>44<\/b> · 26 · 30/);
    const inter = tab.slice(tab.indexOf('<tr data-league="uefa.champions" data-kick="2026-12-09'), tab.indexOf("</tr>", tab.indexOf('<tr data-league="uefa.champions" data-kick="2026-12-09')));
    expect(inter).toContain("League games only");
  });

  it("counts a ten-league game that has a date but no kickoff time yet as coming up", () => {
    const game = (key: string, code: string, day: string, kickoff: Date | null, outcome: string | null = null) => ({
      key, code, home: `H${key}`, away: `A${key}`, kickoff, day, lightgbm: { home: 0.5, draw: 0.3, away: 0.2 }, elo: null, dixonColes: null,
      market: null, over25: null, btts: null, decision: null, outcome, score: outcome ? "1-0" : null }) as unknown as Dashboard["predictions"][number];
    const html = renderDashboard(dashboard({ loadedAt: new Date("2026-12-25T22:00:00Z"), predictions: [
      game("a", "sco.1", "2026-12-26", null), game("b", "de.1", "2026-12-20", null, "home"), game("c", "en.1", "2026-12-26", new Date("2026-12-26T15:00:00Z"))] }));
    const filters = html.slice(html.indexOf('data-pick="predictions"'), html.indexOf("</div>", html.indexOf('data-pick="predictions"')));
    expect(filters).toContain('class="filter" data-league="sco.1"');
    expect(filters).toContain('class="filter idle" data-league="de.1"');
    expect(filters.indexOf('data-league="sco.1"')).toBeLessThan(filters.indexOf('data-league="de.1"'));
  });

  it("puts competitions with a game in the next week first and greys those with results only", () => {
    const later = { ...football, leagues: ["eng.2", "uefa.champions"], games: [...football.games,
      { id: "4", league: "eng.2", kickoff: "2026-12-01T15:00Z", home: "Bolton", away: "Burnley", analyst: [0.5, 0.3, 0.2] as [number, number, number], market: null, engine: null }] };
    const html = renderDashboard(dashboard({ loadedAt: new Date("2026-12-09T12:00:00Z") }), { footballPredictions: later });
    const filters = html.slice(html.indexOf('data-pick="predictions"'), html.indexOf("</div>", html.indexOf('data-pick="predictions"')));
    expect(filters.indexOf(">Champions League<")).toBeLessThan(filters.indexOf('data-league="eng.2"'));
    expect(filters).toMatch(/class="filter idle" data-league="eng.2"[^>]*data-tip="No game in the next 7 days[\s\S]*?<span class="vh">, no game in the next 7 days<\/span><\/button>/);
    expect(filters).not.toContain('class="filter idle" data-league="uefa.champions"');
  });

});

describe("the theme switch", () => {
  it("applies a saved theme before the styles, offers Auto, Light and Dark, and lets Dark override the device", () => {
    const page = renderDashboard(dashboard({}));
    expect(page.indexOf('localStorage.getItem("sports-intel:theme")')).toBeLessThan(page.indexOf("<style>"));
    for (const k of ["auto", "light", "dark"]) expect(page).toContain(`data-theme-set="${k}"`);
    expect(page).toContain(":root:not([data-theme=light])");
    expect(page).toContain(":root[data-theme=dark]{");
  });
});

describe("withoutImages", () => {
  it("keeps a crest's flag when the image goes", async () => {
    const { withoutImages } = await import("../../src/dashboard/page.js");
    expect(withoutImages(`<img class="crest" data-flag="🇩🇪" src="x.png" alt="">Bundesliga<img src="y.png">`)).toBe(`<span class="crest flag-crest" aria-hidden="true">🇩🇪</span>Bundesliga`);
  });
});
