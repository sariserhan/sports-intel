import { existsSync, readFileSync } from "node:fs";
import { legAttrs, liveAttrs } from "./live-scores.js";
import { at } from "./localtime.js";

/**
 * The My bets tab: bets the owner saved from Build a slip (BetMGM, Kalshi, Polymarket), each leg
 * scored by research/clv.py against DraftKings' closing price once its game is over. The daily run
 * writes research/out/mybets.json after `bets:export`; this only lays it out.
 *
 * The headline number is closing line value (CLV): what each $1 at the price taken was worth if
 * the closing price, without its margin, was right. It shows an edge, or its absence, long before
 * wins and losses do.
 */
export const MY_BETS_PATH = "research/out/mybets.json";

type Totals = { legs: number; scored: number; clv: number | null; beat: number | null; settled: number; won: number; expected: number; vs_dk: number };
type Leg = {
  pick: string; home: string; away: string; league: string; sport: string; kickoff: string; shown: string; net: number;
  dk_price: number | null; dk_chance: number | null; state: "pending" | "won" | "lost" | "void";
  clv: number | null; close_price: number | null; close_chance: number | null; line_moved: boolean; score: [number, number] | null;
  /** The game's ESPN id and the leg's market, side and line, for live scores (absent from files written before 11 Dec 2026). */
  id?: string; market?: string; side?: string; line?: number | null;
};
/** Dollars on one bet, when a stake (or an exchange spend) was typed. Returned is null until it settles. */
type Money = { staked: number; settled: number; returned: number | null; open: number; expected: number | null };
type MoneyTotals = { bets: number; staked: number; settled: number; profit: number; open: number; expected: number | null; path: Array<{ at: string; id: string; name: string; profit: number; balance: number }> };
type Bet = { id: string; placed_at: string; book: string; name: string; exchange: boolean; stake: number | null; pays: number | null; shown: string | null; legs: Leg[]; result: "won" | "lost" | null; clv: number | null; money?: Money | null };
export type MyBets = { built: string; bets: Bet[]; books: Record<string, Totals>; names: Record<string, string>; all: Totals; money?: MoneyTotals | null };

export function loadMyBets(path = MY_BETS_PATH): MyBets | null {
  if (!existsSync(path)) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as MyBets;
    return data && Array.isArray(data.bets) && data.all ? data : null;
  } catch {
    return null;
  }
}

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
const signed = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
const share = (x: number) => `${Math.round(x * 100)}%`;
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const american = (p: number) => (p >= 2 ? `+${Math.round((p - 1) * 100)}` : `-${Math.round(100 / (p - 1))}`);
const tone = (x: number | null) => (x === null ? "" : x > 0 ? "good-text" : x < -0.03 ? "warning-text" : "");
const usd = (x: number) => `${x < 0 ? "−" : ""}$${Math.abs(x).toFixed(Math.abs(x) >= 100 || Number.isInteger(x) ? 0 : 2)}`;
const plusUsd = (x: number) => `${x > 0 ? "+" : ""}${usd(x)}`;
/** Below this many scored legs the average CLV is mostly noise, so the headline says so. */
const ENOUGH = 200;

const STATE: Record<Leg["state"], [string, string]> = { pending: ["neutral", "Not played"], won: ["good", "✓ Won"], lost: ["critical", "✕ Lost"], void: ["neutral", "Void"] };

function headline(all: Totals) {
  if (!all.scored) return "None of your legs has finished yet. Each one is scored against the closing price once its game is over.";
  const clv = all.clv!;
  const verdict = clv > 0 ? `beat the closing price by ${signed(clv)} on average` : `came in ${signed(clv)} against the closing price on average`;
  const sure = all.scored >= ENOUGH ? (clv > 0 ? " That is a real sign of an edge: keep doing what you are doing." : " That is enough legs to say the prices you take are not an edge yet.") : ` That is ${all.scored} leg${all.scored === 1 ? "" : "s"}; about ${ENOUGH} are needed before it means much, so read it as a direction, not a verdict.`;
  return `Your ${all.scored} finished leg${all.scored === 1 ? "" : "s"} ${verdict}, and ${share(all.beat!)} beat it.${sure}`;
}

