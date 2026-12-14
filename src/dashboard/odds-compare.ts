import { sportTag } from "./sport-names.js";
import type { Books, WideEvent } from "./books.js";
import { widen } from "./books.js";
import { at, kick } from "./localtime.js";

/**
 * The Odds tab: every bookmaker's price for each game still to play, side by side. Soccer's come
 * from the price files the daily collection already stores (about 30 bookmakers across its US and
 * Europe regions), so they cost no credits; the American sports show the US books Build a slip
 * already calls for. Prices are as stored, not live.
 */

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

/** The Odds API's bookmaker keys: a display name and where it is licensed or based, as far as the key says. */
const BOOK_INFO: Record<string, [name: string, where: string]> = {
  betmgm: ["BetMGM", "US"], draftkings: ["DraftKings", "US"], fanduel: ["FanDuel", "US"], betrivers: ["BetRivers", "US"], espnbet: ["theScore Bet", "US"],
  ballybet: ["Bally Bet", "US"], betparx: ["betPARX", "US"], fliff: ["Fliff", "US"], hardrockbet: ["Hard Rock Bet", "US"], fanatics: ["Fanatics", "US"],
  bovada: ["Bovada", "Offshore"], betonlineag: ["BetOnline.ag", "Offshore"], betus: ["BetUS", "Offshore"], lowvig: ["LowVig.ag", "Offshore"],
  mybookieag: ["MyBookie.ag", "Offshore"], betanysports: ["BetAnySports", "Offshore"], everygame: ["Everygame", "Offshore"], gtbets: ["GTbets", "Offshore"],
  pinnacle: ["Pinnacle", "International"], onexbet: ["1xBet", "International"], marathonbet: ["Marathonbet", "International"], suprabets: ["Suprabets", "International"],
  williamhill: ["William Hill", "UK"], sport888: ["888sport", "UK"], matchbook: ["Matchbook (exchange)", "UK"], betfair_ex_eu: ["Betfair (exchange)", "Europe"],
  betsson: ["Betsson", "Europe"], nordicbet: ["NordicBet", "Europe"], coolbet: ["Coolbet", "Europe"], unibet_eu: ["Unibet", "Europe"],
  betclic_fr: ["Betclic", "France"], pmu_fr: ["PMU", "France"], winamax_fr: ["Winamax", "France"], unibet_fr: ["Unibet", "France"],
  winamax_de: ["Winamax", "Germany"], tipico_de: ["Tipico", "Germany"], unibet_nl: ["Unibet", "Netherlands"], unibet_se: ["Unibet", "Sweden"],
  leovegas_se: ["LeoVegas", "Sweden"], unibet_it: ["Unibet", "Italy"], codere_it: ["Codere", "Italy"],
};
const WHERE_FLAG: Record<string, string> = {
  US: "🇺🇸", UK: "🇬🇧", France: "🇫🇷", Germany: "🇩🇪", Netherlands: "🇳🇱", Sweden: "🇸🇪", Italy: "🇮🇹", Europe: "🇪🇺", International: "🌐", Offshore: "🏝️",
};
/** Exchanges quote before their commission on winnings (2 to 5%), so they are listed but never called the best price. */
export const EXCHANGES = new Set(["betfair_ex_eu", "betfair_ex_uk", "betfair_ex_au", "matchbook"]);
export const bookName = (key: string) => BOOK_INFO[key]?.[0] ?? key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
export const bookWhere = (key: string) => BOOK_INFO[key]?.[1] ?? "International";

const SOCCER_LEAGUES: Record<string, string> = { "en.1": "Premier League", "es.1": "LaLiga", "it.1": "Serie A", "de.1": "Bundesliga", "fr.1": "Ligue 1" };
const US_LEAGUES: Record<string, string> = { basketball_nba: "NBA", basketball_ncaab: "College basketball", icehockey_nhl: "NHL", americanfootball_nfl: "NFL", americanfootball_ncaaf: "College football" };

