import { v4For, type V4Data } from "./v4.js";
import { readFileSync } from "node:fs";
import { priceRefresh } from "./odds-compare.js";
import { at } from "./localtime.js";

import { attachBooks, type BoardBooks, type Books } from "./books.js";
import { attachExchanges, type Exchanges } from "./exchanges.js";
import { attachPress, type Press } from "./press.js";
import { attachAnalyst, attachUsAnalyst, type Analyst, type UsAnalyst } from "./analyst.js";
import { COMPETITIONS, SPORT_NAMES, type Review, type Similar, type Weekly } from "./weekly.js";

/**
 * The Build a slip tab: every priced game of the week with every leg, which the reader picks to
 * make a slip, and a Check my slip button that gives the engine's opinion of it in a window over the page. The page is a saved
 * snapshot, so the picking and the evaluation run in the browser (builder.client.js) from the
 * board research/weekly.py writes; this file only lays out the tab and embeds that data.
 */
export type BoardLeg = { m: string; s: string; l: number | null; t: string; p: number; f: number; c: number; u: boolean; n?: string; /** 1 when the price is ScoreVane's estimate (markets.estimated). */ e?: number;
  /** The same leg's price at other books (books.ts), such as {betmgm: 2.1}. */ x?: Record<string, number>;
  /** Pinnacle's margin-free chance for a soccer money-line leg (books.ts sharpChance). */ pf?: number;
  /** Kalshi's and Polymarket US's cost of a $1 contract on a winner leg, before fees (exchanges.ts). */ ex?: Record<string, number> };
/** One team in matchup.py's profile: per-game averages over its last games and its record at this venue. */
export type TechTeam = {
  n: number; gf: number; ga: number; w: number; d?: number; l: number; cs?: number; fts?: number;
  ns?: number; sf?: number; sa?: number; tf?: number; ta?: number; pos?: number;
  last: Array<[string, string, "h" | "a", number, number]>; v?: { n: number; w: number; d?: number; l: number; gf: number; ga: number };
};
export type BoardGame = {
  id: string; sport: string; competition: string; kickoff: string; home: string; away: string;
  hold: { home: string[]; away: string[]; total: string[] }; open?: Record<string, number>; legs: BoardLeg[];
  /** The two teams' recent games, venue records and meetings (research/matchup.py), read on Check my slip. */
  tech?: { home?: TechTeam; away?: TechTeam; h2h?: Array<[string, number, number, number, string?]>; sim?: Similar };
  [context: string]: unknown;
};
export type Board = {
  games: BoardGame[]; history: Record<string, Array<{ from: number; to: number; n: number; priced: number; won: number }>>;
  /** Football leagues with no game this week: last game and next (null when none is listed yet), research/weekly.py resting(). */
  resting?: Array<{ competition: string; last: string; next: string | null }>;
};

