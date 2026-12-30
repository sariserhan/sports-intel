import { sportTag } from "./sport-names.js";
import type { Books, WideEvent } from "./books.js";
import { widen, priceKey, lastPriceRead } from "./books.js";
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
  betmgm: ["BetMGM", "US"], draftkings: ["DraftKings", "US"], fanduel: ["FanDuel", "US"], williamhill_us: ["Caesars", "US"], betrivers: ["BetRivers", "US"], espnbet: ["theScore Bet", "US"],
  ballybet: ["Bally Bet", "US"], betparx: ["betPARX", "US"], hardrockbet: ["Hard Rock Bet", "US"], fanatics: ["Fanatics", "US"], fliff: ["Fliff", "Sweepstakes"],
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
  US: "🇺🇸", UK: "🇬🇧", France: "🇫🇷", Germany: "🇩🇪", Netherlands: "🇳🇱", Sweden: "🇸🇪", Italy: "🇮🇹", Europe: "🇪🇺", International: "🌐", Offshore: "🏝️", Sweepstakes: "🎟️",
};
/**
 * Sportsbooks licensed by at least one US state's regulator (for example Maryland Lottery and Gaming's
 * list of licensed online sportsbooks, https://www.mdgaming.com/legal-vs-illegal-online-gaming/, checked 25 Dec 2026; Pennsylvania's Gaming Control Board, Tennessee's SWAC,
 * Florida's compact for Hard Rock Bet). Licensing is per state: a book here may not take bets where
 * the reader is. Sweepstakes apps (Fliff), offshore books and exchanges are not licensed sportsbooks.
 */
export const US_LICENSED: ReadonlySet<string> = new Set(["betmgm", "draftkings", "fanduel", "williamhill_us", "betrivers", "espnbet", "fanatics", "hardrockbet", "ballybet", "betparx"]);
export const isUsLicensed = (key: string) => US_LICENSED.has(key);
/** Exchanges quote before their commission on winnings (2 to 5%), so they are listed but never called the best price. */
export const EXCHANGES = new Set(["betfair_ex_eu", "betfair_ex_uk", "betfair_ex_au", "matchbook"]);
export const bookName = (key: string) => BOOK_INFO[key]?.[0] ?? key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
export const bookWhere = (key: string) => BOOK_INFO[key]?.[1] ?? "International";

/**
 * Prices read longer ago than this are marked old; longer than HIDE_HOURS, they are not shown.
 * The free plan reads prices once a day, and GitHub can start that run hours late (26 Dec: 05:17 UTC
 * scheduled, 11:45 started), so 30 hours keeps the last prices up, marked old, until the next read.
 */
export const OLD_HOURS = 3;
export const HIDE_HOURS = 30;
/** "fresh", "old" or "hidden", by how long before `now` the prices were read; an unreadable time is never shown. */
export function ageOf(read: string, now: Date | number): "fresh" | "old" | "hidden" {
  const t = Date.parse(read);
  if (!Number.isFinite(t)) return "hidden";
  const hours = (+now - t) / 3_600_000;
  return hours > HIDE_HOURS ? "hidden" : hours > OLD_HOURS ? "old" : "fresh";
}

/** Decimal odds as American: 2.31 is +131, 1.57 is -175, evens is +100. */
export function american(decimal: number): string {
  if (!(decimal > 1)) return "–";
  const v = decimal >= 2 ? Math.round((decimal - 1) * 100) : -Math.round(100 / (decimal - 1));
  return v > 0 ? `+${v}` : String(v);
}

const SOCCER_LEAGUES: Record<string, string> = { "en.1": "Premier League", "es.1": "LaLiga", "it.1": "Serie A", "de.1": "Bundesliga", "fr.1": "Ligue 1" };
const US_LEAGUES: Record<string, string> = { basketball_nba: "NBA", baseball_mlb: "MLB", basketball_ncaab: "College basketball", icehockey_nhl: "NHL", americanfootball_nfl: "NFL", americanfootball_ncaaf: "College football" };

