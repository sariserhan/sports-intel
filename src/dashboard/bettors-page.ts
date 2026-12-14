import { legAttrs, liveAttrs } from "./live-scores.js";
import { at } from "./localtime.js";
import { BETTORS, BOOK_LABELS, DEFAULT_SETTINGS, ENOUGH_BETS, GROUPS, SETTING_LIMITS, STYLES, RULES_TEXT, START_BANKROLL, booksUsed, eliminated, stats, type Bettor, type Group, type Ledger, type Ticket } from "./bettors.js";

/**
 * The Simulation tab's paper bettors (bettors.ts): one button per group, and under each a leaderboard,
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

/** The daily run is started at 05:00 UTC by LeagueCred's hourly job and places the bets at about 05:20 UTC. */
export const BET_RUN_UTC = { hour: 5, minute: 20 };
/** How long after its last kickoff a parlay is taken to be settled: results for every sport are in by then. */
const SETTLE_AFTER_MS = 4 * 3_600_000;

/** The first daily betting run strictly after `after`. */
export function nextRun(after: Date) {
  const t = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate(), BET_RUN_UTC.hour, BET_RUN_UTC.minute));
  if (t <= after) t.setUTCDate(t.getUTCDate() + 1);
  return t;
}

/**
 * When a bettor bets next: the next daily run after the latest one that already bet; for a 10- or 30-leg
 * bettor with a parlay running, the first run after its last game is settled (sooner if a leg loses).
 * data-after carries the earliest moment, so the page's script can recount it against the viewer's clock.
 */
export function nextBet(ledger: Ledger, b: Bettor, now = new Date()) {
  if (eliminated(ledger, b.id)) return `<span class="bt-next muted small">No more bets: eliminated</span>`;
  const lastDay = ledger.days.at(-1);
  let after = lastDay ? new Date(`${lastDay}T${String(BET_RUN_UTC.hour).padStart(2, "0")}:${String(BET_RUN_UTC.minute).padStart(2, "0")}:00Z`) : new Date(0);
  let parlay = false;
  if (b.style === "ten" || b.style === "thirty") {
    const running = ledger.tickets.filter((t) => t.bettor === b.id && t.status === "open");
    const last = Math.max(0, ...running.flatMap((t) => t.legs.filter((l) => !l.result).map((l) => Date.parse(l.kickoff))));
    if (running.length) { parlay = true; if (last) after = new Date(Math.max(after.getTime(), last + SETTLE_AFTER_MS)); }
  }
  const when = nextRun(new Date(Math.max(now.getTime(), after.getTime())));
  const tip = parlay
    ? "It holds one parlay at a time: it bets again in the first daily run after this one settles, sooner if a leg loses."
    : "The bettors bet once a day in the daily run, about 05:20 UTC; on a day with nothing that fits its rules it sits out.";
  return `<span class="bt-next muted small" tabindex="0" data-tip="${e(tip)}" data-after="${e(after.toISOString())}"${parlay ? " data-parlay" : ""}>${parlay ? "Next bet after its parlay, by" : "Next bet"} <span class="bt-next-at">${at(when, "dayclock")}</span></span>`;
}

/** Settled bets shown per bettor, newest first; the record keeps them all and the stats count them all. */
export const SHOWN = 30;

const tile = (value: string, label: string, cls = "", tip?: string) => `<div class="stat"${tip ? ` tabindex="0" data-tip="${e(tip)}"` : ""}><div class="stat-value ${cls}">${value}</div><div class="stat-label">${e(label)}</div></div>`;
const playing = (n: number, amount: number) => (n ? `${n} bet${n === 1 ? "" : "s"} in play · ${usd(amount)}` : "No bets in play");