type Side = "home" | "draw" | "away";
export type Row = { key: string; prices: Partial<Record<Side, number>>; margin: number | null };
export type Compared = {
  league: string; leagueName: string; us: boolean; home: string; away: string; commence: string;
  /** Each result's order on screen: football home, draw, away; the US sports away, home (X @ Y). */
  sides: Side[];
  rows: Row[];
  best: Partial<Record<Side, { price: number; keys: string[] }>>;
  /** Pinnacle's price with its margin taken out: what each result is worth. */
  fair: Partial<Record<Side, number>> | null;
  /** What the best price for every result adds up to: under 100% means backing all of them at those books pays whatever happens. */
  bestBook: number | null;
};

/** Each bookmaker's prices for one game, with its margin, the best price for each result and the fair price. */
export function compare(ev: WideEvent, league: string, leagueName: string, us: boolean): Compared {
  const sides: Side[] = us ? ["away", "home"] : ["home", "draw", "away"];
  const complete = (p: Row["prices"]) => sides.every((s) => typeof p[s] === "number" && p[s]! > 1);
  const rows: Row[] = Object.entries(ev.books).map(([key, prices]) => ({
    key, prices: Object.fromEntries(sides.flatMap((s) => (typeof prices[s] === "number" && prices[s]! > 1 ? [[s, prices[s]]] : []))),
    margin: complete(prices) ? sides.reduce((sum, s) => sum + 1 / prices[s]!, 0) - 1 : null,
  })).filter((r) => Object.keys(r.prices).length);
  rows.sort((a, b) => (a.margin ?? 9) - (b.margin ?? 9) || bookName(a.key).localeCompare(bookName(b.key)));
  const best: Compared["best"] = {};
  for (const s of sides) {
    const books = rows.filter((r) => !EXCHANGES.has(r.key));
    const top = Math.max(...books.map((r) => r.prices[s] ?? 0));
    if (top > 1) best[s] = { price: top, keys: books.filter((r) => r.prices[s] === top).map((r) => r.key) };
  }
  const sharp = rows.find((r) => r.key === "pinnacle" && r.margin !== null);
  const fair = sharp ? Object.fromEntries(sides.map((s) => [s, (1 + sharp.margin!) * sharp.prices[s]!])) as Compared["fair"] : null;
  const bestBook = sides.every((s) => best[s]) ? sides.reduce((sum, s) => sum + 1 / best[s]!.price, 0) : null;
  return { league, leagueName, us, home: ev.home, away: ev.away, commence: ev.commence, sides, rows, best, fair, bestBook };
}

/** Every game still to play in the stored prices, soonest first. */
export function comparedGames(books: Books | null, now = new Date()): Compared[] {
  if (!books) return [];
  const out: Compared[] = [];
  for (const [code, priced] of Object.entries(books.wide ?? {})) {
    for (const ev of priced.events) out.push(compare(ev, code, SOCCER_LEAGUES[code] ?? code, false));
  }
  for (const [sport, priced] of Object.entries(books.sports ?? {})) {
    if (!priced.markets.includes("h2h")) continue;
    for (const ev of widen(priced.events)) out.push(compare(ev, sport, US_LEAGUES[sport] ?? sport, true));
  }
  return out.filter((g) => Date.parse(g.commence) > now.getTime() && g.rows.length >= 2).sort((a, b) => Date.parse(a.commence) - Date.parse(b.commence));
}

const price = (n: number | undefined) => (n ? n.toFixed(2) : "–");
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const LABEL: Record<Side, string> = { home: "Home", draw: "Draw", away: "Away" };

