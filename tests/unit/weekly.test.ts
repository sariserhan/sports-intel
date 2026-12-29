import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { type Dashboard } from "../../src/dashboard/data.js";
import { renderDashboard, renderPicksPage } from "../../src/dashboard/page.js";
import { competition, loadWeekly, meetingsText, oneIn, similarText, testedNote, renderReview, renderWeekly, type Review, type Weekly, type WeeklyLeg, type WeeklySlip } from "../../src/dashboard/weekly.js";

const leg = (overrides: Partial<WeeklyLeg> = {}): WeeklyLeg => ({
  id: "1", sport: "soccer", competition: "esp.1", kickoff: "2026-12-05T20:00Z", home: "Barcelona", away: "Celta Vigo",
  market: "winner", side: "home", line: null, pick: "Barcelona to win", price: 1.1, priced_chance: 0.9, chance: 0.89,
  held_because: [], market_usable: true, market_note: null, ...overrides,
});
const slip = (legs: WeeklyLeg[]): WeeklySlip => ({
  legs: legs.length, combined_price: legs.reduce((p, l) => p * l.price, 1), chance_all_win: legs.reduce((p, l) => p * l.chance, 1),
  expected_return: 1.04, by_competition: {}, by_market: {}, picks: legs,
});

function weekly(overrides: Partial<Weekly> = {}): Weekly {
  const legs = [leg(), leg({ id: "2", sport: "basketball", competition: "nba", home: "Celtics", away: "Wizards", pick: "Celtics -7.5", market: "handicap", price: 1.9, chance: 0.62 })];
  return {
    built: "2026-12-04T05:30+00:00", window: ["2026-12-04", "2026-12-10"],
    rules: { min_leg: 0.6, cap_mix: 4, cap_sport: 8, max_legs: 3, min_return: 1 },
    markets: { "soccer/winner": { name: "Winner", usable: true, n: 9000, priced: 0.7, won: 0.71, gap: 0.01 },
      "soccer/total": { name: "Total", usable: false, n: 9000, priced: 0.62, won: 0.58, gap: -0.04, why: "won 58.0% against 62.0% priced over 9000 legs" } },
    tabs: {
      mix: { title: "All sports", games: 2, unpriced: 1, candidates: 2, slips: { best: [slip(legs)], by_size: { "1": { chance: 0.89, expected_return: 0.979 }, "2": { chance: 0.55, expected_return: 1.04 } }, min_return: 1 },
        rows: [{ id: "1", sport: "soccer", competition: "esp.1", kickoff: "2026-12-05T20:00Z", home: "Barcelona", away: "Celta Vigo", form: { home: "WWLWW", away: "LDLLD" }, legs: [leg(), leg({ pick: "Over 2.5 goals", market: "total", chance: 0.6, market_usable: false })] }] },
      soccer: { title: "Football", games: 1, unpriced: 0, candidates: 1, slips: { best: [], by_size: { "1": { chance: 0.89, expected_return: 0.979 } }, min_return: 1 }, rows: [] },
    },
    ...overrides,
  };
}

const dashboard = () => ({
  loadedAt: new Date("2026-11-07T15:00:00Z"), runs: [], bets: [], predictions: [], leagues: [], transfer: [], counts: { usable: 0, fixtures: 0 },
  ledger: { verified: true, forecasts: 0, decisions: 0, bets: 0, oddsRows: 0, artifacts: 0 }, forward: { totals: { fixtures: 0, predictions: 0 }, freshness: [] },
  forecasts: { settled: 0, scores: [], byType: [], underdogs: [], calibration: [] },
  paper: { pause: undefined, paper: null, roiInterval: null, coverage: [], budget: { storageMb: 1, transferMb: 1, computeCuHours: 0, oddsCredits: 1 } },
}) as unknown as Dashboard;