function betCard(b: Bet) {
  // An exchange's trades win or lose one by one; a slip wins only if every leg does.
  const done = b.legs.filter((l) => l.state === "won" || l.state === "lost");
  const won = b.legs.filter((l) => l.state === "won").length;
  const [t, label] = b.exchange
    ? (done.length ? [won === done.length ? "good" : won ? "warning" : "critical", `${won} of ${done.length} won${done.length < b.legs.length ? ` · ${b.legs.length - done.length} to play` : ""}`] : ["neutral", "Open"])
    : b.result === "won" ? ["good", "✓ Won"] : b.result === "lost" ? ["critical", "✕ Lost"] : ["neutral", "Open"];
  const m = b.money;
  const cash = m ? ` · ${usd(m.staked)} in${m.returned !== null ? ` · back ${usd(m.returned)} (<b class="${tone(m.returned - m.settled)}">${plusUsd(m.returned - m.settled)}</b>)` : ""}` : "";
  const head = b.exchange
    ? `${b.legs.length} trade${b.legs.length === 1 ? "" : "s"}${cash}`
    : `${b.legs.length}-leg slip · pays ${b.pays ? `${b.pays.toFixed(2)} (${e(b.shown ?? american(b.pays))})` : "–"}${cash}`;
  const lost = b.legs.filter((l) => l.state === "lost").length;
  const toPlay = b.legs.filter((l) => l.state === "pending").length;
  const n = b.legs.length;
  const pct = (k: number) => `${((k / n) * 100).toFixed(1)}%`;
  // How far the slip has got: legs won in green, lost in red, the rest still to play.
  const progress = `<div class="mb-prog"><div class="mb-bar" role="img" aria-label="${won} of ${n} legs won, ${lost} lost, ${toPlay} to play"><i class="mb-w" style="width:${pct(won)}"></i><i class="mb-l" style="width:${pct(lost)}"></i></div>
    <span class="small">${won} of ${n} leg${n === 1 ? "" : "s"} won${lost ? ` · ${lost} lost` : ""}${toPlay ? ` · ${toPlay} to play` : ""}${!b.exchange && b.stake && b.pays && b.result === null && !lost ? ` · returns <b>${usd(b.stake * b.pays)}</b> if ${toPlay === 1 ? "the last leg wins" : "the rest win"}` : ""}</span></div>`;
  const rows = b.legs.map((l) => {
    const [st, sl] = STATE[l.state];
    const close = l.clv !== null ? `${l.close_price!.toFixed(2)}<div class="muted small">${share(l.close_chance!)} chance</div>` : l.line_moved ? `<span class="muted small">line moved</span>` : `<span class="muted">–</span>`;
    const live = l.market && l.side ? `${legAttrs(l.market, l.side, l.line, l.state === "pending" ? null : l.state)}${l.state === "pending" && l.id ? liveAttrs(l.sport, l.league, l.id, l.kickoff) : ""}` : "";
    return `<tr${live}><td class="bs-pick"><span class="pick">${e(l.pick)}</span><div class="muted small">${e(l.home)} v ${e(l.away)} · ${at(l.kickoff, "full")}${l.score ? ` · ${l.score[0]}-${l.score[1]}` : "<span data-live-out></span>"}</div></td>
      <td class="n" data-label="Your price">${e(l.shown)}<div class="muted small">${l.net.toFixed(2)}${b.exchange ? " after fee" : ""}</div></td>
      <td class="n" data-label="DraftKings then">${l.dk_price ? l.dk_price.toFixed(2) : "–"}</td>
      <td class="n" data-label="Close">${close}</td>
      <td class="n" data-label="CLV"><b class="${tone(l.clv)}">${l.clv === null ? "–" : signed(l.clv)}</b></td>
      <td data-label="Result"><span class="badge ${st}"${l.state === "pending" ? " data-leg-out" : ""}>${sl}</span></td></tr>`;
  }).join("");
  const open = !b.exchange && b.result === null;
  return `<article class="card mb-bet"${open ? " data-ticket" : ""}><div class="slip-head"><div><b>${e(b.name)}</b> <span class="muted small">· ${head} · placed ${at(b.placed_at, "full")}</span></div>
    <div>${b.clv !== null ? `<span class="small">slip CLV <b class="${tone(b.clv)}">${signed(b.clv)}</b></span> ` : ""}<span class="badge ${t}"${open ? " data-ticket-out" : ""}>${label}</span></div></div>
    ${progress}
    <div class="scroll"><table class="mb-legs"><thead><tr><th>Pick</th><th class="n">Your price</th><th class="n">DraftKings then</th><th class="n">Close</th><th class="n">CLV</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></div></article>`;
}