/** The browser code, read once. It is plain JavaScript so the page runs it exactly as written and the tests run the same text. */
export const BUILDER_SCRIPT = readFileSync(new URL("./builder.client.js", import.meta.url), "utf8");

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
/** JSON inside a script element: "<" is escaped so no team name can close the element. */
const embed = (value: unknown) => JSON.stringify(value).replace(/[<\u2028\u2029]/g, (mark) => `\\u${mark.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** The legend's line for BetMGM's price on a leg, saying when each competition was priced. Empty when none was. */
function mgmLegend(books: BoardBooks | null) {
  const times = Object.values(books?.at ?? {});
  if (!times.length) return "";
  const oldest = times.reduce((a, b) => (a < b ? a : b));
  return `<span class="legend-note"><b class="bs-odd-x up">MGM</b> BetMGM's price, checked from ${at(oldest, "dayclock")}; green when it pays more than DraftKings, underlined when it pays more than Pinnacle's fair price (the sharpest book). Check the app before betting.</span>`;
}

/** A leg's key in the board (builder.client.js E.key). */
const legKey = (leg: { id: string; market: string; side: string; line: number | null }) => `${leg.id}|${leg.market}|${leg.side}|${leg.line}`;

/**
 * liveAction is where Check my slip asks for the slip's games as they are now (LeagueCred's admin
 * route for the saved copy). Without one, as on the local preview, it uses the morning's numbers.
 * betAction is where a placed bet is saved (BetMGM's for research/clv.py on the owner's dashboard); without one, saving is off.
 * placeBooks lists the books the Placed it? card offers; the public site passes PUBLIC_PLACE_BOOKS.
 * slipAction is where the slip panel is kept per admin; without one, it stays in this browser only.
 * followAction is where followed slips are kept per admin; without one, following is off.
 */
/** The books a ScoreVane member can say they placed a slip at (ScoreVane's src/intel/member/books.ts). */
export const PUBLIC_PLACE_BOOKS = ["draftkings", "fanduel", "betmgm", "betrivers", "espnbet", "hardrockbet", "ballybet", "betparx", "other", "kalshi", "polymarket"] as const;

export function renderBuilder(weekly: (Weekly & { board?: Board }) | null, review: Review | null = null, liveAction: string | null = null, betAction: string | null = null, books: Books | null = null, exchanges: Exchanges | null = null, slipAction: string | null = null, press: Press | null = null, analyst: Analyst | null = null, followAction: string | null = null, usAnalyst: UsAnalyst | null = null, placeBooks: readonly string[] | null = null, shareAction: string | null = null, leaguesAction: string | null = null, v4: V4Data | null = null) {
  const board = weekly?.board ? structuredClone(weekly.board) : undefined;
  if (!weekly || !board?.games.length) return `<p class="empty">No priced games to pick from yet. research/weekly.py writes them; the daily run builds them before saving this page.</p>`;
  if (v4) for (const game of board.games) {
    const g = game.sport === "soccer" && v4For(v4, game.id, game.kickoff);
    if (!g) continue;
    game.v4 = { version: 1, source: "V4", status: "experimental", p: g.probabilities.V4, teams: g.teams,
      league: g.league, heldBack: g.heldBack, issuedAt: g.issuedAt,
      correlated: v4.payload.correlatedLeagues.filter(pair => pair.includes(g.league)).flat().filter(l => l !== g.league) };
  }
  const codes = new Set([...board.games.map((game) => game.competition), ...(board.resting ?? []).map((r) => r.competition)]);
  const data = {
    built: weekly.built, rules: weekly.rules, board,
    // The engine's 10x slip across all sports, kept as an option beside the value bets.
    ten: weekly.tabs.mix?.slips.ten?.picks.map(legKey) ?? [],
    // The five surest winners across every league (slip.py sure), or as many as there are.
    sure: (weekly.tabs.mix?.sure?.legs ?? []).slice(0, 5).map(legKey),
    names: Object.fromEntries([...codes].map((code) => [code, COMPETITIONS[code] ?? code])),
    sports: SPORT_NAMES,
    record: review?.legs.by_band ?? null,
    live: liveAction,
    // Where "Save as placed" sends a bet (LeagueCred's admin route); none on the local preview.
    bets: betAction,
    // The books Placed it? offers; null keeps the owner's (BetMGM, Kalshi, Polymarket).
    placeBooks,
    // Where the slip is kept per admin, so every device shows the same one; none on the local preview.
    slip: slipAction,
    // Where a shared slip opens (ScoreVane's /slip?c=<code>); without one there is no Share button.
    share: shareAction,
    // ScoreVane's league pages ("/leagues/"): a resting league links to its "when does it return" page.
    leagues: leaguesAction,
    // Where followed slips are kept per admin (the Following tab); none on the local preview.
    follows: followAction,
    // Other books' prices on the legs (leg.x), and when each competition was priced.
    books: attachBooks(board, books),
    // Kalshi's and Polymarket US's prices on winner legs (leg.ex), and when they were read.
    exchanges: attachExchanges(board, exchanges),
    // Local papers' headlines on each game (game.press), from research/press.py; read, never scored.
    press: attachPress(board, press),
    // The Analyst's price-free forecast on each football game (game.an), a second opinion beside the engine.
    analyst: attachAnalyst(board, analyst),
    // The US Analyst's home-win chance on each American game (game.ua), price-free like the football one.
    usAnalyst: attachUsAnalyst(board, usAnalyst),
    // What Calibration.adjust and verdict need to score a leg at today's price.
    markets: Object.fromEntries(Object.entries(weekly.markets).map(([key, v]) => [key, { usable: v.usable, n: v.n, gap: v.gap ?? 0, why: v.why ?? null }])),
  };
  return `<p class="intro">Pick any legs from this week's ${e(board.games.length)} priced games into the slip on the right, then press Check my slip for ScoreVane's opinion: its chance of the slip winning, which legs it would not play and why, swaps that raise the chance, and its own best slip at the same payout.</p>
    <div class="bs">
      <div class="bs-main">
        <div class="bs-sports" id="bs-sports" role="group" aria-label="Sport"></div>
        <div class="bs-filters">
          <label class="bs-field"><span>Day</span><select id="bs-day"></select></label>
          <label class="bs-field bs-search"><span>Team</span><input id="bs-q" type="search" placeholder="Search a team or competition" autocomplete="off"></label>
          <label class="toggle"><input type="checkbox" id="bs-only"> Only legs that passed every check</label>
          <span class="muted small" id="bs-shown" role="status"></span>
        </div>
        <div class="filters bs-comps" id="bs-comp" role="group" aria-label="Leagues, choose any" data-pick="builder"></div>
        <div class="bs-rest muted small" id="bs-rest" role="group" aria-label="Leagues not playing this week" tabindex="0" hidden></div>
        <div class="legend"><span><i class="bs-key ok"></i>Passed every check</span><span><i class="bs-key held"></i>Held back</span><span><i class="bs-key off"></i>Fails a rule or floor</span><span><i class="bs-key est"></i>≈ Estimated price, not on ScoreVane's slips</span>${mgmLegend(data.books)}</div>
        <h2 class="bs-hidden-h">Games</h2>
        <div id="bs-list"></div>
      </div>
      <aside class="bs-slip" id="bs-slip" aria-label="Your slip">
        <button type="button" class="slip-tab" id="bs-tab" aria-expanded="false" aria-controls="bs-body"><span class="slip-tab-t">Your slip</span><b id="bs-tab-n">0</b><span id="bs-tab-p"></span></button>
        <div class="slip-body" id="bs-body">
        <div class="slip-head"><h3>Your slip</h3><span class="muted small" id="bs-count"></span><button type="button" class="slip-close" id="bs-collapse" aria-label="Collapse the slip" title="Collapse">⟩</button></div>
        <p class="small bs-track">Adding a game here places no bet: the slip is for building and tracking your own picks. To bet, place it yourself at your bookmaker, then use Save as placed to record it on My Slips.</p>
        <ol class="bs-legs" id="bs-legs"></ol>
        <p class="muted small bs-note" id="bs-note" role="status"></p>
        <div class="bs-totals"><div><span class="muted small">Pays</span><b id="bs-price">–</b><span class="muted small" id="bs-price-at"></span></div><div><span class="muted small">Chance all win</span><b id="bs-chance">–</b></div></div>
        <p class="small bs-cost" id="bs-cost" role="status"></p>
        <div class="bs-stake"><label class="bs-field"><span>Stake $</span><input id="bs-stake" inputmode="decimal" autocomplete="off" placeholder="10" aria-label="Stake on this slip, in dollars"></label><span class="small" id="bs-win" role="status"></span></div>
        <button type="button" class="primary bs-eval" id="bs-eval" disabled>Check my slip</button>
        <p class="small muted bs-eval-what" id="bs-eval-what">ScoreVane's chance the slip wins, the legs it would drop and why, swaps that raise the chance, and its own slip at the same payout.</p>
        <label class="bs-field bs-at" id="bs-at" hidden><span>Placed at</span><select id="bs-at-book" aria-label="The sportsbook you placed it at"></select></label>
        <button type="button" class="bs-save" id="bs-save" disabled>Save as placed at BetMGM</button>
        <button type="button" class="bs-share" id="bs-share" hidden>Share this slip</button>
        <p class="small bs-save-msg" id="bs-save-msg" role="status"></p>
        <div class="bs-actions"><span class="bs-starts"><button type="button" class="bs-link" id="bs-sure">Load the 5 surest winners</button><button type="button" class="bs-link" id="bs-value">Start from the best value bets</button><button type="button" class="bs-link" id="bs-ten">Load the 10× slip</button></span><button type="button" class="bs-link" id="bs-clear" disabled>Clear</button></div>
        </div>
        <dialog class="bs-dlg" id="bs-dlg" aria-labelledby="bs-dlg-h">
          <div class="bs-dlg-head"><h2 id="bs-dlg-h">Your slip, checked</h2><button type="button" class="slip-close" id="bs-dlg-x" aria-label="Close">✕</button></div>
          <p class="notice warning" id="bs-stale" hidden>The slip has changed since this check. <button type="button" class="bs-link" id="bs-stale-btn">Check it again</button></p>
          <section class="bs-report" id="bs-report" aria-live="polite"></section>
        </dialog>
      </aside>
    </div>
    <script type="application/json" id="bs-data">${embed(data)}</script>`;
}

/**
 * The Favourites tab: the two games a competition whose favourite the engine rates likeliest to win,
 * across every sport this week, to pick from. builder.client.js draws it from Build a slip's data and
 * puts picks in the same slip, so it needs that tab on the page.
 */
export function renderFavourites(weekly: Weekly | null) {
  if (!weekly?.board?.games.length) return `<p class="empty">No priced games yet. The daily run builds them each morning.</p>`;
  return `<p class="intro">The two likeliest winners in every competition each day this week, ranked by ScoreVane's chance, with both teams' last five league results. Add the ones you like: they go into your slip on the right, the same slip on every tab, where Check my slip rates them. Strong favourites win often but pay little, so a slip of them needs many legs to pay much, and every leg is a chance to lose.</p>
    <div class="bs-sports" id="fav-sports" role="group" aria-label="Sport"></div>
    <div id="fav-list"></div>`;
}

/** What the value bets logged so far did against the close and in results (research/value.py). */
export type ValueRecord = {
  built: string; since: string | null; logged: number; settled: number;
  rows: Array<{ group: string; n: number; edge: number; clv: number | null; beat: number | null; closed: number; settled: number; won: number; expected: number; roi: number | null }>;
};

function valueRecordCard(record: ValueRecord | null) {
  const pc = (x: number | null, signed = true) => (x === null ? "–" : `${signed && x > 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);
  if (!record || !record.rows.length) {
    return `<div class="card"><h3>Track record</h3><p class="muted">Nothing settled yet. Each morning's value bets are logged as found and checked against the closing price once the game is played, so the record starts filling within days.</p></div>`;
  }
  return `<div class="card"><h3>Track record <span class="muted small">since ${e((record.since ?? "").slice(0, 10))} · ${e(record.logged)} logged · ${e(record.settled)} settled</span></h3>
    <p class="muted small">The real test is the closing price: a bet that pays more than the price was worth just before kickoff wins over time, even before results show it. "Beat the close" over about half, and an average against the close above zero, means the edge is real. Results swing far more: a few hundred bets are needed before profit means much.</p>
    <div class="scroll"><table><thead><tr><th>Group</th><th class="n">Bets</th><th class="n">Edge when found</th><th class="n">Against the close</th><th class="n">Beat the close</th><th class="n">Settled</th><th class="n">Won</th><th class="n">Expected</th><th class="n">Profit per $1</th></tr></thead><tbody>
    ${record.rows.map((r) => `<tr><td>${r.group === "all" ? "<b>All</b>" : e(r.group)}</td><td class="n">${r.n}</td><td class="n">${pc(r.edge)}</td><td class="n">${pc(r.clv)}</td><td class="n">${r.beat === null ? "–" : `${Math.round(r.beat * 100)}% of ${r.closed}`}</td><td class="n">${r.settled}</td><td class="n">${r.won}</td><td class="n">${r.expected.toFixed(1)}</td><td class="n">${pc(r.roi)}</td></tr>`).join("")}
    </tbody></table></div></div>`;
}