describe("weekly picks page", () => {
  it("shows each game's last meetings as score boards, the host first, winner green and loser red, with the stadium", () => {
    const row = weekly().tabs.mix!.rows[0]!;
    const h2h: Array<[string, number, number, number, string?]> = [["2025-03-09", 0, 1, 1, "Abanca-Balaídos"], ["2024-10-20", 1, 3, 0, "Estadi Olímpic"], ["2024-02-17", 1, 3, 2], ["2023-11-01", 0, 2, 1], ["2023-05-01", 1, 0, 0]];
    const html = renderWeekly(weekly({ tabs: { mix: { ...weekly().tabs.mix!, rows: [{ ...row, h2h }] } } }));
    expect(html).toContain('<li><span class="h ">Celta Vigo</span><span class="board"><span class="">1</span><span class="">1</span></span><span class="w ">Barcelona</span><span class="when">Mar 2025 · Abanca-Balaídos</span></li>');
    expect(html).toContain('<li><span class="h won">Barcelona</span><span class="board"><span class="win">3</span><span class="lose">0</span></span><span class="w lost">Celta Vigo</span><span class="when">Oct 2024 · Estadi Olímpic</span></li>');
    expect(html).toContain('<span class="w won">Barcelona</span><span class="when">Nov 2023</span>');
    expect(html).not.toContain("May 2023");      // four at most
    const out = renderWeekly(weekly({ tabs: { mix: { ...weekly().tabs.mix!, rows: [{ ...row, key_out: { home: [], away: ["Iago Aspas", "Borja Iglesias"] } }] } } }));
    expect(out).toContain(`Out: <b class="who">Celta Vigo</b>: Iago Aspas, Borja Iglesias`);   // whose players they are
    expect(html).toMatch(/<div class="day" data-day="\d{4}-\d{2}-\d{2}"><h3>/);   // the page's script folds it by date
    expect(meetingsText(undefined, "A", "B")).toBe("");
  });

  it("shows each side's record against sides like the opponent, without draws when there are none", () => {
    const html = similarText({ home: { w: 41, d: 4, l: 2, n: 47, share: 0.36 }, away: { w: 20, d: 0, l: 9, n: 29, share: 0.6 } }, "Galatasaray", "Rizespor");
    expect(html).toContain("Galatasaray at home since 2019, against sides as strong as Rizespor: <b>won 41</b>, drew 4, lost 2");
    expect(html).toContain("Rizespor away since 2019, against sides as strong as Galatasaray: <b>won 20</b>, lost 9");
    expect(html).toContain("Sides taking 26-46% of the points, as Rizespor does now");
    expect(similarText(undefined, "A", "B")).toBe("");
  });

  it("says what the history lines were found to be worth, and which leagues the surest list leaves out", () => {
    expect(testedNote(null)).toBe("");
    expect(testedNote({ built: "2026-12-07", meetings: 9529, similar: 13329, flagged: [], leagues_less: [], leagues_more: [] })).toContain("tested on 9,529 past games");
    const sure = { min_chance: 0.7, legs: [leg({ league: { n: 78, priced: 0.79, won: 0.885, verdict: "as priced" } })], slips: {}, left_out: ["womens-college-basketball"] };
    const html = renderWeekly(weekly({ tabs: { mix: { ...weekly().tabs.mix!, sure } } }));
    expect(html).toContain("70%+ favourites: won 89% of 78, priced 79%");
    expect(html).toContain("Left out:");
  });

  it("shows the meetings on the surest winners too", () => {
    const sure = { min_chance: 0.7, legs: [leg({ h2h: [["2025-03-09", 1, 0, 2]] })], slips: {} };
    const html = renderWeekly(weekly({ tabs: { mix: { ...weekly().tabs.mix!, sure } } }));
    expect(html).toContain('<li><span class="h lost">Barcelona</span><span class="board"><span class="lose">0</span><span class="win">2</span></span><span class="w won">Celta Vigo</span><span class="when">Mar 2025</span></li>');
  });

  it("says when nothing has been built", () => {
    expect(renderWeekly(null)).toContain("No weekly picks yet");
  });

  it("shows one button per sport with games, All sports first, without taking over the main tabs", () => {
    const html = renderWeekly(weekly());
    expect(html.indexOf('data-sport="mix"')).toBeLessThan(html.indexOf('data-sport="soccer"'));
    expect(html).not.toContain('data-sport="hockey"');
    expect(html).not.toMatch(/class="sport-tab"[^>]*role="tab"/);
  });

  it("states a slip's chance, how often it comes in, its price and its average return", () => {
    const html = renderWeekly(weekly());
    expect(html).toContain("chance all 2 win");
    expect(html).toContain("55% of weeks");
    expect(html).toContain("Pays <b>2.09×</b>");
    expect(html).toContain("returns 1.04 per 1 staked");
    // The page's "Prices from" row redraws these from the chosen books (builder.client.js drawPicks).
    expect(html).toMatch(/class="px-slip" data-ks="[^"]+" data-cs="[^"]+"/);
    expect(html).toMatch(/class="muted small px" data-k="[^"|]+\|[a-z_]+\|/);
    expect(html).toContain("Best double");
    expect(html).toContain("Basketball 1");
  });

  it("gives each engine slip a button that loads its legs into the slip panel by their board keys", () => {
    const html = renderWeekly(weekly());
    const keys = [...html.matchAll(/class="slip-load" data-keys="([^"]*)"/g)].map((m) => JSON.parse(m[1]!.replace(/&#34;/g, '"')) as string[]);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys[0]!) expect(k).toMatch(/^[^|]+\|[a-z_]+\|[a-z]+\|(null|-?[\d.]+)$/);
  });

  it("offers Add to slip only for the eligible best pick, using its exact market, side and line", () => {
    const w = weekly();
    w.rules.min_price = 1.05;
    const row = w.tabs.mix!.rows[0]!;
    w.tabs.soccer!.rows = [
      leg({ id: "2", market: "handicap", side: "away", line: 1.5, pick: "Celta Vigo +1.5" }),
      leg({ id: "3", held_because: ["Losing run"] }),
      leg({ id: "4", market_usable: false }),
      leg({ id: "5", chance: 0.59 }),
      leg({ id: "6", price: 1.04 }),
    ].map((best) => ({ ...row, id: best.id, legs: [best, leg({ id: best.id, market: "double_chance" })] }));

    const html = renderWeekly(w);
    const keys = [...html.matchAll(/class="fav-add" data-key="([^"]+)"/g)].map((m) => m[1]);
    expect(keys).toEqual(["1|winner|home|null", "2|handicap|away|1.5"]);
    expect(html.match(/Can go on a slip/g)).toHaveLength(keys.length);
  });

  it("skips best slips that return under 1", () => {
    const html = renderWeekly(weekly());
    expect(html).toContain("No slip worth placing at these prices");
    expect(html).not.toContain("Weekly Best single");
    expect(html).toContain("a single <b>0.979</b>");
  });

  it("leads with the surest winners and a slip of them", () => {
    const w = weekly();
    w.tabs.mix!.sure = { min_chance: 0.7, legs: [leg()], slips: { "1": slip([leg()]) } };
    const html = renderWeekly(w);
    expect(html).toContain("Surest winners");
    expect(html).toContain("Surest 1");
    expect(html).toContain("All 1 surest winners");
    expect(html.indexOf("Surest 1")).toBeLessThan(html.indexOf("Best double"));
    w.tabs.mix!.sure = { min_chance: 0.7, legs: [], slips: {} };
    expect(renderWeekly(w)).toContain("No winner at 70% or more has a price yet");
  });

  it("keeps the 10x slip as an option, with its return under 1", () => {
    const w = weekly();
    w.tabs.mix!.slips.ten = { ...slip([leg(), leg({ id: "3" })]), expected_return: 0.78 };
    w.tabs.mix!.slips.ten_sizes = { "1": 0.5, "2": 0.4 };
    const html = renderWeekly(w);
    expect(html).toContain("10× slips: the long shot");
    expect(html).toContain("Returns 0.78 per 1 staked.");
    expect(html).toContain('aria-label="Chance of a 10× slip by number of legs"');
    expect(html.indexOf("Best double")).toBeLessThan(html.indexOf("10× slips: the long shot"));
  });

  it("still reads a page built before 6 Dec, with its 10x slip and no best list", () => {
    const old = weekly();
    old.tabs.mix!.slips = { ten: slip([leg()]), long: null, by_size: { "1": 0.5 } };
    expect(renderWeekly(old)).toContain("No slip worth placing");
  });

  it("marks legs from a market that failed the history test", () => {
    const html = renderWeekly(weekly());
    expect(html).toContain("Not used");
    expect(html).toContain("chip dim");
  });

  it("reads the away side's form newest first, so both latest games sit by the v", () => {
    const html = renderWeekly(weekly());
    expect(html).toContain('<i class="rW">W</i><i class="rW">W</i><i class="rL">L</i><i class="rW">W</i><i class="rW now">W</i></span> v <span class="wl f5" title="Last five league games this season, newest first: the underlined letter on the left is the latest."><i class="rD now">D</i><i class="rL">L</i><i class="rL">L</i><i class="rD">D</i><i class="rL">L</i>');
  });

  it("escapes team names", () => {
    const html = renderWeekly(weekly({ tabs: { mix: { ...weekly().tabs.mix!, rows: [{ ...weekly().tabs.mix!.rows[0]!, home: "<img src=x onerror=alert(1)>" }] } } }));
    expect(html).not.toContain("<img src=x");
  });

  it("puts Picks first on the dashboard and keeps the model's slips", () => {
    const page = renderDashboard(dashboard(), { weekly: weekly() });
    expect(page.indexOf('data-panel="picks"')).toBeLessThan(page.indexOf('data-panel="slips"'));
    expect(page).toContain("Model slips");
    expect(renderDashboard(dashboard())).toContain("No weekly picks yet");
  });

  it("renders the picks alone for a preview", () => {
    expect(renderPicksPage(weekly())).toContain("<title>Sports Intel picks</title>");
  });

  it("reads a saved file and refuses an unreadable one", () => {
    const dir = mkdtempSync(join(tmpdir(), "weekly-"));
    writeFileSync(join(dir, "good.json"), JSON.stringify(weekly()));
    writeFileSync(join(dir, "bad.json"), "{not json");
    expect(loadWeekly(join(dir, "good.json"))?.window[0]).toBe("2026-12-04");
    expect(loadWeekly(join(dir, "bad.json"))).toBeNull();
    expect(loadWeekly(join(dir, "missing.json"))).toBeNull();
  });

  it("reads small chances as weeks", () => {
    expect(oneIn(0.0877)).toBe("1 week in 11");
    expect(oneIn(0.6)).toBe("60% of weeks");
    expect(competition("tur.1")).toBe("Süper Lig");
    expect(competition("unknown.1")).toBe("unknown.1");
  });
});