function card(ledger: Ledger, b: Bettor, n: number, now: Date) {
  const s = stats(ledger, b.id);
  const mine = ledger.tickets.filter((t) => t.bettor === b.id).sort((a, c) => c.placed.localeCompare(a.placed) || c.id.localeCompare(a.id));
  const open = mine.filter((t) => t.status === "open");
  const done = mine.filter((t) => t.status !== "open");
  const notes = (ledger.notes[b.id] ?? []).slice(-7).reverse();
  const since = s.total - ledger.start;
  return `<details class="bt-card s${n}"><summary><span class="bt-key"></span><span class="bt-name">${e(b.name)}</span>${nextBet(ledger, b, now)}
      <span class="bt-pills"><span class="bt-pill">Balance <b>${usd(s.cash)}</b></span><span class="bt-pill${s.open ? " live" : ""}">${playing(s.open, s.open ? s.openStake : 0)}</span><span class="bt-pill ${tone(since)}">${signed(since)} since start</span>${s.out ? `<span class="badge critical">Eliminated</span>` : ""}</span></summary>
    <p class="small">${e(STYLES[b.style].plays)}</p>
    <div class="stats">${tile(usd(s.cash), "balance", "", "Free to bet. A bet's stake leaves it when the bet is placed; a win pays its return back in.")}${tile(usd(s.openStake), `in play (${s.open} bet${s.open === 1 ? "" : "s"})`, "", "Stakes on bets still waiting for results.")}${tile(signed(since), "since start", tone(since), "Profit or loss on settled bets: balance plus stakes in play, less the $" + ledger.start + " start.")}${tile(signed(s.expectedProfit), "expected profit", "", "What its settled bets should have made on average, by the engine's chances at the prices it took: stake × (chance × price − 1), added up. The gap to its real profit is luck until it has about " + ENOUGH_BETS + " settled bets.")}${tile(s.roi === null ? "–" : `${s.roi >= 0 ? "+" : ""}${(s.roi * 100).toFixed(1)}%`, "return on staked")}${tile(`${s.won} of ${s.settled}`, "bets won", "", `By the engine's chances it expected to win ${s.expected} of them.`)}${tile(usd(s.low), "lowest balance", s.low < ledger.start ? "bt-down" : "")}${tile(usd(s.high), "highest balance", s.high > ledger.start ? "bt-up" : "")}${tile(signed(s.best), "biggest win", s.best > 0 ? "bt-up" : "")}</div>
    ${moneyChart([{ name: b.name, n, points: ledger.history[b.id] ?? [] }], `${b.name}'s balance by day`)}
    ${notes.length ? `<h4>Its decisions</h4><ul class="bt-notes">${notes.map(([d, text]) => `<li><span class="muted small">${e(new Date(`${d}T12:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }))}</span> ${e(text)}</li>`).join("")}</ul>` : ""}
    <h4>In play ${open.length ? `<span class="muted small">${open.length}</span>` : ""}</h4>${open.length ? `<div class="bt-bets">${open.map(betCard).join("")}</div>` : `<p class="muted small">No bets waiting for results.</p>`}
    <h4>Settled ${done.length ? `<span class="muted small">${done.length}${done.length > SHOWN ? `, the latest ${SHOWN} shown` : ""}</span>` : ""}</h4>${done.length ? `<div class="bt-bets">${done.slice(0, SHOWN).map(betCard).join("")}</div>` : `<p class="muted small">None yet.</p>`}
  </details>`;
}

function panel(ledger: Ledger, group: Group, now: Date) {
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
    ${rows.map(({ b, n, s }, i) => `<tr><td class="n">${i + 1}</td><td><span class="bt-who"><span class="bt-key s${n}"></span><b>${e(b.name)}</b></span>${s.out ? ` <span class="badge critical">Eliminated</span>` : ""}<div>${nextBet(ledger, b, now)}</div></td><td class="n"><b>${usd(s.cash)}</b></td><td class="n">${s.open ? `${usd(s.openStake)}<div class="muted small">${s.open} bet${s.open === 1 ? "" : "s"}</div>` : `<span class="muted">–</span>`}</td><td class="n ${tone(s.total - ledger.start)}">${signed(s.total - ledger.start)}</td><td class="n">${s.won} of ${s.settled}</td><td class="n bt-opt">${s.roi === null ? "–" : `${s.roi >= 0 ? "+" : ""}${(s.roi * 100).toFixed(1)}%`}</td></tr>`).join("")}
  </tbody></table></div>
  ${luck}${books}
  ${moneyChart(mine.map((b, n) => ({ name: b.name, n, points: ledger.history[b.id] ?? [] })), `${g.title} bettors' balance by day`)}</div>
  ${mine.map((b, n) => card(ledger, b, n, now)).join("")}`;
}

/** Finished bets listed under All bets, newest first; each bettor's card and the record keep the rest. */
export const ALL_FINISHED_SHOWN = 200;

export type Phase = "waiting" | "play" | "won" | "lost" | "void";
const PHASES: ReadonlyArray<[Phase, string]> = [["waiting", "Not started"], ["play", "In play"], ["won", "Won"], ["lost", "Lost"], ["void", "Void"]];

/** Not started until its first game kicks off, in play until it settles, then won, lost or void. The page's script re-checks the first two against the clock. */
export function phaseOf(t: Ticket, now = new Date()): Phase {
  if (t.status !== "open") return t.status;
  return t.legs.some((l) => l.result || new Date(l.kickoff) <= now) ? "play" : "waiting";
}

/** One bet as a row that opens to its legs, for All bets. */
function betRow(t: Ticket, who: Bettor | undefined, now: Date, fresh: boolean) {
  const phase = phaseOf(t, now);
  const [cls, label] = phase === "waiting" ? ["neutral", "Not started"] : RESULT[t.status];
  const won = t.legs.filter((l) => l.result === "won").length;
  const lost = t.legs.filter((l) => l.result === "lost").length;
  const back = t.status === "open" ? Math.round(t.stake * t.price * 100) / 100 : t.payout ?? 0;
  const profit = back - t.stake;
  const first = t.legs.map((l) => l.kickoff).sort()[0] ?? t.placed;
  const group = GROUPS.find((g) => g.key === who?.group)?.title ?? "";
  const n = who ? BETTORS.filter((b) => b.group === who.group).indexOf(who) : 0;
  const what = t.legs.length === 1 ? e(t.legs[0]!.t) : `${kind(t.legs.length)}${won || lost ? ` · ${won} won${lost ? `, ${lost} lost` : ""} of ${t.legs.length}` : ""}`;
  return `<details class="bt-row ${t.status}" data-phase="${phase}" data-bettor="${e(t.bettor)}" data-group="${e(who?.group ?? "")}" data-first="${e(first)}" data-placed="${e(t.placed)}"${fresh ? " data-new" : ""}${t.status === "open" ? " data-ticket" : ""}>
    <summary><span class="badge ${cls}"${t.status === "open" ? " data-ticket-out" : ""}>${label}</span>
      <span class="bt-row-who"><span><span class="bt-key s${n}"></span><b>${e(who?.name ?? t.bettor)}</b>${fresh ? ` <span class="badge bt-new">New</span>` : ""}</span><span class="muted small">${e(group)} · placed ${day(t.placed)}</span></span>
      <span class="bt-row-what">${what}<span class="muted small">${t.status === "open" ? `first game ${day(first)}` : `settled ${day(t.settled ?? t.placed)}`}</span></span>
      <span class="bt-row-n"><span class="muted small">Stake</span><b>${usd(t.stake)}</b></span>
      <span class="bt-row-n"><span class="muted small">Price</span><b>${t.price.toFixed(2)}</b></span>
      <span class="bt-row-n"><span class="muted small">${t.status === "open" ? "Pays" : "Profit"}</span><b class="${t.status === "open" ? "" : tone(profit)}">${t.status === "open" ? usd(back) : signed(profit)}</b></span>
    </summary>
    <ol class="bt-leg-list">${t.legs.map(legRow).join("")}</ol>
    <p class="muted small bt-why">Chance ${pc(t.chance)} · Why: ${e(t.why)}</p>
  </details>`;
}

/** Every bettor's bets in one list, filtered by bettor (or a sport's bettors) and by where the bet stands. */
function allBets(ledger: Ledger, now = new Date()) {
  const byId = new Map(BETTORS.map((b) => [b.id, b]));
  const first = (t: Ticket) => t.legs.map((l) => l.kickoff).sort()[0] ?? t.placed;
  const open = ledger.tickets.filter((t) => t.status === "open");
  const playing = open.filter((t) => phaseOf(t, now) === "play").sort((a, c) => first(a).localeCompare(first(c)));
  const waiting = open.filter((t) => phaseOf(t, now) === "waiting").sort((a, c) => first(a).localeCompare(first(c)));
  const done = ledger.tickets.filter((t) => t.status !== "open").sort((a, c) => (c.settled ?? c.placed).localeCompare(a.settled ?? a.placed) || c.id.localeCompare(a.id));
  const shown = done.slice(0, ALL_FINISHED_SHOWN);
  const listed = [...playing, ...waiting, ...shown];
  // The bets of the latest daily run are marked New (the bettors bet once a day).
  const latest = ledger.tickets.map((t) => t.placed.slice(0, 10)).sort().at(-1) ?? "";
  const fresh = (t: Ticket) => t.placed.slice(0, 10) === latest;
  const count = (phase: Phase) => listed.filter((t) => phaseOf(t, now) === phase).length;
  const chip = (key: string, text: string, n: number) => `<button type="button" class="sport-tab bt-filter" data-phase="${key}" aria-pressed="${key === "all"}">${text} <span class="bt-tab-n" data-count="${key}">${n}</span></button>`;
  const who = `<label class="bt-pick">Bettor <select class="bt-who-pick"><option value="">Every bettor</option>${GROUPS.map((g) => `<optgroup label="${e(g.title)}"><option value="group:${g.key}">All ${e(g.title)} bettors</option>${BETTORS.filter((b) => b.group === g.key).map((b) => `<option value="${e(b.id)}">${e(b.name)}</option>`).join("")}</optgroup>`).join("")}</select></label>`;
  const staked = open.reduce((a, t) => a + t.stake, 0);
  const net = done.reduce((a, t) => a + (t.payout ?? 0) - t.stake, 0);
  return `<div class="card bt-all"><h3>All bets <span class="muted small">${ledger.tickets.length} bet${ledger.tickets.length === 1 ? "" : "s"} by every bettor: ${usd(staked)} in play, ${signed(net)} on finished bets</span></h3>
    <div class="bt-all-filters">${who}<label class="bt-pick">Order <select class="bt-order"><option value="stand">In play first</option><option value="placed">Newest placed first</option></select></label><div class="sport-tabs" role="group" aria-label="Where the bet stands">${chip("all", "All", listed.length)}${chip("new", "New", listed.filter(fresh).length)}${PHASES.filter(([k]) => k !== "void" || count("void")).map(([k, text]) => chip(k, text, count(k))).join("")}</div></div>
    <div class="bt-rows">${listed.map((t) => betRow(t, byId.get(t.bettor), now, fresh(t))).join("") || `<p class="muted small">No bets yet.</p>`}</div>
    <p class="muted small bt-none" hidden>No bets match.</p>
    <p class="muted small">The bettors place their bets once a day, in the daily run (about 05:20 UTC); the latest run's are marked New.</p>
    ${done.length > ALL_FINISHED_SHOWN ? `<p class="muted small">The latest ${ALL_FINISHED_SHOWN} of ${done.length} finished bets are listed; each bettor's record keeps them all.</p>` : ""}
  </div>`;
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

export function renderBettors(ledger: Ledger | null, settingsAction: string | null = null, now = new Date()) {
  const intro = `<p class="intro"><span>Paper money only. Each bettor started with $${START_BANKROLL} and bets once a day at <b>BetMGM's price where BetMGM has one</b> (the Premier League, LaLiga, Serie A, Bundesliga and Ligue 1, and the American games the free price feed covered that day), and otherwise at the next US book that does: DraftKings, FanDuel, BetRivers or theScore Bet. Each leg says whose price it took. Each decides its own bets and stakes by fixed rules, may sit a day out, and tries to end with as much as it can without going broke; each bet is at least the minimum stake and pays at least the minimum payout below, and one that cannot afford the minimum stake is eliminated. Its chance of each leg is the engine's. Nearly every bet loses a few per cent on average to the bookmaker's margin, so small stakes are how a bettor lasts.</span></p><p class="notice"><b>Since 13 December:</b> ${e(RULES_TEXT)} Bets placed before then followed the earlier rules.</p>`;
  if (!ledger || !ledger.started) return `<h2>Paper bettors</h2>${intro}${rulesCard(ledger, settingsAction)}<p class="muted">The bettors place their first bets in the next daily run. Their record, charts and statistics start here then.</p>`;
  return `<h2>Paper bettors <span class="muted small">since ${at(ledger.started, "full")}</span></h2>${intro}${rulesCard(ledger, settingsAction)}
    <div class="sport-tabs bt-tabs" role="group" aria-label="Bettors"><button type="button" class="sport-tab bt-tab" data-group="all" aria-pressed="true">All bets <span class="bt-tab-n">${ledger.tickets.filter((t) => t.status === "open").length} open</span></button>${GROUPS.map((g) => {
      const all = BETTORS.filter((b) => b.group === g.key).reduce((a, b) => a + stats(ledger, b.id).total, 0);
      const start = BETTORS.filter((b) => b.group === g.key).length * ledger.start;
      return `<button type="button" class="sport-tab bt-tab" data-group="${g.key}" aria-pressed="false">${e(g.title)} <span class="bt-tab-n ${tone(all - start)}">${signed(all - start)}</span></button>`;
    }).join("")}</div>
    <section class="bt-panel" data-group="all">${allBets(ledger, now)}</section>
    ${GROUPS.map((g) => `<section class="bt-panel" data-group="${g.key}" hidden>${panel(ledger, g.key, now)}</section>`).join("")}`;
}

/** Opens one group's panel; the choice is kept on the device. */
export const BETTORS_SCRIPT = `
{const tabs=[...document.querySelectorAll(".bt-tab")];const open=(id)=>{tabs.forEach((t)=>t.setAttribute("aria-pressed",String(t.dataset.group===id)));document.querySelectorAll(".bt-panel").forEach((p)=>{p.hidden=p.dataset.group!==id});try{localStorage.setItem("bettors",id)}catch{}};
tabs.forEach((t)=>t.addEventListener("click",()=>open(t.dataset.group)));let was=null;try{was=localStorage.getItem("bettors")}catch{}if(was&&tabs.some((t)=>t.dataset.group===was))open(was);}
{const next=(after)=>{const a=new Date(Math.max(Date.now(),Date.parse(after)||0));const t=new Date(Date.UTC(a.getUTCFullYear(),a.getUTCMonth(),a.getUTCDate(),${BET_RUN_UTC.hour},${BET_RUN_UTC.minute}));if(t<=a)t.setUTCDate(t.getUTCDate()+1);return t};
  const day=(d)=>{const k=(x)=>new Date(x.getFullYear(),x.getMonth(),x.getDate()).getTime();const diff=Math.round((k(d)-k(new Date()))/864e5);return diff===0?"today":diff===1?"tomorrow":d.toLocaleDateString("en-GB",{weekday:"long"})};
  const tick=()=>{const now=new Date();const run=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate(),${BET_RUN_UTC.hour},${BET_RUN_UTC.minute}));
    for(const el of document.querySelectorAll(".bt-next[data-after]")){const out=el.querySelector(".bt-next-at");if(!out)continue;
      // Today's run is late or still going and has not bet yet: say so rather than "tomorrow".
      if(Date.parse(el.dataset.after)<run.getTime()&&now>=run&&now-run<90*6e4){out.textContent="in today's run, under way now";continue}
      const t=next(el.dataset.after);out.textContent=day(t)+" about "+t.toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"})}};tick();setInterval(tick,60000);}
{const all=document.querySelector(".bt-all");if(all){const rows=[...all.querySelectorAll(".bt-row")];const chips=[...all.querySelectorAll(".bt-filter")];const pick=all.querySelector(".bt-who-pick");const order=all.querySelector(".bt-order");const list=all.querySelector(".bt-rows");
  const phase=(r)=>{if(r.dataset.phase==="waiting"&&new Date(r.dataset.first)<=new Date()){r.dataset.phase="play";const b=r.querySelector("[data-ticket-out]");if(b&&b.textContent==="Not started"){b.className="badge warning";b.textContent="In play"}}return r.dataset.phase};
  const mine=(r,w)=>!w||(w.startsWith("group:")?r.dataset.group===w.slice(6):r.dataset.bettor===w);
  const arrange=()=>{const by=order.value==="placed"?[...rows].sort((a,b)=>b.dataset.placed.localeCompare(a.dataset.placed)):rows;by.forEach((r)=>list.appendChild(r))};
  let k="all";const show=()=>{const w=pick.value;chips.forEach((c)=>c.setAttribute("aria-pressed",String(c.dataset.phase===k)));const n={all:0,new:0,waiting:0,play:0,won:0,lost:0,void:0};let seen=0;
    rows.forEach((r)=>{const p=phase(r);const m=mine(r,w);if(m){n.all++;n[p]++;if(r.hasAttribute("data-new"))n.new++}const on=m&&(k==="all"||(k==="new"?r.hasAttribute("data-new"):p===k));r.hidden=!on;if(on)seen++});
    for(const c of all.querySelectorAll("[data-count]"))c.textContent=n[c.dataset.count];all.querySelector(".bt-none").hidden=seen>0||!rows.length;
    try{localStorage.setItem("bettors-filter",JSON.stringify({k,w,o:order.value}))}catch{}};
  chips.forEach((c)=>c.addEventListener("click",()=>{k=c.dataset.phase;show()}));pick.addEventListener("change",show);order.addEventListener("change",()=>{arrange();show()});
  try{const was=JSON.parse(localStorage.getItem("bettors-filter")||"{}");if(chips.some((c)=>c.dataset.phase===was.k))k=was.k;if([...pick.options].some((o)=>o.value===was.w))pick.value=was.w;if(was.o==="placed")order.value="placed"}catch{}
  arrange();show();setInterval(show,60000);}}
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
.bt-name{font-weight:700;font-size:16px}.bt-next{font-weight:500;white-space:nowrap}.bt-board .bt-next{display:inline-block;margin-top:2px}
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
.bt-all-filters{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin:4px 0 10px}.bt-all .sport-tabs{margin:0}
.bt-pick{display:flex;gap:6px;align-items:center;font-size:13px;font-weight:600;color:var(--text2)}.bt-pick select{padding:6px 8px;border:1px solid var(--line2);border-radius:8px;background:var(--surface);color:var(--text);font-size:14px;max-width:240px}.bt-rows{display:grid;gap:6px}
.bt-row{border:1px solid var(--line);border-left:4px solid var(--line2);border-radius:10px;background:var(--raised);padding:0 12px}
.bt-row[data-phase=play]{border-left-color:var(--warning)}.bt-row.won{border-left-color:var(--good)}.bt-row.lost{border-left-color:var(--critical)}
.bt-row>summary{width:auto;display:grid;grid-template-columns:110px minmax(150px,1.2fr) minmax(160px,2fr) repeat(3,minmax(64px,auto));gap:4px 14px;align-items:center;padding:9px 0;cursor:pointer;list-style:none;color:var(--text);font-size:14px}
.bt-row>summary::-webkit-details-marker{display:none}.bt-row>summary .badge{justify-self:start}
.bt-row-who,.bt-row-what,.bt-row-n{display:flex;flex-direction:column;min-width:0}.bt-new{font-size:11px;padding:1px 6px;vertical-align:1px;background:var(--good-bg);color:var(--good)}.bt-row-who b{white-space:nowrap}.bt-row-n{text-align:right;font-variant-numeric:tabular-nums}.bt-row[open]{padding-bottom:8px}
@media (max-width:640px){.bt-row>summary{grid-template-columns:1fr 1fr 1fr}.bt-row>summary .badge{grid-column:1/-1}.bt-row-who,.bt-row-what{grid-column:1/-1}.bt-row-n{text-align:left}}
@media (max-width:640px){.bt-chart svg{min-width:640px}.bt-board .bt-opt{display:none}.bt-style{display:block}.bt-card .stats{display:grid;grid-template-columns:1fr 1fr;gap:8px}.bt-card .stat{min-width:0;padding:8px 10px}.bt-card .stat-value{font-size:18px}.bt-pills{margin-left:0;flex:1 1 100%;order:3}.bt-card>summary::after{margin-left:auto}.bt-bets{grid-template-columns:1fr}}
`;
