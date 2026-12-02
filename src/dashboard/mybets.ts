import { existsSync, readFileSync } from "node:fs";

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
};
type Bet = { id: string; placed_at: string; book: string; name: string; exchange: boolean; stake: number | null; pays: number | null; shown: string | null; legs: Leg[]; result: "won" | "lost" | null; clv: number | null };
export type MyBets = { built: string; bets: Bet[]; books: Record<string, Totals>; names: Record<string, string>; all: Totals };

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
  const head = b.exchange
    ? `${b.legs.length} trade${b.legs.length === 1 ? "" : "s"}`
    : `${b.legs.length}-leg slip · pays ${b.pays ? `${b.pays.toFixed(2)} (${e(b.shown ?? american(b.pays))})` : "–"}${b.stake ? ` · stake ${b.stake}` : ""}`;
  const rows = b.legs.map((l) => {
    const [st, sl] = STATE[l.state];
    const close = l.clv !== null ? `${l.close_price!.toFixed(2)}<div class="muted small">${share(l.close_chance!)} chance</div>` : l.line_moved ? `<span class="muted small">line moved</span>` : `<span class="muted">–</span>`;
    return `<tr><td class="bs-pick"><span class="pick">${e(l.pick)}</span><div class="muted small">${e(l.home)} v ${e(l.away)} · ${e(when(l.kickoff))}${l.score ? ` · ${l.score[0]}-${l.score[1]}` : ""}</div></td>
      <td class="n" data-label="Your price">${e(l.shown)}<div class="muted small">${l.net.toFixed(2)}${b.exchange ? " after fee" : ""}</div></td>
      <td class="n" data-label="DraftKings then">${l.dk_price ? l.dk_price.toFixed(2) : "–"}</td>
      <td class="n" data-label="Close">${close}</td>
      <td class="n" data-label="CLV"><b class="${tone(l.clv)}">${l.clv === null ? "–" : signed(l.clv)}</b></td>
      <td data-label="Result"><span class="badge ${st}">${sl}</span></td></tr>`;
  }).join("");
  return `<article class="card mb-bet"><div class="slip-head"><div><b>${e(b.name)}</b> <span class="muted small">· ${head} · placed ${e(when(b.placed_at))} UTC</span></div>
    <div>${b.clv !== null ? `<span class="small">slip CLV <b class="${tone(b.clv)}">${signed(b.clv)}</b></span> ` : ""}<span class="badge ${t}">${label}</span></div></div>
    <div class="scroll"><table class="mb-legs"><thead><tr><th>Pick</th><th class="n">Your price</th><th class="n">DraftKings then</th><th class="n">Close</th><th class="n">CLV</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></div></article>`;
}

export function renderMyBets(data: MyBets | null) {
  if (!data || !data.bets.length) {
    return `<p class="intro">Bets you record are tracked here: whether the prices you took beat the market's closing price, which is the clearest early sign of an edge, and how each leg finished.</p>
      <p class="empty">No bets saved yet. On Build a slip, pick your legs, press Evaluate, then use <b>Placed it?</b> to record the bet at BetMGM, Kalshi or Polymarket. It shows here from the next morning's build.</p>`;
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
    <div class="card"><h3>By where you bet</h3><p class="muted small">Against DraftKings then: how much more (or less) your price paid than DraftKings' at the moment you saved it, fees included. It is the quickest way to see which book pays you best.</p>
      <div class="scroll"><table><thead><tr><th>Book</th><th class="n">Legs</th><th class="n">Finished</th><th class="n">Average CLV</th><th class="n">Beat the close</th><th class="n">Against DraftKings then</th><th class="n">Won / expected</th></tr></thead><tbody>${books}</tbody></table></div></div>
    <h3>Your bets, newest first</h3>
    <div class="mb-list">${data.bets.map(betCard).join("")}</div>
    <details class="card"><summary><b>What closing line value means</b></summary><p class="small">The closing price is the market's last word before the game starts, after all the money and news are in, and it is very accurate. If you keep getting better prices than it, your bets are worth more than they cost, whatever the results say in the short run. CLV is your price × the closing chance (DraftKings' closing price with its margin removed) − 1. An exchange price is counted after its fee.</p>
      <p class="small">Results swing for hundreds of bets; CLV settles in a few hundred legs. Scored ${e(data.built.replace("T", " ").replace("Z", ""))} UTC by research/clv.py. Private research, not advice.</p></details>`;
}

export const MY_BETS_STYLE = `
.mb-list{display:grid;gap:10px;margin-bottom:14px}.mb-bet .slip-head{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:baseline}.mb-legs td{vertical-align:top}
@media (max-width:640px){.mb-legs thead{display:none}.mb-legs tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 10px;padding:10px 0;border-bottom:1px solid var(--line)}.mb-legs td{border:0;padding:0}.mb-legs td.n{text-align:left}
.mb-legs .bs-pick{grid-column:1/-1}.mb-legs td[data-label]::before{content:attr(data-label);display:block;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.03em;color:var(--text3)}}
`;