describe("why a pick, and the track record", () => {
  const withWhy = () => {
    const w = weekly();
    const why = ["The bookmakers price Barcelona to win at 1.10.", "Barcelona are 1st and Celta Vigo 15th of 20."];
    w.tabs.mix!.slips.best![0]!.picks[0] = { ...w.tabs.mix!.slips.best![0]!.picks[0]!, why };
    w.tabs.mix!.rows[0]!.legs[0] = { ...w.tabs.mix!.rows[0]!.legs[0]!, why };
    return w;
  };

  it("opens a slip leg's reasons on click and closes them again", () => {
    const html = renderWeekly(withWhy());
    expect(html).toContain('<details class="why-leg"><summary>');
    expect(html).toContain("<p>The bookmakers price Barcelona to win at 1.10.</p><p>Barcelona are 1st");
  });

  it("gives each table pick a button that controls a hidden row with the reasons", () => {
    const html = renderWeekly(withWhy());
    const id = /aria-controls="(why-mix-[^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`<tr class="why-row" id="${id}" hidden>`);
  });

  it("escapes the reasons", () => {
    const w = withWhy();
    w.tabs.mix!.rows[0]!.legs[0]!.why = ["<script>alert(1)</script>"];
    expect(renderWeekly(w)).not.toContain("<script>alert");
  });

  const tally = (settled: number, won: number, expected: number, profit: number) => ({ settled, won, expected, profit });
  const review = (): Review => ({
    built: "2026-12-01T04:45+00:00", days: ["2026-11-29", "2026-11-30"],
    legs: { all: tally(20, 15, 14.2, 1.3), by_sport: { soccer: tally(12, 9, 8.5, 0.4) }, by_market: { winner: tally(20, 15, 14.2, 1.3) },
      by_band: { "60%-70%": tally(10, 6, 6.5, -0.8) }, pending: 7 },
    slips: [{ tab: "mix", kind: "ten", settled: 2, won: 0, expected: 0.17, profit: -2 }],
    recent_slips: [{ day: "2026-11-29", tab: "mix", kind: "ten", legs: 5, price: 10.1, chance: 0.083, result: "lost",
      picks: [{ pick: "Almería to win", sport: "soccer", kickoff: "2026-11-29T20:00Z", price: 1.59, chance: 0.61, result: "lost" }] }],
    recent_legs: [{ pick: "Barcelona to win", sport: "soccer", kickoff: "2026-11-29T15:15Z", price: 1.21, chance: 0.81, result: "won", home: "Deportivo", away: "Barcelona" }],
  });

  it("reports matched forecasts, closing coverage and persistent category shortfalls", () => {
    const data = review();
    data.forecast_scores = { n: 120, model:.19, market:.21 };
    const group = { ...tally(120,72,90,-3), below_forecast:true };
    data.performance = { Lifetime: { all:group, category:{}, sport:{}, competition:{}, confidence:{}, by_size:{"3":group}, multi_losses:48, one_miss:20 } };
    data.losses = { built:data.built, enough:100, all:{settled:0}, verdicts:{}, lost:[], proposals:[],
      closing:{matched:1,moved:1,finished:2,better:1,mean:.03,recent:[{pick:"A",home:"A",away:"B",kickoff:"2026-12-01T20:00Z",published:2,closing:1.9,clv:.03}]} };
    const html = renderReview(data);
    for (const text of ["0.1900", "0.2100", "1 of 2 finished", "3.00%", "Below forecast", "3 legs", "20 of 48"]) expect(html).toContain(text);
  });

  it("shows sample sizes, losses, expected versus observed rates and empty windows", () => {
    const data = review();
    const stats = tally(4, 2, 3.1, -0.8);
    data.performance = {
      "7 days": { all:tally(0,0,0,0), category:{}, confidence:{}, sport:{}, competition:{} },
      "30 days": { all:stats, category:{"Daily ten":stats}, confidence:{"75–<80%":stats}, sport:{Mixed:stats}, competition:{"esp.1":stats} },
      Lifetime: { all:stats, category:{}, confidence:{}, sport:{soccer:stats}, competition:{} },
    };
    const html = renderReview(data);
    expect(html).toContain("No fully settled slips yet");
    expect(html).toContain("30 days · 4 settled · 2 won · 2 lost");
    expect(html).toContain("Lifetime · 4 settled");
    expect(html).toContain("75–&#60;80%");
    expect(html).toContain("<td>50%</td><td>78%</td>");
    expect(html).toContain("Daily 10× slip");
    expect(renderReview(review())).not.toContain("Model performance");
  });

  it("adds a Track record button after the sports", () => {
    const html = renderWeekly(weekly(), review());
    expect(html.indexOf('data-sport="record"')).toBeGreaterThan(html.indexOf('data-sport="soccer"'));
  });

  it("compares what won with what the engine expected", () => {
    const html = renderReview(review());
    expect(html).toContain("15 / 20");
    expect(html).toContain("14.2");
    expect(html).toContain("+1.30");
    expect(html).toContain("Football, 10× slip".replace("Football", "All sports"));
    expect(html).toContain("Almería to win");
  });

  it("counts a slip shown on two pages once, and names both pages", () => {
    const r = review();
    r.slips = [{ tab: "mix", kind: "ten", settled: 1, won: 0, expected: 0.083, profit: -1 }, { tab: "soccer", kind: "ten", settled: 1, won: 0, expected: 0.083, profit: -1 }];
    const before = renderReview(r);
    expect(before).toContain("0 / 2</div><div class=\"stat-label\"");
    r.distinct_slips = tally(1, 0, 0.083, -1);
    r.recent_slips[0]!.tabs = ["mix", "soccer"];
    const html = renderReview(r);
    expect(html).toContain("0 / 1</div><div class=\"stat-label\"");
    expect(html).toContain('All sports and <span data-sn="soccer">Football</span>, 10× slip');
    expect(html).toContain("the same slip on 2 pages, counted once");
  });

  it("checks the picks against what their prices needed to break even", () => {
    const r = review();
    const t = (settled: number, won: number, price: number, gap: number, verdict: "too early" | "beating the price") => ({ settled, won, engine: price, price, luck: 7.1, gap, profit: gap, market: null, verdict });
    r.against = { all: t(65, 47, 46.6, 0.4, "too early"), by_sport: { soccer: t(34, 23, 23.1, -0.1, "too early") }, by_market: { winner: t(43, 33, 32.3, 0.7, "too early") },
      by_band: { "80%-90%": t(120, 118, 100, 18, "beating the price") }, enough: 100 };
    const html = renderReview(r);
    expect(html).toContain("Against the price");
    expect(html).toContain("65 picks have settled; about 100 are needed");
    expect(html).toContain("+0.4 <span class=\"muted small\">± 7.1</span>");
    expect(html).toContain("−0.1");
    expect(html).toContain("✓ Beating the price");
    expect(renderReview(review())).not.toContain("Against the price");
  });

  it("says why picks lost, and asks for approval before a rule acts", () => {
    const r = review();
    r.losses = {
      built: "2026-12-03T05:30+00:00", enough: 100,
      all: { settled: 174, lost: 54, expected: 53.1, luck: 11.9, over: 0.9, verdict: "as its chances said" },
      verdicts: { "close call": 25, "beaten clearly": 26, "market knew more": 3 },
      lost: [{ pick: "Galatasaray to win", home: "Galatasaray", away: "Eyüpspor", sport: "soccer", competition: "tur.1", kickoff: "2026-12-01T17:00Z", market: "winner", price: 1.2, chance: 0.8, verdict: "market knew more", why: "Picked at 80%; by kickoff the market gave it 70%." }],
      proposals: [
        { id: "hold-market-basketball winner", kind: "market", value: "basketball winner", state: "awaiting your approval", evidence: "60 lost of 120 where 36.0 were expected", on: null },
        { id: "hold-competition-tur.1", kind: "competition", value: "tur.1", state: "approved", evidence: "x", on: "2026-12-20" },
      ],
    };
    const html = renderReview(r);
    expect(html).toContain("within what luck covers");
    expect(html).toContain("market knew more (our miss)");
    expect(html).toContain("Hold Basketball winner picks");
    expect(html).toContain("approve hold-market-basketball winner");
    expect(html).toContain("✓ Approved 2026-12-20");
    expect(html).toContain("Picked at 80%");
  });

  it("says when nothing is archived or settled yet", () => {
    expect(renderReview(null)).toContain("No picks archived yet");
    const empty = { ...review(), legs: { ...review().legs, all: tally(0, 0, 0, 0) } };
    expect(renderReview(empty)).toContain("Nothing has finished yet");
  });
});