/** Slip payouts the stake guide covers, and the share of a bankroll suggested for each. */
const SIZES: Array<[number, number]> = [[1.5, 0.03], [2, 0.02], [3, 0.02], [5, 0.01], [10, 0.01], [20, 0.005]];
/** A slip's chance, roughly: the payout's own chance less the bookmakers' cut (about 12% on a slip). */
const CUT = 0.88;
/** Weekly slips in a year, for the longest losing run to expect. */
const WEEKS = 52;

/**
 * The longest run of losses to expect in a year of weekly slips at chance q: about
 * log(weeks x q) / -log(1 - q), the usual estimate for the longest run in a series of tries.
 */
export function longestRun(q: number, tries = WEEKS) {
  if (q >= 1) return 0;
  return Math.max(1, Math.round(Math.log(Math.max(tries * q, 1.0001)) / -Math.log(1 - q)));
}

/**
 * How much to put on a slip so the long losing runs stay affordable: a share of a bankroll the
 * reader types (kept in this browser by builder.client.js), and the longest losing run a year of
 * weekly slips of each size will bring. Responsible-gambling sense, not a betting system.
 */
export function stakeGuide() {
  const rows = SIZES.map(([pays, share]) => {
    const q = Math.min(0.95, CUT / pays);
    const run = longestRun(q);
    return `<tr><td><b>${pays}×</b></td><td class="n">${Math.round(q * 100)}%</td><td class="n">${run} in a row</td>
      <td class="n">${(share * 100).toFixed(share < 0.01 ? 1 : 0)}%</td><td class="n" data-stake="${share}">–</td><td class="n" data-run="${run}" data-share="${share}">–</td></tr>`;
  }).join("");
  return `<div class="card mb-stake"><h3>How much to stake</h3>
    <p class="small">Long slips lose many weeks in a row even when every chance is right. Stake a small, fixed share of money you can afford to lose, so a normal losing run never hurts.</p>
    <label class="bs-field mb-bank"><span>Your betting bankroll ($, kept only in this browser)</span><input id="mb-bankroll" inputmode="decimal" autocomplete="off" placeholder="for example 500"></label>
    <div class="scroll"><table><thead><tr><th>Slip pays</th><th class="n">Wins about</th><th class="n">Longest losing run in a year of weekly slips</th><th class="n">Suggested stake</th><th class="n">That is</th><th class="n">That run costs</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="muted small">Chances are rough: the payout's own chance less a typical slip's bookmaker cut. Never raise the stake to win back a loss. If betting stops being fun, stop.</p></div>`;
}