type Side = "home" | "draw" | "away";
type Best = Partial<Record<Side, { price: number; keys: string[] }>>;
export type Row = { key: string; prices: Partial<Record<Side, number>>; margin: number | null };
export type Compared = {
  league: string; leagueName: string; us: boolean; home: string; away: string; commence: string;
  /** When these prices were read from the bookmakers (the stored file's own time, not the page's). */
  read: string;
  /** Each result's order on screen: football home, draw, away; the US sports away, home (X @ Y). */
  sides: Side[];
  rows: Row[];
  /** The best price for each result at any bookmaker but an exchange. */
  best: Best;
  /** The best price for each result at US-licensed sportsbooks only: the default view. */
  bestUs: Best;
  /** Pinnacle's price with its margin taken out: what each result is worth. */
  fair: Partial<Record<Side, number>> | null;
  /** What the best price for every result adds up to (all bookmakers). */
  bestBook: number | null;
};

const bestOf = (rows: Row[], sides: Side[], keep: (key: string) => boolean): Best => {
  const out: Best = {};
  const books = rows.filter((r) => !EXCHANGES.has(r.key) && keep(r.key));
  for (const s of sides) {
    const top = Math.max(0, ...books.map((r) => r.prices[s] ?? 0));
    if (top > 1) out[s] = { price: top, keys: books.filter((r) => r.prices[s] === top).map((r) => r.key) };
  }
  return out;
};

/** Each bookmaker's prices for one game, with its margin, the best price for each result and the fair price. */
export function compare(ev: WideEvent, league: string, leagueName: string, us: boolean, read = ""): Compared {
  const sides: Side[] = us ? ["away", "home"] : ["home", "draw", "away"];
  const complete = (p: Row["prices"]) => sides.every((s) => typeof p[s] === "number" && p[s]! > 1);
  const rows: Row[] = Object.entries(ev.books).map(([key, prices]) => ({
    key, prices: Object.fromEntries(sides.flatMap((s) => (typeof prices[s] === "number" && prices[s]! > 1 ? [[s, prices[s]]] : []))),
    margin: complete(prices) ? sides.reduce((sum, s) => sum + 1 / prices[s]!, 0) - 1 : null,
  })).filter((r) => Object.keys(r.prices).length);
  rows.sort((a, b) => (a.margin ?? 9) - (b.margin ?? 9) || bookName(a.key).localeCompare(bookName(b.key)));
  const best = bestOf(rows, sides, () => true);
  const bestUs = bestOf(rows, sides, isUsLicensed);
  const sharp = rows.find((r) => r.key === "pinnacle" && r.margin !== null);
  const fair = sharp ? Object.fromEntries(sides.map((s) => [s, (1 + sharp.margin!) * sharp.prices[s]!])) as Compared["fair"] : null;
  const bestBook = sides.every((s) => best[s]) ? sides.reduce((sum, s) => sum + 1 / best[s]!.price, 0) : null;
  return { league, leagueName, us, home: ev.home, away: ev.away, commence: ev.commence, read, sides, rows, best, bestUs, fair, bestBook };
}

/** Every game still to play in the stored prices, soonest first; none whose prices were read more than HIDE_HOURS ago. */
export function comparedGames(books: Books | null, now = new Date()): Compared[] {
  if (!books) return [];
  const out: Compared[] = [];
  for (const [code, priced] of Object.entries(books.wide ?? {})) {
    for (const ev of priced.events) out.push(compare(ev, code, SOCCER_LEAGUES[code] ?? code, false, priced.at));
  }
  for (const [sport, priced] of Object.entries(books.sports ?? {})) {
    if (!priced.markets.includes("h2h")) continue;
    for (const ev of widen(priced.events)) out.push(compare(ev, sport, US_LEAGUES[sport] ?? sport, true, priced.at));
  }
  return out
    .filter((g) => Date.parse(g.commence) > now.getTime() && g.rows.length >= 2 && ageOf(g.read, now) !== "hidden")
    .sort((a, b) => Date.parse(a.commence) - Date.parse(b.commence));
}