it("renders payout targets in order, with live pricing and follow actions only for available slips", () => {
  const data = weekly();
  expect(renderWeekly(data)).not.toContain("Payout targets");
  data.tabs.mix!.slips.targets = { 2: slip([leg({ price: 1.5 }), leg({ id: "2", price: 1.5 })]), 3: null };
  const html = renderWeekly(data);
  expect(html).not.toContain("Weekly 3× payout");
  expect(html).toContain('data-title="Weekly 2× payout"');
  expect(html).toContain('data-target="2"');

  expect(html).not.toContain('data-title="Weekly 3× payout"');
});

it("keeps daily and weekly payouts separately dated and followable", () => {
  const data = weekly();
  const slips = data.tabs.mix!.slips;
  data.tabs.mix!.daily = { slips: { by_size: {}, targets: { 2: slip([leg({ price: 2 })]), 3: null } } };
  slips.targets = { 2: null, 3: slip([leg({ price: 3 })]) };
  const html = renderWeekly(data);
  expect(html).toContain("Daily · 4 Dec ET");
  expect(html).toContain("Weekly · 4 Dec to 10 Dec");
  expect(html).toContain('data-title="Daily 2× payout"');
  expect(html).toContain('data-title="Weekly 3× payout"');
  expect(html).not.toContain("Daily 3× payout");
  expect(html).not.toContain("Weekly 2× payout");
});