export function renderMyBets(data: MyBets | null) {
  if (!data || !data.bets.length) {
    return `<p class="intro">Bets you record are tracked here: whether the prices you took beat the market's closing price, which is the clearest early sign of an edge, and how each leg finished.</p>
      <p class="empty">No bets saved yet. On Build a slip, pick your legs, press Check my slip, then use <b>Placed it?</b> to record the bet at BetMGM, Kalshi or Polymarket. It shows here straight away, and the next refresh follows each leg to its result.</p>
      <div id="mb-local" data-built=""></div>
      ${stakeGuide()}`;
  }
  const a = data.all;
  const stats = `<div class="stats">
    <div class="stat"><div class="stat-value">${a.legs}</div><div class="stat-label">legs saved · ${data.bets.length} bet${data.bets.length === 1 ? "" : "s"}</div></div>
    <div class="stat"><div class="stat-value ${tone(a.clv)}">${a.clv === null ? "–" : signed(a.clv)}</div><div class="stat-label" tabindex="0" data-tip="Price taken × the closing chance without margin − 1, averaged over finished legs. Above 0 means you beat the market's final price.">average CLV · ${a.scored} finished</div></div>
    <div class="stat"><div class="stat-value">${a.beat === null ? "–" : share(a.beat)}</div><div class="stat-label">beat the closing price</div></div>
    <div class="stat"><div class="stat-value">${a.settled ? `${a.won} / ${a.expected.toFixed(1)}` : "–"}</div><div class="stat-label" tabindex="0" data-tip="Legs won, against how many the closing prices expected to win. Luck dominates this for hundreds of legs; CLV settles much sooner.">won / expected at the close</div></div></div>`;
  const books = Object.entries(data.books).map(([k, t]) => `<tr><td><b>${e(data.names[k] ?? k)}</b></td><td class="n">${t.legs}</td><td class="n">${t.scored}</td>
    <td class="n"><b class="${tone(t.clv)}">${t.clv === null ? "–" : signed(t.clv)}</b></td><td class="n">${t.beat === null ? "–" : share(t.beat)}</td>
    <td class="n ${tone(t.vs_dk)}">${signed(t.vs_dk)}</td><td class="n">${t.settled ? `${t.won} / ${t.expected.toFixed(1)}` : "–"}</td></tr>`).join("");
  return `<p class="intro">${e(headline(a))}</p>
    ${stats}
    ${moneyCard(data.money ?? null, data.bets)}
    ${stakeGuide()}
    <div class="card"><h3>By where you bet</h3><p class="muted small">Against DraftKings then: how much more (or less) your price paid than DraftKings' at the moment you saved it, fees included. It is the quickest way to see which book pays you best.</p>
      <div class="scroll"><table><thead><tr><th>Book</th><th class="n">Legs</th><th class="n">Finished</th><th class="n">Average CLV</th><th class="n">Beat the close</th><th class="n">Against DraftKings then</th><th class="n">Won / expected</th></tr></thead><tbody>${books}</tbody></table></div></div>
    <div id="mb-local" data-built="${e(data.built)}"></div>
    <h3>Your bets, newest first</h3>
    <div class="mb-list">${data.bets.map(betCard).join("")}</div>
    <details class="card"><summary><b>What closing line value means</b></summary><p class="small">The closing price is the market's last word before the game starts, after all the money and news are in, and it is very accurate. If you keep getting better prices than it, your bets are worth more than they cost, whatever the results say in the short run. CLV is your price × the closing chance (DraftKings' closing price with its margin removed) − 1. An exchange price is counted after its fee.</p>
      <p class="small">Results swing for hundreds of bets; CLV settles in a few hundred legs. Scored ${e(data.built.replace("T", " ").replace("Z", ""))} UTC by research/clv.py. Private research, not advice.</p></details>`;
}

/** The running balance after each settled bet, as a line from $0. Each point has its own tooltip. */
function balanceChart(path: MoneyTotals["path"]) {
  if (!path.length) return "";
  const W = 1000, H = 160, P = 8;
  const ys = [0, ...path.map((p) => p.balance)];
  const lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const x = (i: number) => P + (i / path.length) * (W - 2 * P);
  const y = (v: number) => P + ((hi - v) / span) * (H - 2 * P);
  const line = [`${x(0)},${y(0)}`, ...path.map((p, i) => `${x(i + 1).toFixed(1)},${y(p.balance).toFixed(1)}`)].join(" ");
  // The chart stretches to any width at a fixed height, so a dot is a zero-length round-capped line,
  // which stays round and the same size where a circle would turn into an oval.
  const dots = path.map((p, i) => {
    const [cx, cy] = [x(i + 1).toFixed(1), y(p.balance).toFixed(1)];
    return `<line x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy}" class="mb-dot" tabindex="0" data-tip="${e(`Bet ${p.id} at ${p.name}, ${p.at.slice(0, 10)}: ${plusUsd(p.profit)}, balance ${plusUsd(p.balance)}`)}"><title>${e(`Bet ${p.id}: ${plusUsd(p.profit)}, balance ${plusUsd(p.balance)}`)}</title></line>`;
  }).join("");
  return `<figure class="mb-chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${e(`Running balance after each of ${path.length} settled bets, ending at ${plusUsd(path[path.length - 1]!.balance)}`)}">
    <line x1="${P}" x2="${W - P}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" class="mb-zero"/><polyline points="${line}" class="mb-line"/>${dots}</svg>
    <figcaption class="muted small">Running balance after each settled bet, oldest first. The dashed line is $0.</figcaption></figure>`;
}