function gameCard(g: Compared) {
  const title = g.us ? `${e(g.away)} <span class="oc-at">@</span> ${e(g.home)}` : `${e(g.home)} <span class="oc-at">v</span> ${e(g.away)}`;
  const team = (s: Side) => (s === "home" ? g.home : s === "away" ? g.away : "Draw");
  const chips = g.sides.map((s) => {
    const b = g.best[s];
    return b ? `<span class="oc-best"><span class="oc-side">${e(team(s))}</span> <b>${price(b.price)}</b> <span class="muted">${e(bookName(b.keys[0]!))}${b.keys.length > 1 ? ` +${b.keys.length - 1}` : ""}</span></span>` : "";
  }).join("");
  const sure = g.bestBook !== null && g.bestBook < 1 ? `<span class="oc-sure" title="Backing every result at its best price returns more than the stakes whatever happens, if every price is still there">Pays either way: ${pct(1 / g.bestBook - 1)}</span>` : "";
  const head = `<tr><th>Bookmaker</th>${g.sides.map((s) => `<th class="n" title="${e(team(s))}">${g.us ? e(team(s)) : LABEL[s]}</th>`).join("")}<th class="n" title="What the bookmaker keeps: lower pays more">Margin</th></tr>`;
  const fairRow = g.fair ? `<tr class="oc-fair"><td class="oc-book">Fair price <span class="muted">(Pinnacle, margin removed)</span></td>${g.sides.map((s) => `<td class="n">${price(g.fair![s])}</td>`).join("")}<td class="n">0%</td></tr>` : "";
  const rows = g.rows.map((r) => {
    const where = bookWhere(r.key);
    const note = EXCHANGES.has(r.key) ? ` <span class="oc-tag" title="Before the exchange's commission on winnings, usually 2 to 5%">before commission</span>` : where === "Offshore" ? ` <span class="oc-tag" title="Not licensed in any US state">offshore</span>` : "";
    return `<tr${EXCHANGES.has(r.key) ? ' class="oc-ex"' : ""}><td class="oc-book"><span class="oc-flag" title="${e(where)}">${WHERE_FLAG[where] ?? "🌐"}</span> ${e(bookName(r.key))}${note}</td>${g.sides.map((s) => {
      const p = r.prices[s], top = p !== undefined && !!g.best[s]?.keys.includes(r.key), over = p !== undefined && g.fair?.[s] !== undefined && p > g.fair[s]!;
      return `<td class="n${top ? " oc-top" : ""}${over ? " oc-over" : ""}"${over ? ` title="Above the fair price by ${pct(p / g.fair![s]! - 1)}"` : ""}>${price(p)}</td>`;
    }).join("")}<td class="n muted">${r.margin === null ? "–" : pct(r.margin)}</td></tr>`;
  }).join("");
  const search = `${g.home} ${g.away} ${g.leagueName}`.toLowerCase();
  return `<details class="oc-game" data-oc-league="${e(g.league)}" data-oc-find="${e(search)}"${kick(g.commence)}>
    <summary><span class="oc-when">${at(g.commence, "dayclock")}</span><span class="oc-title">${title}</span><span class="oc-count muted">${g.rows.length} books</span>${sure}<span class="oc-chips">${chips}</span></summary>
    <div class="scroll"><table class="oc-table"><thead>${head}</thead><tbody>${fairRow}${rows}</tbody></table></div></details>`;
}

export function renderOddsCompare(books: Books | null, now = new Date()) {
  const games = comparedGames(books, now);
  const intro = `<p class="intro">Every bookmaker's price for each game still to play, side by side, best first. ${sportTag("soccer", "Football")} shows about 30 bookmakers from the US and Europe; the American sports show the US books Build a slip reads. Green marks the best price for each result; an underlined price pays more than the fair price, which is Pinnacle's with its margin taken out. Exchanges (Betfair, Matchbook) are listed before their commission, so they are never counted as the best price. Margin is what a bookmaker keeps: the lower, the more it pays. Prices are as read by the last run, not live, and a bookmaker may not take bets from every country.</p>`;
  if (!games.length) return `${intro}<p class="empty">No stored prices for games still to play. They come with the next daily run.</p>`;
  const leagues = [...new Map(games.map((g) => [g.league, g.leagueName])).entries()];
  const read = books?.fetched ? `<p class="muted small">Prices read ${at(books.fetched, "full")}; Turkish (İddaa) and other bookmakers without a free feed are not included. From The Odds API.</p>` : "";
  return `${intro}<div class="oc-bar" id="oc-bar"><div class="oc-filters" role="group" aria-label="League"><button type="button" data-oc="all" aria-pressed="true">All <span class="muted">${games.length}</span></button>${leagues.map(([code, name]) => `<button type="button" data-oc="${e(code)}" aria-pressed="false">${e(name)} <span class="muted">${games.filter((g) => g.league === code).length}</span></button>`).join("")}</div><input type="search" id="oc-find" placeholder="Find a team" aria-label="Find a team"></div>
    ${read}<div id="oc-list">${games.map(gameCard).join("")}</div><p class="empty" id="oc-none" hidden>No game matches.</p>`;
}