it("shows only the qualifying 1.5× tier and omits unfilled daily sizes", () => {
  const data = weekly();
  const legs = Array.from({ length: 8 }, (_, i) => leg({ id: String(i) }));
  const tab = data.tabs.mix!;
  tab.daily = {
    slips: { by_size: {}, targets: { "1.5": slip([leg({ price: 1.5 })]), 2: null, 3: null } },
    sure: { min_chance: .7, legs: legs.slice(0, 5), slips: { 3: slip(legs.slice(0, 3)), 5: slip(legs.slice(0, 5)) } },
  };
  tab.sure = { min_chance: .7, legs, slips: { 8: slip(legs) } };
  const html = renderWeekly(data);
  expect(html).toContain('data-title="Daily 1.5× payout"');
  expect(html).toContain('data-target="1.5"');
  expect(html).not.toMatch(/Daily [23]× payout/);
  expect(html).toContain("Daily Surest 5");
  expect(html).not.toContain("Daily Surest 8");
  expect(html).toContain("Weekly Surest 8");
});

it("explains the lower minimum only on daily and weekly long shots", () => {
  const data = weekly();
  data.rules.sure_min = .7;
  data.rules.long_min = .65;
  const tab = data.tabs.mix!;
  tab.slips.ten = slip(Array.from({ length: 5 }, (_, i) => leg({ id: String(i), chance: .65, price: 1.6 })));
  tab.daily = { slips: tab.slips };
  const html = renderWeekly(data);
  expect(html.match(/Minimum model confidence per leg: 65%/g)).toHaveLength(2);
  expect(html.match(/aria-label="[^"]*its chance is at least 65%/g)).toHaveLength(2);
  expect(html.match(/aria-label="[^"]*its chance is at least 70%/g)).toHaveLength(2);
});