/**
 * The Value tab: bets a book or exchange pays more for than Pinnacle's fair chance says they are
 * worth, from builder.client.js valueBets, with the track record research/value.py keeps.
 */
export function renderValue(weekly: Weekly | null, record: ValueRecord | null = null, books: Books | null = null) {
  if (!weekly?.board?.games.length) return `<p class="empty">No upcoming games are available for price comparison.</p>${priceRefresh(books)}${valueRecordCard(record)}`;
  return `<p class="intro"><span>Bets where a book or exchange pays more than the bet is worth. "Worth" is Pinnacle's price with its margin taken out: Pinnacle takes the sharpest bettors' money and moves its prices to it, so it is the best estimate of the real chance there is. Edge is what $1 returns on average at the best price, after an exchange's fee. Taking prices like these, before they move, is how bettors beat bookmakers over time. These are singles: an edge does not survive being mixed with other legs in a slip. Prices are not live. Confirm the price before betting.</span></p>
    ${priceRefresh(books)}
    ${valueRecordCard(record)}
    <div class="bs-sports" id="val-sports" role="group" aria-label="Sport"></div>
    <p class="muted small" id="val-shown" role="status"></p>
    <div id="val-list"></div>`;
}

export const BUILDER_STYLE = `
.bs-hidden-h{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;margin:0}
.an-low{color:var(--critical,#b42318);font-weight:600}
.bs-press{margin:6px 0 2px;font-size:13px}.bs-press summary{cursor:pointer;color:var(--text2)}.bs-press summary b{color:var(--text)}.press{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:6px}.press li{line-height:1.35}.press a{color:var(--text)}.press .when{color:var(--text3,var(--text2));font-size:12px;margin-right:4px}.press .tr{font-size:12px;margin-left:6px;color:var(--text2)}.ptag{display:inline-block;font-size:11px;font-weight:600;padding:0 6px;border-radius:999px;margin-left:6px;background:var(--warning-bg,#fff3d6);color:var(--text)}.ptag.injury,.ptag.ban{background:var(--critical-bg,#fde2e1)}.bs-pressgame{padding:8px 0;border-top:1px solid var(--line)}.bs-pressgame:first-of-type{border-top:0}
.val-list{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(min(100%,520px),1fr));align-items:start}
.val-row{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px;display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:6px 14px;align-items:center}
.val-row.on{box-shadow:inset 3px 0 0 var(--accent)}.val-edge{display:flex;flex-direction:column;align-items:flex-end;font-variant-numeric:tabular-nums}.val-edge b{font-size:20px;color:var(--good)}
.val-row .fav-books,.val-row .val-stake{grid-column:1/-1}.val-stake{font-size:13px;color:var(--text2)}.val-best{font-weight:700}
.fav-sport h4{margin:14px 0 8px;font-size:14px}
.day-leagues{display:block;margin-top:2px;font-size:12.5px;font-weight:400;line-height:1.4;color:var(--text2)}.day-leagues .flag{margin-right:1px}.day:not(.shut) .day-leagues{display:none}#fav-list .day-n{white-space:nowrap}.fav-form{grid-column:1/-1}.fav-form .f5{margin:0 2px}
.fav-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,400px),1fr));gap:10px;align-items:start}
.fav-comp{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 12px}.fav-comp-head{margin-bottom:4px}.fav-goals{margin:10px 0 2px}
.fav-picks{list-style:none;margin:0;padding:0}.fav-pick{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:4px 12px;align-items:center;padding:10px 0;border-top:1px solid var(--line)}.fav-met{grid-column:1/-1}.fav-books{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:6px}.fav-books .chip{font-weight:600}.fav-books .chip.up{color:var(--good);background:var(--good-bg)}
.fav-pick.on{box-shadow:inset 3px 0 0 var(--accent);padding-left:8px}.fav-main{min-width:0}.fav-main .badge{margin-top:4px;white-space:normal;text-align:left}
.fav-n{display:flex;flex-direction:column;align-items:flex-end;font-variant-numeric:tabular-nums}.fav-n b{font-size:18px}
.fav-add{padding:6px 10px;border-radius:8px;border:1px solid var(--line2);background:var(--raised);font-weight:600;font-size:13px;white-space:nowrap}.fav-add[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
@media (max-width:640px){.fav-grid{grid-template-columns:1fr}}
.bs{display:block}
.bs-sports{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}.bs-sport{padding:6px 13px;border-radius:999px;border:1px solid var(--line2);background:var(--surface);font-size:14px;font-weight:600;color:var(--text2)}.bs-sport[aria-pressed=true]{background:var(--text);color:var(--surface);border-color:var(--text)}
.bs-share{all:unset;box-sizing:border-box;display:inline-block;margin-top:8px;cursor:pointer;color:var(--accent);font-size:13px;font-weight:600;text-decoration:underline;text-underline-offset:2px}.bs-share[hidden]{display:none}.bs-share:focus-visible{outline:2px solid var(--text2);outline-offset:2px;border-radius:3px}.bs-comps{margin:0 0 10px}.bs-rest{margin:-4px 0 10px;display:flex;flex-wrap:wrap;align-items:center;gap:6px}.bs-rest[hidden]{display:none}@media (max-width:600px){.bs-rest{flex-wrap:nowrap;overflow-x:auto;white-space:nowrap;padding-bottom:4px;scrollbar-width:thin}.bs-rest>*{flex:none}}.bs-rest-x{display:inline-flex;align-items:center;gap:4px;border:1px dashed var(--line2);border-radius:999px;padding:3px 10px;font-size:12.5px;color:var(--text2)}.bs-rest-x .flag{margin-right:1px}a.bs-rest-x{text-decoration:none}a.bs-rest-x:hover{border-style:solid;color:var(--text)}a.bs-rest-x:focus-visible{outline:2px solid var(--text2);outline-offset:2px}.bs-rest-x b{font-weight:600}.bs-comps .flag{margin-right:3px}.bs-lg{margin:8px 0 4px;font-size:13px;font-weight:700;color:var(--text2);position:sticky;top:calc(var(--nav-h,44px) + var(--bs-day-h,39px));z-index:2;background:var(--page)}.bs-lgs:first-child>.bs-lg{margin-top:2px}.bs-lg-toggle{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:8px;width:100%;padding:6px 0}.bs-lg-toggle:focus-visible{outline:2px solid var(--text2);outline-offset:2px;border-radius:4px}.bs-lg .day-arrow{border-left-width:5px;border-top-width:4px;border-bottom-width:4px}.bs-lgs.shut .day-arrow{transform:none}.bs-lgs.shut>.bs-games{display:none}.bs-lg-n{margin-left:auto;color:var(--text3);font-size:12px;font-weight:400}.bs-teams{display:flex;flex-wrap:wrap;align-items:flex-start;gap:4px 8px}.bs-side{display:inline-flex;flex-direction:column;align-items:flex-start;gap:3px}.bs-rank{font-size:11px;font-weight:600;line-height:1.5;color:var(--text2);background:var(--neutral-bg);border:1px solid var(--line);border-radius:999px;padding:0 7px;white-space:nowrap;font-variant-numeric:tabular-nums}
/* The game's head (teams, table places, sport, league and form) leads the card; the last meetings and below keep their size. */
.bs-game-head .bs-side{font-size:18px;font-weight:700;line-height:1.25;color:var(--text)}
.bs-game-head .bs-sep{font-size:14px;line-height:23px}
.bs-game-head .bs-rank{font-size:12px;padding:1px 8px}
.bs-game-head .bs-meta{font-size:14px;color:var(--text2);margin-top:5px}
.bs-game-head .bs-meta .wl i{font-size:14px;font-weight:700}
.bs-filters{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin:0 0 8px}.bs-field{display:grid;gap:3px;font-size:12px;color:var(--text3)}.bs-field select,.bs-field input{font:inherit;font-size:14px;color:var(--text);background:var(--surface);border:1px solid var(--line2);border-radius:8px;padding:6px 8px;min-width:0}.bs-search{flex:1;min-width:180px}.bs-search input{width:100%}
.bs-key{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px;vertical-align:-1px}.bs-key.ok{background:var(--good)}.bs-key.held{background:var(--warning)}.bs-key.off{background:var(--line2)}.bs-key.est{background:transparent;box-shadow:inset 0 0 0 2px var(--good)}
.bs-games{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(min(100%,500px),1fr));align-items:start}
.bs-game{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 12px}.bs-game.started{opacity:.55}
.bs-game-head{display:flex;gap:10px;align-items:baseline;margin-bottom:6px}.bs-game-head .time{font-variant-numeric:tabular-nums;color:var(--text2);font-size:13px;width:40px;flex:none}
.bs-mkt{display:grid;grid-template-columns:100px 1fr;gap:8px;align-items:start;padding:5px 0;border-top:1px solid var(--line)}.bs-mkt .mkt{padding-top:7px}
.bs-odds{display:flex;flex-wrap:wrap;gap:6px}
.bs-odd{display:inline-grid;grid-template-columns:auto auto;column-gap:8px;align-items:baseline;text-align:left;padding:5px 9px;border-radius:8px;border:1px solid var(--line2);background:var(--raised);font-size:13px;position:relative;padding-left:18px}
.bs-odd::before{content:"";position:absolute;left:7px;top:11px;width:6px;height:6px;border-radius:50%;background:var(--line2)}.bs-odd.ok::before{background:var(--good)}.bs-odd.held::before{background:var(--warning)}.bs-odd.est::before{background:transparent;box-shadow:inset 0 0 0 1.5px var(--good)}
.bs-odd-t{grid-column:1/3;font-weight:600}.bs-odd-p{font-weight:700;font-variant-numeric:tabular-nums}.bs-odd-c{color:var(--text3);font-size:12px;font-variant-numeric:tabular-nums;text-align:right}
.bs-odd:hover:not(:disabled){border-color:var(--text3)}.bs-odd[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}.bs-odd[aria-pressed=true] .bs-odd-c{color:#fff}.bs-odd[aria-pressed=true]::before{background:#fff}.bs-odd:disabled{cursor:not-allowed}
.bs-odd-x{grid-column:1/3;font-size:11px;font-weight:600;color:var(--text3);font-variant-numeric:tabular-nums}.bs-odd-x.up{color:var(--good)}.bs-odd-x.sharp{color:var(--good);text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:2px}.bs-odd[aria-pressed=true] .bs-odd-x{color:#fff}.legend .bs-odd-x{display:inline;margin-right:5px}
/* The slip: fixed to the right edge on every tab, a narrow tab when collapsed. */
.bs-slip{position:fixed;z-index:6;right:12px;top:64px;width:360px;max-width:calc(100vw - 24px)}
.slip-body{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:14px;display:grid;gap:10px;max-height:calc(100vh - 76px);overflow:auto;box-shadow:0 8px 28px rgb(0 0 0 / .16)}
.bs-slip:not(.open) .slip-body{display:none}.bs-slip.open .slip-tab{display:none}
.bs-slip:not(.open){width:auto;right:0;top:50%;transform:translateY(-50%)}
.slip-tab{display:flex;flex-direction:column;align-items:center;gap:8px;padding:14px 8px;border:1px solid var(--accent);border-right:0;border-radius:12px 0 0 12px;background:var(--accent);color:var(--on-accent);font-weight:700;font-size:13px;box-shadow:0 6px 18px rgb(0 0 0 / .18)}
.slip-tab-t{writing-mode:vertical-rl;transform:rotate(180deg);letter-spacing:.02em}.slip-tab b{background:#fff;color:var(--accent);border-radius:999px;min-width:22px;padding:1px 6px;font-variant-numeric:tabular-nums}#bs-tab-p{writing-mode:vertical-rl;transform:rotate(180deg);font-variant-numeric:tabular-nums}
.slip-tab.pulse{animation:slip-pulse .6s ease-out}@keyframes slip-pulse{0%{transform:translateX(-10px)}100%{transform:none}}
@media (prefers-reduced-motion:reduce){.slip-tab.pulse{animation:none}}
.slip-head{display:flex;align-items:center;gap:8px}.slip-head h3{margin:0}.slip-head #bs-count{flex:1}.slip-close{background:none;border:1px solid var(--line2);border-radius:8px;width:30px;height:30px;font-size:16px;line-height:1;color:var(--text2)}.slip-close:hover{color:var(--text);border-color:var(--text3)}
.slip-load{margin-top:12px;width:100%;padding:8px;border-radius:8px;border:1px solid var(--accent);background:none;color:var(--accent);font-weight:600}.slip-load:disabled,.fav-add:disabled,.bs-starts button:disabled{opacity:.5;cursor:not-allowed}.slip-load:hover:not(:disabled){background:var(--accent);color:var(--on-accent)}
.bs-leg.started{opacity:.6;border-left-color:var(--critical)}.bs-leg .badge{margin-top:4px}
.bs-leg-odds{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}.bs-leg-odds span{font-size:11px;font-weight:600;padding:1px 6px;border-radius:999px;background:var(--raised);border:1px solid var(--line);color:var(--text2);font-variant-numeric:tabular-nums}.bs-leg-odds span.up{color:var(--good);background:var(--good-bg);border-color:transparent}
/* Leave room for the open slip beside Build a slip and the games by date on Picks. */
main{transition:padding-right .2s ease}@media (prefers-reduced-motion:reduce){main{transition:none}}
@media (min-width:901px) and (max-width:1199px){.bs-slip{width:320px}body.slip-open main:has(#build:not([hidden])){padding-right:348px}body.slip-open #picks .day{margin-right:320px}}
@media (min-width:1200px){body.slip-open main:has(#build:not([hidden])){padding-right:392px}body.slip-open #picks .day{margin-right:364px}}
.bs-odd{max-width:100%}.bs-odd-t{overflow-wrap:anywhere}.bs-game-head{flex-wrap:wrap}.bs-game-head>*{min-width:0}
/* The card's width, not its content, decides whether the head sits beside the time or below it: opening
   Local press (long headlines) used to push the whole head below the time on a wide screen. */
.bs-game-head>div{flex:1 1 300px}.bs-leg>div{min-width:0;overflow-wrap:anywhere}
.bs-track{margin:0 0 8px;padding:6px 9px;border-radius:8px;background:var(--raised);color:var(--text2);line-height:1.35}.bs-legs{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}.bs-leg{display:grid;grid-template-columns:1fr auto auto;gap:8px;align-items:center;padding:8px 0 8px 10px;border-bottom:1px solid var(--line);border-left:3px solid var(--line2)}.bs-leg.ok{border-left-color:var(--good)}.bs-leg.held{border-left-color:var(--warning)}
.bs-leg-n{display:flex;flex-direction:column;align-items:flex-end;font-variant-numeric:tabular-nums}.bs-x{background:none;border:0;color:var(--text3);font-size:13px;padding:4px}.bs-x:hover{color:var(--critical)}.bs-hint{padding:10px 0;border:0}
#bs-report,#fav-list{scroll-margin-top:60px}.robin td:first-child{white-space:nowrap}.bs-note{margin:0}.bs-note:empty{display:none}.bs-cost{margin:0}.bs-cost:empty{display:none}
.bs-totals{display:grid;grid-template-columns:1fr 1fr;gap:8px}.bs-totals div{display:grid}.bs-totals b{font-size:22px;font-variant-numeric:tabular-nums}
.bs-stake{display:flex;gap:10px;align-items:flex-end}.bs-stake .bs-field{flex:0 0 96px}.bs-stake input{width:100%}.bs-stake #bs-win{padding-bottom:6px;font-variant-numeric:tabular-nums}
.bs-at{margin:8px 0 0}.bs-at[hidden]{display:none}.bs-at select{width:100%}
.bs-save{width:100%;padding:8px;font-weight:700}.bs-save:disabled{opacity:.55;cursor:not-allowed}.bs-save-msg{margin:0}.bs-save-msg:empty{display:none}
.bs-eval{width:100%;padding:10px;font-weight:700;background:var(--accent);border-color:var(--accent);color:var(--on-accent)}.bs-eval:disabled{opacity:.5;cursor:not-allowed}.bs-eval:hover:not(:disabled){filter:brightness(1.08);border-color:var(--accent)}
.bs-actions{display:flex;justify-content:space-between;gap:8px}.bs-starts{display:flex;flex-direction:column;gap:4px;align-items:flex-start}.bs-link{background:none;border:0;padding:0;color:var(--accent);font-size:13px;font-weight:600}.bs-link:disabled{color:var(--text3);cursor:default}
.bs-report{margin-top:22px;display:grid;gap:14px;scroll-margin-top:12px}.bs-report:empty{display:none}.bs-report .stats{margin:0}.bs-report .card h3{margin-top:0}.bs-report .grid2{align-items:start}
.bs-verdict{border-radius:14px;padding:16px;border:1px solid var(--line)}.bs-verdict.good{background:var(--good-bg)}.bs-verdict.warning{background:var(--warning-bg)}.bs-verdict.critical{background:var(--critical-bg)}
.meetings{margin-top:3px}.meetings .met{overflow-wrap:anywhere}.mt{margin:6px 0 2px;max-width:460px}.mt-head{font-size:13px;font-weight:600;color:var(--text2)}.mt ul{list-style:none;margin:2px 0 0;padding:0}.mt li{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:2px 10px;padding:5px 0;border-top:1px dashed var(--line);font-size:14px}.mt li:first-child{border-top:0}.mt .h{text-align:right;font-weight:600;color:var(--text)}.mt .w{font-weight:600;color:var(--text)}.mt .won{color:var(--good)}.mt .lost{color:var(--critical)}.mt .board{display:inline-flex;font-weight:800;font-size:15px;font-variant-numeric:tabular-nums;border:1px solid var(--line);border-radius:7px;overflow:hidden}.mt .board span{padding:1px 9px;background:var(--neutral-bg);color:var(--text)}.mt .board span+span{border-left:1px solid var(--line)}.mt .board .win{background:var(--good);color:var(--raised)}.mt .board .lose{background:var(--critical);color:var(--raised)}.mt .when{grid-column:1/-1;text-align:center;color:var(--text3);font-size:12.5px}
.bs-form .legs>li{padding:10px 0;border-top:1px solid var(--line)}.bs-form .legs>li:first-child{border-top:0}.bs-form-leg.worst{background:var(--critical-bg);border-radius:10px;padding:10px!important;border-top:0}.bs-form-leg .check{max-width:900px}.bs-tech{font-size:13px;margin-top:6px}.bs-tech{width:100%}.bs-tech th[scope=row]{font-weight:500;color:var(--text2);width:30%}.bs-tech td{min-width:120px;vertical-align:top}.bs-tech .wl i{font-size:12px;margin-right:3px}
.bs-verdict h2{margin:0;color:var(--text)}.bs-verdict p{color:var(--text);margin:10px 0 0;max-width:900px}.bs-verdict .slip-head{flex-wrap:wrap}
.bs-dist{display:flex;align-items:flex-end;gap:2px;height:120px;margin:6px 0 4px}.bs-dist .size{min-width:6px}.bs-dist .size-bar.all{background:var(--good)}
.bs-table td{vertical-align:top}.bs-swap{background:none;border:1px solid var(--line2);border-radius:6px;padding:2px 6px;margin-top:4px;font-size:12px;color:var(--accent);text-align:left}
.warning-text{color:var(--warning)}.good-text{color:var(--good)}
.bs-books{display:inline-flex;border:1px solid var(--line2);border-radius:10px;padding:3px;gap:3px;margin:0 0 8px;background:var(--raised)}.bs-book{border:0;background:none;border-radius:7px;padding:6px 14px;font-weight:600;font-size:14px;color:var(--text2)}.bs-book[aria-pressed=true]{background:var(--surface);color:var(--text);box-shadow:0 1px 2px rgb(0 0 0 / .15)}
.bs-placed .bs-in-s{width:76px}.bs-placed-foot .toggle{display:flex;gap:8px;align-items:center;flex:1 1 260px}.bs-placed input[type=checkbox]{width:auto;padding:0}
.bs-placed input{font:inherit;font-size:14px;width:96px;color:var(--text);background:var(--surface);border:1px solid var(--line2);border-radius:8px;padding:5px 8px;font-variant-numeric:tabular-nums}.bs-placed td{vertical-align:middle}
.bs-placed-foot{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end}.bs-placed-foot input{width:140px}
@media (max-width:640px){.bs-placed thead{display:none}.bs-placed tr{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;padding:10px 0;border-bottom:1px solid var(--line)}.bs-placed td{border:0;padding:0}.bs-placed td.n{text-align:left}
.bs-placed .bs-pick,.bs-placed td[data-label=Compared]{grid-column:1/-1}.bs-placed td[data-label]::before{content:attr(data-label);display:block;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.03em;color:var(--text3)}}
#bs-stale{display:flex;gap:10px;align-items:center}#bs-stale[hidden]{display:none}
/* Check my slip's report: a window over the page, whatever tab the slip is on. */
.bs-dlg{width:min(1100px,calc(100vw - 24px));max-height:calc(100vh - 24px);padding:0;border:1px solid var(--line);border-radius:14px;background:var(--bg,var(--surface));color:var(--text);box-shadow:0 20px 60px rgb(0 0 0 / .3)}
.bs-dlg::backdrop{background:rgb(0 0 0 / .45)}
.bs-dlg-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 18px;background:var(--surface);border-bottom:1px solid var(--line)}.bs-dlg-head h2{margin:0;font-size:18px}
.bs-dlg>#bs-stale,.bs-dlg>.bs-report{margin:14px 18px}.bs-dlg>.bs-report{margin-top:14px;padding-bottom:6px}
.bs-eval-what{margin:-2px 0 0;font-size:12px;line-height:1.35}
@media (max-width:640px){.bs-table thead,.bs-table .bs-num{display:none}.bs-table tr:not([hidden]){display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 10px;padding:12px 0;border-bottom:1px solid var(--line)}.bs-table tr.why-row:not([hidden]){display:block;padding-top:0}
.bs-table td{border:0;padding:0}.bs-table td.n{text-align:left}.bs-table td[data-label]::before{content:attr(data-label);display:block;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.03em;color:var(--text3)}.bs-table .bs-pick,.bs-table .bs-eng,.bs-table .bs-without{grid-column:1/-1}.bs-table .why-row td:first-child{display:none}}
@media (max-width:900px){.bs-mkt{grid-template-columns:1fr}.bs-mkt .mkt{padding-top:0}
.bs-slip,.bs-slip:not(.open){left:0;right:0;top:auto;bottom:0;width:auto;max-width:none;transform:none}
.slip-body{border-radius:14px 14px 0 0;gap:6px;padding:10px 12px;max-height:75vh;box-shadow:0 -8px 24px rgb(0 0 0 / .18)}.bs-slip .bs-hint{display:none}.bs-totals b{font-size:18px}.bs-eval{padding:8px}.bs-legs{max-height:34vh;overflow:auto}
.slip-tab{width:100%;flex-direction:row;justify-content:center;border-radius:14px 14px 0 0;border:0;padding:12px 16px}.slip-tab-t,#bs-tab-p{writing-mode:horizontal-tb;transform:none}.slip-close{transform:rotate(90deg)}
main{padding-bottom:72px}}
`;