function moneyCard(m: MoneyTotals | null, bets: Bet[] = []) {
  if (!m) return `<div class="card"><h3>Money</h3><p class="muted small">Type a stake when you save a BetMGM slip (or what you spent on a Kalshi or Polymarket trade) and this shows what you put in, what came back, and whether you are up or down.</p></div>`;
  const luck = m.expected === null || !m.settled ? "" : m.profit >= m.expected
    ? `That is ${usd(m.profit - m.expected)} better than the closing prices expected (${plusUsd(m.expected)}): luck so far, until the closing line value says otherwise.`
    : `The closing prices expected ${plusUsd(m.expected)}, so ${usd(m.expected - m.profit)} of this is bad luck rather than bad prices.`;
  const slips = { won: bets.filter((b) => !b.exchange && b.result === "won").length, lost: bets.filter((b) => !b.exchange && b.result === "lost").length };
  const riding = bets.filter((b) => b.money && b.money.open > 0).length;
  const best = Math.max(0, ...m.path.map((p) => p.profit));
  const verdict = !m.settled ? "None of these bets has settled yet." : `You are ${m.profit >= 0 ? "up" : "down"} <b class="${tone(m.profit)}">${usd(Math.abs(m.profit))}</b> on ${usd(m.settled)} settled. ${luck}`;
  return `<div class="card"><h3>Money</h3>
    <div class="stats">
      <div class="stat"><div class="stat-value">${usd(m.staked)}</div><div class="stat-label">staked · ${m.bets} bet${m.bets === 1 ? "" : "s"} with an amount</div></div>
      <div class="stat"><div class="stat-value ${tone(m.profit)}">${m.settled ? plusUsd(m.profit) : "–"}</div><div class="stat-label">profit on settled bets</div></div>
      <div class="stat"><div class="stat-value">${m.expected === null ? "–" : plusUsd(m.expected)}</div><div class="stat-label" tabindex="0" data-tip="Each bet's stake times its closing line value, added up: what the bets were worth at the market's final prices, win or lose.">expected at the close</div></div>
      <div class="stat"><div class="stat-value">${usd(m.open)}</div><div class="stat-label">still riding · ${riding} bet${riding === 1 ? "" : "s"}</div></div>
      <div class="stat"><div class="stat-value">${slips.won} – ${slips.lost}</div><div class="stat-label">slips won – lost</div></div>
      <div class="stat"><div class="stat-value ${tone(m.settled ? m.profit / m.settled : null)}">${m.settled ? signed(m.profit / m.settled) : "–"}</div><div class="stat-label" tabindex="0" data-tip="Profit on settled bets over what they staked.">return on settled stakes</div></div>
      <div class="stat"><div class="stat-value">${best > 0 ? plusUsd(best) : "–"}</div><div class="stat-label">biggest win</div></div></div>
    <p class="small">${verdict}</p>${balanceChart(m.path)}</div>`;
}

export const MY_BETS_STYLE = `
.mb-chart{margin:8px 0 0}.mb-chart svg{width:100%;height:140px;display:block;overflow:visible}.mb-chart line,.mb-chart polyline{vector-effect:non-scaling-stroke}
.mb-line{fill:none;stroke:var(--accent);stroke-width:2;stroke-linejoin:round}.mb-zero{stroke:var(--text3);stroke-width:1;stroke-dasharray:4 4}
.mb-dot{stroke:var(--accent);stroke-width:10;stroke-linecap:round;cursor:default}.mb-dot:hover,.mb-dot:focus{outline:none;stroke:var(--text);stroke-width:12}
.mb-stake table,.mb-stake p{max-width:980px}.mb-bank{max-width:280px;margin:8px 0 10px}.mb-bank input{width:100%}
.mb-prog{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:8px 0 4px}.mb-bar{flex:0 0 160px;height:8px;border-radius:99px;background:var(--line2);overflow:hidden;display:flex}.mb-bar i{display:block;height:100%}.mb-w{background:var(--win)}.mb-l{background:var(--loss)}
.mb-local-legs{margin:8px 0 0;padding-left:18px;display:grid;gap:4px}
.mb-list{display:grid;gap:10px;margin-bottom:14px}.mb-bet .slip-head{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:baseline}.mb-legs td{vertical-align:top}
@media (max-width:640px){.mb-legs thead{display:none}.mb-legs tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 10px;padding:10px 0;border-bottom:1px solid var(--line)}.mb-legs td{border:0;padding:0}.mb-legs td.n{text-align:left}
.mb-legs .bs-pick{grid-column:1/-1}.mb-legs td[data-label]::before{content:attr(data-label);display:block;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.03em;color:var(--text3)}}
`;