export const ODDS_COMPARE_STYLE = `
.oc-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;margin:8px 0}
.oc-filters{display:flex;flex-wrap:wrap;gap:6px}.oc-filters button{border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:999px;padding:5px 12px;font:inherit;font-size:13px;cursor:pointer}
.oc-filters button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}.oc-filters button[aria-pressed=true] .muted{color:color-mix(in srgb,var(--on-accent) 80%,transparent)}
#oc-find{padding:6px 10px;border:1px solid var(--line);border-radius:8px;font:inherit;background:var(--surface);color:var(--text);width:min(240px,100%)}
.oc-game{background:var(--surface);border:1px solid var(--line);border-radius:12px;margin:8px 0;overflow:hidden}
.oc-game summary{width:auto;font-size:inherit;color:var(--text);display:grid;grid-template-columns:120px minmax(0,1fr) auto;gap:4px 12px;align-items:center;padding:10px 14px;cursor:pointer;list-style:none}
.oc-game summary::-webkit-details-marker{display:none}.oc-game[open] summary{border-bottom:1px solid var(--line);background:var(--raised)}
.oc-when{color:var(--text2);font-size:13px}.oc-title{font-weight:700}.oc-at{color:var(--text3);font-weight:400}.oc-count{font-size:12px;text-align:right}
.oc-chips{grid-column:2/-1;display:flex;flex-wrap:wrap;gap:6px 14px;font-size:13px}.oc-best b{color:var(--good,#1a7f37)}.oc-side{color:var(--text2)}
.oc-sure{grid-column:2/-1;justify-self:start;font-size:12px;font-weight:700;color:#fff;background:var(--good,#1a7f37);border-radius:999px;padding:1px 8px}
.oc-table{width:100%;border-collapse:collapse;font-size:13px}.oc-table th,.oc-table td{padding:5px 12px;border-top:1px solid var(--line);text-align:left;white-space:nowrap}
.oc-table thead th{border-top:0;color:var(--text2);font-weight:600}.oc-table .n{text-align:right;font-variant-numeric:tabular-nums}.oc-table thead th{white-space:nowrap}
.oc-top{background:#1a7f3722;color:var(--good,#1a7f37);font-weight:800}.oc-over{text-decoration:underline dotted;text-underline-offset:3px}
.oc-fair th,.oc-fair td{color:var(--text2);font-style:italic;background:var(--raised)}.oc-flag{display:inline-block;width:1.4em}
.oc-book{font-weight:500}.oc-tag{font-size:11px;color:var(--text3);border:1px solid var(--line);border-radius:999px;padding:0 6px;margin-left:4px;font-weight:400}
.oc-ex td{color:var(--text2)}
@media(max-width:640px){.oc-game summary{grid-template-columns:1fr auto}.oc-when{grid-column:1/-1}.oc-chips,.oc-sure{grid-column:1/-1}.oc-table th,.oc-table td{padding:5px 6px}.oc-table .oc-book{white-space:normal}.oc-tag{display:none}.oc-flag{width:1.2em}}
`;

/** League filter and team search; the list is already on the page. */
export const ODDS_COMPARE_SCRIPT = `
(()=>{
  const bar=document.getElementById("oc-bar");if(!bar)return;
  const list=[...document.querySelectorAll(".oc-game")],none=document.getElementById("oc-none"),find=document.getElementById("oc-find");
  let league="all";
  const apply=()=>{const q=find.value.trim().toLowerCase();let shown=0;for(const g of list){const ok=(league==="all"||g.dataset.ocLeague===league)&&(!q||g.dataset.ocFind.includes(q));g.hidden=!ok;if(ok)shown++}none.hidden=shown>0};
  bar.addEventListener("click",(ev)=>{const b=ev.target.closest("[data-oc]");if(!b)return;league=b.dataset.oc;for(const x of bar.querySelectorAll("[data-oc]"))x.setAttribute("aria-pressed",x===b);apply()});
  find.addEventListener("input",apply);
})();
`;