/** A price in American odds, carrying its decimal for the switch. */
const price = (n: number | undefined) => (n ? `<span class="oc-p" data-dec="${n.toFixed(2)}">${american(n)}</span>` : "–");
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const LABEL: Record<Side, string> = { home: "Home", draw: "Draw", away: "Away" };
/** The read time in UTC, named; the script rewrites it in the reader's zone, still named. */
const readTime = (iso: string) => {
  const d = new Date(iso);
  const text = d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
  return `<time class="oc-readt" datetime="${e(d.toISOString())}">${e(text)}</time>`;
};

function gameCard(g: Compared, now: Date, first?:{at:string;prices:WideEvent["books"]}) {
  const title = g.us ? `${e(g.away)} <span class="oc-at">@</span> ${e(g.home)}` : `${e(g.home)} <span class="oc-at">v</span> ${e(g.away)}`;
  const team = (s: Side) => (s === "home" ? g.home : s === "away" ? g.away : "Draw");
  const chips = (best: Best) => g.sides.map((s) => {
    const b = best[s];
    return b ? `<span class="oc-best"><span class="oc-side">${e(team(s))}</span> <b>${price(b.price)}</b> <span class="muted">${e(bookName(b.keys[0]!))}${b.keys.length > 1 ? ` +${b.keys.length - 1}` : ""}</span></span>` : "";
  }).join("");
  const usRows = g.rows.filter((r) => isUsLicensed(r.key)).length;
  const noUs = `<span class="oc-nous">No US sportsbook price for this game.</span>`;
  const old = ageOf(g.read, now) === "old";
  const head = `<tr><th>Bookmaker</th>${g.sides.map((s) => `<th class="n" title="${e(team(s))}">${g.us ? e(team(s)) : LABEL[s]}</th>`).join("")}<th class="n" title="What the bookmaker keeps: lower pays more">Margin</th></tr>`;
  const fairRow = g.fair ? `<tr class="oc-fair"><td class="oc-book">Fair price <span class="muted">(Pinnacle, margin removed)</span></td>${g.sides.map((s) => `<td class="n">${price(g.fair![s])}</td>`).join("")}<td class="n">0%</td></tr>` : "";
  const rows = g.rows.map((r) => {
    const where = bookWhere(r.key), licensed = isUsLicensed(r.key);
    const note = EXCHANGES.has(r.key) ? ` <span class="oc-tag" title="Before the exchange's commission on winnings, usually 2 to 5%">before commission</span>` : where === "Offshore" ? ` <span class="oc-tag" title="Not licensed in any US state">offshore</span>` : where === "Sweepstakes" ? ` <span class="oc-tag" title="A sweepstakes app, not a sportsbook licensed by a US state">sweepstakes</span>` : "";
    const cls = [EXCHANGES.has(r.key) ? "oc-ex" : "", licensed ? "" : "oc-int"].filter(Boolean).join(" ");
    return `<tr${cls ? ` class="${cls}"` : ""}><td class="oc-book"><span class="oc-flag" title="${e(licensed ? "Licensed in US states" : where)}">${WHERE_FLAG[where] ?? "🌐"}</span> ${e(bookName(r.key))}${note} <button type="button" data-book-star="${e(r.key)}" aria-label="Favorite ${e(bookName(r.key))}" aria-pressed="false">☆</button></td>${g.sides.map((s) => {
      const p = r.prices[s], top = p !== undefined && !!g.best[s]?.keys.includes(r.key), topUs = p !== undefined && !!g.bestUs[s]?.keys.includes(r.key);
      const open=first&&Date.parse(first.at)<Date.parse(g.read)?first.prices[r.key]?.[s]:undefined;
      const movement=open&&open>1&&p&&p!==open?`<br><small title="First observed decimal price · ${e(first?.at)}">${p>open?"↑":"↓"} from ${open.toFixed(2)}</small>`:"";
      const over = p !== undefined && g.fair?.[s] !== undefined && p > g.fair[s]!;
      return `<td class="n${top ? " oc-top" : ""}${topUs ? " oc-top-us" : ""}${over ? " oc-over" : ""}"${over ? ` title="Above the fair price by ${pct(p / g.fair![s]! - 1)}"` : ""}>${price(p)}${movement}</td>`;
    }).join("")}<td class="n muted">${r.margin === null ? "–" : pct(r.margin)}</td></tr>`;
  }).join("");
  const search = `${g.home} ${g.away} ${g.leagueName}`.toLowerCase();
  return `<details class="oc-game${old ? " oc-is-old" : ""}" data-oc-league="${e(g.league)}" data-oc-find="${e(search)}" data-oc-read="${e(g.read)}"${kick(g.commence)}>
    <summary><span class="oc-when">${at(g.commence, "dayclock")}</span><span class="oc-title">${title}</span><span class="oc-count muted"><span class="oc-only-us">${usRows} US books</span><span class="oc-only-all">${g.rows.length} books</span></span><span class="oc-read muted">Prices read ${readTime(g.read)}<span class="oc-old">old</span></span><span class="oc-chips oc-only-us">${usRows ? chips(g.bestUs) : noUs}</span><span class="oc-chips oc-only-all">${chips(g.best)}</span></summary>
    <div class="scroll"><table class="oc-table"><thead>${head}</thead><tbody>${fairRow}${rows}${usRows ? "" : `<tr class="oc-only-us"><td colspan="${g.sides.length + 2}">${noUs}</td></tr>`}</tbody></table></div></details>`;
}

