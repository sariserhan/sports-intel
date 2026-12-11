import { legAttrs, liveAttrs } from "./live-scores.js";
import { at } from "./localtime.js";
import { BETTORS, BOOK_LABELS, DEFAULT_SETTINGS, ENOUGH_BETS, GROUPS, SETTING_LIMITS, STYLES, START_BANKROLL, booksUsed, stats, type Bettor, type Group, type Ledger, type Ticket } from "./bettors.js";

/**
 * The Results tab's paper bettors (bettors.ts): one button per group, and under each a leaderboard,
 * a chart of every bettor's money, and a card per bettor with its record, its chart, its open bets
 * and every bet it has made.
 */
const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
const usd = (x: number) => `${x < 0 ? "-" : ""}$${Math.abs(x).toFixed(2)}`;
const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "-" : ""}$${Math.abs(x).toFixed(2)}`;
const pc = (x: number) => `${(x * 100).toFixed(x < 0.01 && x > 0 ? 2 : x < 0.1 ? 1 : 0)}%`;
const tone = (x: number) => (x > 0 ? "bt-up" : x < 0 ? "bt-down" : "");
const american = (p: number) => (p >= 2 ? `+${Math.round((p - 1) * 100)}` : `-${Math.round(100 / (p - 1))}`);

type Series = { name: string; n: number; points: Array<[string, number]> };

/** Money over time, one line per bettor, the $500 start dashed, each line labelled at its end. */
export function moneyChart(raw: Series[], label: string, start = START_BANKROLL) {
  if (!raw.some((s) => s.points.length)) return `<p class="muted small">The chart starts after the first day's bets.</p>`;
  // Every line starts at the $500 each bettor was given, so the first day already draws a line.
  const series = raw.map((s) => ({ ...s, points: s.points.length ? [["start", start] as [string, number], ...s.points] : s.points }));
  const dates = ["start", ...[...new Set(raw.flatMap((s) => s.points.map(([d]) => d)))].sort()];
  const values = [start, ...series.flatMap((s) => s.points.map(([, v]) => v))];
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  const pad = Math.max((hi - lo) * 0.08, 5);
  const [min, max] = [lo - pad, hi + pad];
  const [w, h, left, right, top, bottom] = [1000, 260, 64, 200, 14, 26];
  const x = (d: string) => left + (dates.length === 1 ? (w - left - right) / 2 : (dates.indexOf(d) / (dates.length - 1)) * (w - left - right));
  const y = (v: number) => top + ((max - v) / (max - min)) * (h - top - bottom);
  // End labels pushed apart so two bettors on the same money stay readable.
  const ends = series.filter((s) => s.points.length).map((s) => ({ s, y: y(s.points[s.points.length - 1]![1]) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i += 1) if (ends[i]!.y - ends[i - 1]!.y < 13) ends[i]!.y = ends[i - 1]!.y + 13;
  const short = (d: string) => (d === "start" ? "Start" : new Date(`${d}T12:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }));
  return `<figure class="bt-chart"><div class="bt-scroll"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${e(label)}">
    <line class="grid strong dash" x1="${left}" x2="${w - right}" y1="${y(start)}" y2="${y(start)}"/><text class="tick" x="${left - 8}" y="${y(start) + 4}" text-anchor="end">$${start}</text>
    ${[hi, lo].filter((v, i, all) => Math.abs(y(v) - y(start)) >= 14 && (i === 0 || Math.abs(y(v) - y(all[0]!)) >= 14)).map((v) => `<text class="tick" x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${e(usd(v))}</text>`).join("")}
    <text class="tick" x="${left}" y="${h - 6}">${e(short(dates[0]!))}</text>${dates.length > 1 ? `<text class="tick" x="${w - right}" y="${h - 6}" text-anchor="end">${e(short(dates[dates.length - 1]!))}</text>` : ""}
    ${series.map((s) => `<g class="s${s.n}">${s.points.length > 1 ? `<path class="bt-line" d="${s.points.map(([d, v], i) => `${i ? "L" : "M"}${x(d).toFixed(1)} ${y(v).toFixed(1)}`).join(" ")}"/>` : ""}${s.points.map(([d, v]) => `<circle class="bt-dot" cx="${x(d).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3"/><circle class="hit" tabindex="0" cx="${x(d).toFixed(1)}" cy="${y(v).toFixed(1)}" r="10" data-tip="${e(`${s.name}, ${short(d)}: ${usd(v)}`)}"/>`).join("")}</g>`).join("")}
    ${ends.map(({ s, y: ly }) => `<text class="bt-end s${s.n}" x="${w - right + 8}" y="${(ly + 4).toFixed(1)}">${e(s.name)} ${e(usd(s.points[s.points.length - 1]![1]))}</text>`).join("")}
  </svg></div></figure>`;
}

const RESULT: Record<Ticket["status"], [string, string]> = { open: ["warning", "In play"], won: ["good", "Won"], lost: ["critical", "Lost"], void: ["neutral", "Void, stake back"] };
const LEG: Record<string, [string, string]> = { won: ["won", "✓"], lost: ["lost", "✕"], void: ["void", "–"] };
const kind = (n: number) => (n === 1 ? "Single" : n === 2 ? "Double" : n === 3 ? "Treble" : `${n}-leg parlay`);
const day = (iso: string) => at(iso, "dayclock");

function legRow(l: Ticket["legs"][number]) {
  const [cls, mark] = LEG[l.result ?? ""] ?? ["todo", "•"];
  return `<li class="bt-leg ${cls}"${legAttrs(l.m, l.s, l.l, l.result)}${l.result ? "" : liveAttrs(l.sport, l.competition, l.id, l.kickoff)}><span class="bt-mark" aria-label="${l.result ?? "to play"}">${mark}</span>
    <span class="bt-leg-main"><b>${e(l.t)}</b><span class="muted small">${e(l.home)} v ${e(l.away)} · ${day(l.kickoff)}${l.score ? ` · <b>${e(l.score)}</b>` : "<span data-live-out></span>"}</span></span>
    <span class="bt-leg-odds"><b>${l.price.toFixed(2)}</b><span class="muted small">${e(BOOK_LABELS[l.book ?? "betmgm"] ?? l.book)} · ${pc(l.chance)}</span></span></li>`;
}

/** One bet as a card: what it is, its numbers, its legs (a long parlay's folded, with how far it has got). */
function betCard(t: Ticket) {
  const [cls, label] = RESULT[t.status];
  const won = t.legs.filter((l) => l.result === "won").length;
  const lost = t.legs.filter((l) => l.result === "lost").length;
  const left = t.legs.filter((l) => !l.result).length;
  const back = t.status === "open" ? Math.round(t.stake * t.price * 100) / 100 : t.payout ?? 0;
  const profit = back - t.stake;
  const legs = `<ol class="bt-leg-list">${t.legs.map(legRow).join("")}</ol>`;
  const progress = t.legs.length > 1 ? `<div class="bt-progress" role="img" aria-label="${won} of ${t.legs.length} legs won"><span class="w" style="width:${(won / t.legs.length) * 100}%"></span><span class="l" style="width:${(lost / t.legs.length) * 100}%"></span></div>
    <p class="muted small">${won} of ${t.legs.length} legs won${lost ? `, ${lost} lost` : ""}${left ? `, ${left} to play` : ""}</p>` : "";
  return `<article class="bt-bet ${t.status}"${t.status === "open" ? " data-ticket" : ""}>
    <header><b>${kind(t.legs.length)}</b><span class="muted small">placed ${day(t.placed)}</span><span class="badge ${cls}"${t.status === "open" ? " data-ticket-out" : ""}>${label}</span></header>
    <div class="bt-nums">
      <div><span>Stake</span><b>${usd(t.stake)}</b></div>
      <div><span>Price</span><b>${t.price.toFixed(2)}</b><i>${e(american(t.price))}</i></div>
      <div><span>Chance</span><b>${pc(t.chance)}</b></div>
      <div><span>${t.status === "open" ? "Pays if it wins" : "Paid back"}</span><b>${usd(back)}</b></div>
      ${t.status === "open" ? "" : `<div><span>Profit</span><b class="${tone(profit)}">${signed(profit)}</b></div>`}
    </div>
    ${progress}
    ${t.legs.length > 4 ? `<details class="bt-more"><summary>Show all ${t.legs.length} legs</summary>${legs}</details>` : legs}
    <p class="muted small bt-why">Why: ${e(t.why)}</p>
  </article>`;
}

/** Settled bets shown per bettor, newest first; the record keeps them all and the stats count them all. */
export const SHOWN = 30;

const tile = (value: string, label: string, cls = "", tip?: string) => `<div class="stat"${tip ? ` tabindex="0" data-tip="${e(tip)}"` : ""}><div class="stat-value ${cls}">${value}</div><div class="stat-label">${e(label)}</div></div>`;
const playing = (n: number, amount: number) => (n ? `${n} bet${n === 1 ? "" : "s"} in play · ${usd(amount)}` : "No bets in play");

function card(ledger: Ledger, b: Bettor, n: number) {
  const s = stats(ledger, b.id);
  const mine = ledger.tickets.filter((t) => t.bettor === b.id).sort((a, c) => c.placed.localeCompare(a.placed) || c.id.localeCompare(a.id));
  const open = mine.filter((t) => t.status === "open");
  const done = mine.filter((t) => t.status !== "open");
  const notes = (ledger.notes[b.id] ?? []).slice(-7).reverse();
  const since = s.total - ledger.start;
  return `<details class="bt-card s${n}"><summary><span class="bt-key"></span><span class="bt-name">${e(b.name)}</span>
      <span class="bt-pills"><span class="bt-pill">Balance <b>${usd(s.cash)}</b></span><span class="bt-pill${s.open ? " live" : ""}">${playing(s.open, s.open ? s.openStake : 0)}</span><span class="bt-pill ${tone(since)}">${signed(since)} since start</span>${s.out ? `<span class="badge critical">Eliminated</span>` : ""}</span></summary>
    <p class="small">${e(STYLES[b.style].plays)}</p>
    <div class="stats">${tile(usd(s.cash), "balance", "", "Free to bet. A bet's stake leaves it when the bet is placed; a win pays its return back in.")}${tile(usd(s.openStake), `in play (${s.open} bet${s.open === 1 ? "" : "s"})`, "", "Stakes on bets still waiting for results.")}${tile(signed(since), "since start", tone(since), "Profit or loss on settled bets: balance plus stakes in play, less the $" + ledger.start + " start.")}${tile(signed(s.expectedProfit), "expected profit", "", "What its settled bets should have made on average, by the engine's chances at the prices it took: stake × (chance × price − 1), added up. The gap to its real profit is luck until it has about " + ENOUGH_BETS + " settled bets.")}${tile(s.roi === null ? "–" : `${s.roi >= 0 ? "+" : ""}${(s.roi * 100).toFixed(1)}%`, "return on staked")}${tile(`${s.won} of ${s.settled}`, "bets won", "", `By the engine's chances it expected to win ${s.expected} of them.`)}${tile(usd(s.low), "lowest balance", s.low < ledger.start ? "bt-down" : "")}${tile(usd(s.high), "highest balance", s.high > ledger.start ? "bt-up" : "")}${tile(signed(s.best), "biggest win", s.best > 0 ? "bt-up" : "")}</div>
    ${moneyChart([{ name: b.name, n, points: ledger.history[b.id] ?? [] }], `${b.name}'s balance by day`)}
    ${notes.length ? `<h4>Its decisions</h4><ul class="bt-notes">${notes.map(([d, text]) => `<li><span class="muted small">${e(new Date(`${d}T12:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }))}</span> ${e(text)}</li>`).join("")}</ul>` : ""}
    <h4>In play ${open.length ? `<span class="muted small">${open.length}</span>` : ""}</h4>${open.length ? `<div class="bt-bets">${open.map(betCard).join("")}</div>` : `<p class="muted small">No bets waiting for results.</p>`}
    <h4>Settled ${done.length ? `<span class="muted small">${done.length}${done.length > SHOWN ? `, the latest ${SHOWN} shown` : ""}</span>` : ""}</h4>${done.length ? `<div class="bt-bets">${done.slice(0, SHOWN).map(betCard).join("")}</div>` : `<p class="muted small">None yet.</p>`}
  </details>`;
}

function panel(ledger: Ledger, group: Group) {
  const mine = BETTORS.filter((b) => b.group === group);
  const rows = mine.map((b, n) => ({ b, n, s: stats(ledger, b.id) })).sort((a, c) => c.s.total - a.s.total || a.n - c.n);
  const g = GROUPS.find((x) => x.key === group)!;
  const settled = rows.reduce((a, r) => a + r.s.settled, 0);
  const used = Object.entries(booksUsed(ledger, group)).sort((a, c) => c[1] - a[1]);
  const legs = used.reduce((a, [, n]) => a + n, 0);
  const luck = settled < ENOUGH_BETS * mine.length
    ? `<p class="muted small bt-luck">${settled} bet${settled === 1 ? "" : "s"} settled so far. Each bettor needs about ${ENOUGH_BETS} before its place here says more about its rules than its luck: until then a bettor well up or down is most likely lucky or unlucky. Compare each one's profit with its expected profit on its card.</p>` : "";
  const books = legs ? `<p class="muted small">Prices taken: ${used.map(([b, n]) => `${e(BOOK_LABELS[b] ?? b)} ${Math.round((n / legs) * 100)}% (${n} leg${n === 1 ? "" : "s"})`).join(" · ")}.</p>` : "";
  return `<div class="card"><h3>Leaderboard <span class="muted small">ranked by balance plus stakes in play</span></h3><div class="scroll"><table class="bt-board"><thead><tr><th>#</th><th>Bettor</th><th class="n">Balance</th><th class="n">In play</th><th class="n">Since start</th><th class="n">Bets won</th><th class="n bt-opt">Return on staked</th></tr></thead><tbody>
    ${rows.map(({ b, n, s }, i) => `<tr><td class="n">${i + 1}</td><td><span class="bt-who"><span class="bt-key s${n}"></span><b>${e(b.name)}</b></span>${s.out ? ` <span class="badge critical">Eliminated</span>` : ""}</td><td class="n"><b>${usd(s.cash)}</b></td><td class="n">${s.open ? `${usd(s.openStake)}<div class="muted small">${s.open} bet${s.open === 1 ? "" : "s"}</div>` : `<span class="muted">–</span>`}</td><td class="n ${tone(s.total - ledger.start)}">${signed(s.total - ledger.start)}</td><td class="n">${s.won} of ${s.settled}</td><td class="n bt-opt">${s.roi === null ? "–" : `${s.roi >= 0 ? "+" : ""}${(s.roi * 100).toFixed(1)}%`}</td></tr>`).join("")}
  </tbody></table></div>
  ${luck}${books}
  ${moneyChart(mine.map((b, n) => ({ name: b.name, n, points: ledger.history[b.id] ?? [] })), `${g.title} bettors' balance by day`)}</div>
  ${mine.map((b, n) => card(ledger, b, n)).join("")}`;
}

/**
 * The owner's two rules for every bettor, as the last run used them, with a form to change them.
 * It posts to LeagueCred's admin route (`action`), which adds a row to bettor_settings; the next
 * daily run reads the newest. Without a route (the local page) the form only shows the rules.
 */
function rulesCard(ledger: Ledger | null, action: string | null) {
  const now = ledger?.settings ?? DEFAULT_SETTINGS;
  const [sLo, sHi] = SETTING_LIMITS.minStake;
  const [pLo, pHi] = SETTING_LIMITS.minPayout;
  return `<form class="card bt-rules" id="bt-rules"${action ? ` data-action="${e(action)}"` : ""}>
    <h3>Rules for every bettor</h3>
    <div class="bt-rules-row">
      <label>Minimum stake $<input type="number" name="minStake" min="${sLo}" max="${sHi}" step="0.5" inputmode="decimal" value="${now.minStake}" required></label>
      <label>Minimum payout ×<input type="number" name="minPayout" min="${pLo}" max="${pHi}" step="0.01" inputmode="decimal" value="${now.minPayout.toFixed(2)}" required></label>
      <button type="submit" class="primary"${action ? "" : " disabled"}>Save</button>
    </div>
    <p class="muted small" id="bt-rules-msg" role="status">${action ? "" : "Changing the rules works on LeagueCred's admin page. "}In force: at least $${now.minStake} a bet, each slip paying at least ${now.minPayout.toFixed(2)} times its stake${now.setAt ? `, set ${e(at(now.setAt, "full"))}` : " (the defaults)"}. A change applies from the next daily run; bets already placed stay as they are.</p>
  </form>`;
}

export function renderBettors(ledger: Ledger | null, settingsAction: string | null = null) {
  const intro = `<p class="intro"><span>Paper money only. Each bettor started with $${START_BANKROLL} and bets once a day at <b>BetMGM's price where BetMGM has one</b> (the Premier League, LaLiga, Serie A, Bundesliga and Ligue 1, and the American games the free price feed covered that day), and otherwise at the next US book that does: DraftKings, FanDuel, BetRivers or ESPN Bet. Each leg says whose price it took. Each decides its own bets and stakes by fixed rules, may sit a day out, and tries to end with as much as it can without going broke; each bet is at least the minimum stake and pays at least the minimum payout below, and one that cannot afford the minimum stake is eliminated. Its chance of each leg is the engine's. Nearly every bet loses a few per cent on average to the bookmaker's margin, so small stakes are how a bettor lasts.</span></p>`;
  if (!ledger || !ledger.started) return `<h2>Paper bettors</h2>${intro}${rulesCard(ledger, settingsAction)}<p class="muted">The bettors place their first bets in the next daily run. Their record, charts and statistics start here then.</p>`;
  return `<h2>Paper bettors <span class="muted small">since ${at(ledger.started, "full")}</span></h2>${intro}${rulesCard(ledger, settingsAction)}
    <div class="sport-tabs bt-tabs" role="group" aria-label="Bettors">${GROUPS.map((g, i) => {
      const all = BETTORS.filter((b) => b.group === g.key).reduce((a, b) => a + stats(ledger, b.id).total, 0);
      const start = BETTORS.filter((b) => b.group === g.key).length * ledger.start;
      return `<button type="button" class="sport-tab bt-tab" data-group="${g.key}" aria-pressed="${i === 0}">${e(g.title)} <span class="bt-tab-n ${tone(all - start)}">${signed(all - start)}</span></button>`;
    }).join("")}</div>
    ${GROUPS.map((g, i) => `<section class="bt-panel" data-group="${g.key}"${i ? " hidden" : ""}>${panel(ledger, g.key)}</section>`).join("")}`;
}

/** Opens one group's panel; the choice is kept on the device. */
export const BETTORS_SCRIPT = `
{const tabs=[...document.querySelectorAll(".bt-tab")];const open=(id)=>{tabs.forEach((t)=>t.setAttribute("aria-pressed",String(t.dataset.group===id)));document.querySelectorAll(".bt-panel").forEach((p)=>{p.hidden=p.dataset.group!==id});try{localStorage.setItem("bettors",id)}catch{}};
tabs.forEach((t)=>t.addEventListener("click",()=>open(t.dataset.group)));let was=null;try{was=localStorage.getItem("bettors")}catch{}if(was&&tabs.some((t)=>t.dataset.group===was))open(was);}
{const f=document.getElementById("bt-rules");if(f&&f.dataset.action)f.addEventListener("submit",async(ev)=>{ev.preventDefault();const msg=document.getElementById("bt-rules-msg");const b=f.querySelector("button");
  const body={minStake:Number(f.minStake.value),minPayout:Number(f.minPayout.value)};b.disabled=true;msg.textContent="Saving…";
  try{const r=await fetch(f.dataset.action,{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",body:JSON.stringify(body)});const j=await r.json().catch(()=>({}));
    msg.textContent=r.ok?"Saved: at least $"+body.minStake+" a bet, each slip paying at least "+body.minPayout.toFixed(2)+" times its stake, from the next daily run. This page shows it after that run.":"Not saved: "+(j.error||"the server said no ("+r.status+").");}
  catch{msg.textContent="Not saved: no connection. Try again.";}b.disabled=false;});}
`;

export const BETTORS_STYLE = `
.bt-rules{margin:12px 0 16px}.bt-rules h3{margin:0 0 8px}.bt-rules-row{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}.bt-rules label{display:grid;gap:4px;font-size:13px;font-weight:600;color:var(--text2)}.bt-rules input{width:130px;padding:7px 9px;border:1px solid var(--line2);border-radius:8px;background:var(--surface);color:var(--text);font-size:15px}.bt-rules p{margin:8px 0 0}
.bt-tab-n{font-size:12px;font-weight:700;margin-left:4px}.bt-tab[aria-pressed=true] .bt-tab-n{color:inherit}
.bt-panel .card{margin-bottom:14px}.bt-up{color:var(--good)}.bt-down{color:var(--critical)}
.s0{--c:light-dark(#1f66bd,#6aa6ee)}.s1{--c:light-dark(#b4570b,#f0a35e)}.s2{--c:light-dark(#2a7d2a,#7fd67f)}.s3{--c:light-dark(#7a3fb5,#c3a0ee)}.s4{--c:light-dark(#b02a2a,#f09a9a)}
.bt-key{display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--c);margin-right:7px;vertical-align:baseline}
.bt-chart svg{width:100%;height:auto;display:block}.bt-line{fill:none;stroke:var(--c);stroke-width:2.5;stroke-linejoin:round}.bt-dot{fill:var(--c)}.bt-end{fill:var(--c);font-size:12px;font-weight:700}.bt-chart .dash{stroke-dasharray:4 4}
.bt-card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:0 0 10px}
.bt-card>summary{width:auto;color:var(--text);font-size:14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;cursor:pointer;list-style:none}.bt-card>summary::-webkit-details-marker{display:none}
.bt-card>summary::after{content:"▸";color:var(--text3);margin-left:6px}.bt-card[open]>summary::after{content:"▾"}
.bt-name{font-weight:700;font-size:16px}
.bt-card h4{margin:18px 0 8px}
.bt-pills{display:flex;flex-wrap:wrap;gap:6px;margin-left:auto;font-size:13px}.bt-pill{flex:none;padding:3px 10px;border-radius:999px;background:var(--neutral-bg);color:var(--text2);font-variant-numeric:tabular-nums;white-space:nowrap}.bt-pill b{color:var(--text)}
.bt-pill.live{background:var(--warning-bg);color:var(--warning);font-weight:700}.bt-pill.bt-up{background:var(--good-bg)}.bt-pill.bt-down{background:var(--critical-bg)}
.bt-bets{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:10px}
.bt-bet{border:1px solid var(--line);border-left:4px solid var(--line2);border-radius:10px;padding:10px 12px;background:var(--raised)}
.bt-bet.open{border-left-color:var(--warning)}.bt-bet.won{border-left-color:var(--good)}.bt-bet.lost{border-left-color:var(--critical)}
.bt-bet header{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.bt-bet header .badge{margin-left:auto}
.bt-nums{display:flex;flex-wrap:wrap;gap:6px 18px;margin:8px 0;font-variant-numeric:tabular-nums}.bt-nums div{display:flex;flex-direction:column}.bt-nums span{font-size:12px;color:var(--text3)}.bt-nums b{font-size:17px}.bt-nums i{font-style:normal;font-size:12px;color:var(--text3)}
.bt-progress{display:flex;height:6px;border-radius:3px;background:var(--neutral-bg);overflow:hidden;margin:6px 0 2px}.bt-progress .w{background:var(--good)}.bt-progress .l{background:var(--critical)}
.bt-leg-list{list-style:none;margin:6px 0 0;padding:0}.bt-leg{display:flex;align-items:flex-start;gap:8px;padding:6px 0;border-top:1px solid var(--line)}
.bt-mark{flex:none;width:20px;height:20px;border-radius:50%;display:grid;place-items:center;font-size:11px;font-weight:700;background:var(--neutral-bg);color:var(--text3)}
.bt-leg.won .bt-mark{background:var(--good);color:var(--raised)}.bt-leg.lost .bt-mark{background:var(--critical);color:var(--raised)}
.bt-leg-main{flex:1;display:flex;flex-direction:column;min-width:0}.bt-leg-odds{display:flex;flex-direction:column;align-items:flex-end;text-align:right;white-space:nowrap}
.bt-more>summary{width:auto;cursor:pointer;font-weight:600;font-size:14px;margin-top:4px}.bt-why{margin:6px 0 0}
.bt-notes{list-style:none;margin:0;padding:0;font-size:14px}.bt-notes li{margin:2px 0}
.bt-who{white-space:nowrap}.bt-scroll{overflow-x:auto}
@media (max-width:640px){.bt-chart svg{min-width:640px}.bt-board .bt-opt{display:none}.bt-style{display:block}.bt-card .stats{display:grid;grid-template-columns:1fr 1fr;gap:8px}.bt-card .stat{min-width:0;padding:8px 10px}.bt-card .stat-value{font-size:18px}.bt-pills{margin-left:0;flex:1 1 100%;order:3}.bt-card>summary::after{margin-left:auto}.bt-bets{grid-template-columns:1fr}}
`;