it("shows combined confidence with its own period record and skips missing windows", () => {
  const data = weekly();
  const tab = data.tabs.mix!;
  tab.daily = { slips: { by_size: {}, targets: {}, combined: slip([leg(), leg({ id: "2" })]) } };
  const html = renderWeekly(data, {
    built: data.built, days: [], recent_slips: [], recent_legs: [],
    legs: { all: { settled: 0, won: 0, expected: 0, profit: 0 }, by_sport: {}, by_market: {}, by_band: {}, pending: 0 },
    slips: [{ tab: "mix", kind: "Daily 70%+ Combined Confidence", settled: 4, won: 3, expected: 2.9, profit: 0 }],
  });
  expect(html).toContain('data-title="Daily 70%+ Combined Confidence"');
  expect(html).toContain("Track record: 3 of 4 won (75%).");
  expect(html).not.toContain("Weekly 70%+ Combined Confidence");
  expect(html).not.toContain("No qualifying slips for this day");
});

it("shows shared fixtures, pregame movement, reasons and independent what-if rows", () => {
  const data = weekly();
  const tab = data.tabs.mix!;
  const a = leg({ chance: .9, price: 1.1, opening: { day:"2026-12-04", chance:.84 } });
  const b = leg({ id:"2", chance:.8, price:1.25, pick:"B to win" });
  tab.daily = { eligible_games:2, slips: { combined:slip([a,b]), by_size:{}, targets:{2:null} } };
  tab.slips.best = [slip([leg({market:"total",pick:"Over 2.5"})])];
  tab.rows[0]!.legs=[a];
  const html=renderWeekly(data);
  for (const text of ["Slip overlap · 1 shared game","Daily Combined · Weekly Best 1-leg","Confidence changes · 1 moved by 5+ points",
    "84.0% → 90.0% at refresh (+6 pts)","Why this slip?","Why were slips skipped?","What if I remove a leg?",
    '80.0%</td><td class="n">1.25×','90.0%</td><td class="n">1.10×']) expect(html).toContain(text);
  expect(tab.daily.slips.combined!.picks).toEqual([a,b]);
});