export function priceRefresh(books: Books | null) {
  const read = lastPriceRead(books);
  return read ? `<p class="muted small">Last successful price refresh: ${readTime(read)}</p>` : "";
}

export function renderOddsCompare(books: Books | null, now = new Date()) {
  const games = comparedGames(books, now);
  const intro = `<p class="intro">Each game's money line at sportsbooks licensed in US states, with the best price marked; switch to all bookmakers to add offshore, European and exchange prices. Prices are as last read, not live: each game shows when, older than ${OLD_HOURS} hours they are marked old, and after ${HIDE_HOURS} hours they are taken off.</p>`;
  if (!games.length) return `${intro}<p class="empty">${ageOf(lastPriceRead(books) ?? "", now) === "hidden"
    ? "Current odds are unavailable. We hide prices older than 30 hours."
    : "No upcoming games have comparable odds right now."}</p>${priceRefresh(books)}`;
  const leagues = [...new Map(games.map((g) => [g.league, g.leagueName])).entries()];
  const views = `<div class="oc-views"><div class="oc-switch" role="group" aria-label="Bookmakers"><button type="button" data-ocb="us" aria-pressed="true">US sportsbooks</button><button type="button" data-ocb="all" aria-pressed="false">All bookmakers</button></div><div class="oc-switch" role="group" aria-label="Odds format"><button type="button" data-ocf="american" aria-pressed="true">American</button><button type="button" data-ocf="decimal" aria-pressed="false">Decimal</button></div></div>`;
  return `${intro}${views}<div class="oc-bar" id="oc-bar"><div class="oc-filters" role="group" aria-label="League"><button type="button" data-oc="all" aria-pressed="true">All <span class="muted">${games.length}</span></button>${leagues.map(([code, name]) => `<button type="button" data-oc="${e(code)}" aria-pressed="false">${e(name)} <span class="muted">${games.filter((g) => g.league === code).length}</span></button>`).join("")}</div><input type="search" id="oc-find" placeholder="Find a team" aria-label="Find a team"></div>
    <p class="muted small">Money line prices from The Odds API. Star books to move them first. Arrows compare decimal prices to our first observation, not necessarily the bookmaker’s opening line.</p><div id="oc-list" class="oc-us">${games.map((g) => gameCard(g, now, books?.firstSeen?.[priceKey(g.league,g)])).join("")}</div><p class="empty" id="oc-none" hidden>No game matches.</p><p class="empty" id="oc-stale" hidden>No current odds for upcoming games. Prices older than ${HIDE_HOURS} hours are hidden.</p>${priceRefresh(books)}`;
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
.oc-read{grid-column:2/-1;font-size:12px}.oc-old{display:none;margin-left:6px;font-size:11px;font-weight:700;color:var(--critical,#b42318);border:1px solid currentColor;border-radius:999px;padding:0 6px}.oc-is-old .oc-old{display:inline-block}
.oc-nous{color:var(--text2);font-style:italic}
.oc-views{display:flex;flex-wrap:wrap;gap:8px 16px;margin:8px 0}.oc-switch{display:inline-flex;border:1px solid var(--line);border-radius:999px;overflow:hidden}
.oc-switch button{border:0;background:var(--surface);color:var(--text);padding:5px 12px;font:inherit;font-size:13px;cursor:pointer}.oc-switch button[aria-pressed=true]{background:var(--accent);color:var(--on-accent)}
#oc-list.oc-us .oc-int,#oc-list.oc-us .oc-only-all,#oc-list:not(.oc-us) .oc-only-us{display:none}
.oc-table{width:100%;border-collapse:collapse;font-size:13px}.oc-table th,.oc-table td{padding:5px 12px;border-top:1px solid var(--line);text-align:left;white-space:nowrap}
.oc-table thead th{border-top:0;color:var(--text2);font-weight:600}.oc-table .n{text-align:right;font-variant-numeric:tabular-nums}.oc-table thead th{white-space:nowrap}
#oc-list.oc-us .oc-top-us,#oc-list:not(.oc-us) .oc-top{background:#1a7f3722;color:var(--good,#1a7f37);font-weight:800}.oc-over{text-decoration:underline dotted;text-underline-offset:3px}
.oc-fair th,.oc-fair td{color:var(--text2);font-style:italic;background:var(--raised)}.oc-flag{display:inline-block;width:1.4em}
.oc-book{font-weight:500}.oc-tag{font-size:11px;color:var(--text3);border:1px solid var(--line);border-radius:999px;padding:0 6px;margin-left:4px;font-weight:400}
.oc-is-old summary{border-left:4px solid var(--critical,#b42318)} [data-book-star]{font:inherit;cursor:pointer;color:inherit;background:none;border:0;padding:5px} .oc-ex td{color:var(--text2)}
@media(max-width:640px){.oc-game summary{grid-template-columns:1fr auto}.oc-when{grid-column:1/-1}.oc-chips,.oc-read{grid-column:1/-1}.oc-table th,.oc-table td{padding:5px 6px}.oc-table .oc-book{white-space:normal}.oc-tag{display:none}.oc-flag{width:1.2em}}
`;

/**
 * Runs first: takes off games whose prices are over HIDE_HOURS old at the moment of reading and marks
 * those over OLD_HOURS, writes each read time in the reader's zone (named), and applies the two
 * remembered switches: US sportsbooks or all bookmakers (US by default, all for a reader a host page
 * says is outside the US) and American or decimal odds (American by default).
 * Then the league filter and team search; the list is already on the page.
 */
export const ODDS_COMPARE_SCRIPT = `
(()=>{
  const list=document.getElementById("oc-list");if(!list)return;
  const K="sv:odds:",get=(k)=>{try{return localStorage.getItem(K+k)}catch{return null}},put=(k,v)=>{try{localStorage.setItem(K+k,v)}catch{}};
  let favorites=new Set();
  try{favorites=new Set(JSON.parse(get("favorites")||"[]"))}catch{}
  const orderBooks=()=>{
    for(const body of list.querySelectorAll(".oc-table tbody")){
      const rows=[...body.querySelectorAll("[data-book-star]")];
      for(const b of rows){
        const active=favorites.has(b.dataset.bookStar);
        b.textContent=active?"★":"☆";
        b.setAttribute("aria-pressed",String(active));
        b.closest("tr").dataset.initial??=String(b.closest("tr").rowIndex);
      }
      if(!favorites.size&&!body.dataset.sorted)continue;
      body.dataset.sorted="1";
      rows.sort((a,b)=>Number(favorites.has(b.dataset.bookStar))-Number(favorites.has(a.dataset.bookStar))||Number(a.closest("tr").dataset.initial)-Number(b.closest("tr").dataset.initial));
      for(const b of rows)body.append(b.closest("tr"));
    }
  };
  orderBooks();
  list.addEventListener("click",ev=>{
    const b=ev.target.closest("[data-book-star]");if(!b)return;
    const id=b.dataset.bookStar;
    if(favorites.has(id))favorites.delete(id);else favorites.add(id);
    put("favorites",JSON.stringify([...favorites]));orderBooks();b.focus({preventScroll:true});
  });
  const am=(d)=>{if(!(d>1))return"–";const v=d>=2?Math.round((d-1)*100):-Math.round(100/(d-1));return v>0?"+"+v:String(v)};
  const age=()=>{const now=Date.now();for(const g of [...list.querySelectorAll(".oc-game")]){const h=(now-Date.parse(g.dataset.ocRead||""))/36e5;if(!(h<=${HIDE_HOURS})){(g.parentElement.classList.contains("sv-oc-wrap")?g.parentElement:g).remove();continue}g.classList.toggle("oc-is-old",h>${OLD_HOURS})}
    const left=[...list.querySelectorAll(".oc-game")];
    for(const b of document.querySelectorAll("[data-oc]")){const n=b.dataset.oc==="all"?left.length:left.filter((g)=>g.dataset.ocLeague===b.dataset.oc).length;const c=b.querySelector(".muted");if(c)c.textContent=n;if(b.dataset.oc!=="all")b.hidden=!n}
    const stale=document.getElementById("oc-stale");if(stale)stale.hidden=left.length>0};
  age();setInterval(age,600000);
  for(const t of list.querySelectorAll("time.oc-readt")){const d=new Date(t.getAttribute("datetime"));if(Number.isFinite(d.getTime()))t.textContent=d.toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"})}
  const books=(v,save)=>{list.classList.toggle("oc-us",v==="us");for(const b of document.querySelectorAll("[data-ocb]"))b.setAttribute("aria-pressed",String(b.dataset.ocb===v));if(save)put("books",v)};
  const format=(v,save)=>{for(const p of document.querySelectorAll(".oc-p")){const d=Number(p.dataset.dec);p.textContent=v==="decimal"?d.toFixed(2):am(d)}for(const b of document.querySelectorAll("[data-ocf]"))b.setAttribute("aria-pressed",String(b.dataset.ocf===v));if(save)put("format",v)};
  // US territories count as the US: its licensed books take bets there.
  const country=()=>{const c=document.documentElement.dataset.country||"US";return ["PR","GU","VI","AS","MP"].includes(c)?"US":c};
  books(get("books")||(country()==="US"?"us":"all"));format(get("format")||"american");
  document.addEventListener("sv:country",()=>{if(!get("books"))books(country()==="US"?"us":"all")});
  document.addEventListener("click",(ev)=>{const b=ev.target.closest&&ev.target.closest("[data-ocb],[data-ocf]");if(!b)return;if(b.dataset.ocb)books(b.dataset.ocb,true);else format(b.dataset.ocf,true)});
})();
(()=>{
  const bar=document.getElementById("oc-bar");if(!bar)return;
  const list=[...document.querySelectorAll(".oc-game")],none=document.getElementById("oc-none"),find=document.getElementById("oc-find");
  let league="all";
  const apply=()=>{const q=find.value.trim().toLowerCase();let shown=0;for(const g of list){const ok=(league==="all"||g.dataset.ocLeague===league)&&(!q||g.dataset.ocFind.includes(q));g.hidden=!ok;if(ok)shown++}none.hidden=shown>0};
  bar.addEventListener("click",(ev)=>{const b=ev.target.closest("[data-oc]");if(!b)return;league=b.dataset.oc;for(const x of bar.querySelectorAll("[data-oc]"))x.setAttribute("aria-pressed",x===b);apply()});
  const remember=()=>{try{sessionStorage.setItem("sv:odds:filter",JSON.stringify([league,find.value]))}catch{}};
  try{
    const [code,q]=JSON.parse(sessionStorage.getItem("sv:odds:filter")||"[]");
    if(typeof q==="string")find.value=q;
    const chip=[...bar.querySelectorAll("[data-oc]")].find(b=>b.dataset.oc===code);
    if(chip)chip.click();else apply();
  }catch{}
  bar.addEventListener("click",remember);
  find.addEventListener("input",()=>{apply();remember()});
})();
`;