it("keeps Millionaire Picks hidden until qualified and preserves small probabilities", () => {
  const w = weekly();
  expect(renderWeekly(w)).not.toContain("Millionaire Picks");
  const tab = w.tabs.mix!;
  tab.slips.millionaire = { "100": { ...slip([leg(),leg({id:"2"})]), combined_price: 10100, chance_all_win: .000105 } };
  const html = renderWeekly(w);
  expect(html).toContain("$100 → $1,000,000 target");
  expect(html).toContain("$1,010,000</b> hypothetical gross");
  expect(html).toContain("0.0105%");
  expect(html).toContain('data-target="10000"');
  expect(html).toContain("acceptance are not verified");
  expect(html).not.toContain("$1,000 →");
});

it("compares periods and flags repeated teams and concentration without changing the picks", () => {
  const w = weekly(), tab = w.tabs.mix!;
  const s = slip([leg(),leg({ id:"2",away:"Real Madrid" })]);
  s.by_market={winner:2};
  s.by_competition={"esp.1":2};
  tab.daily={slips:{best:[s],by_size:{}}};
  const html=renderWeekly(w);
  for (const text of ["Compare Daily and Weekly","Barcelona plays more than once","2/2 in Winner","Build coverage 3/4","data-pick-deadline","individual quote age unknown"]) expect(html).toContain(text);
});

it("publishes a score lookup and selection key on each recommended leg", () => {
  const html = renderWeekly(weekly());
  expect(html).toContain('data-slip-score="soccer|esp.1|2026-12-05T20:00Z|1|winner|home|null"');
  expect(html).toContain('data-slip-score="basketball|nba|2026-12-05T20:00Z|2|handicap|home|null"');
});
