// The Build a slip tab, run in the reader's browser. The page is a saved snapshot with no server
// behind it, so the engine's judgement of a hand-picked slip is computed here from what
// research/weekly.py wrote: every leg's price, the price's chance without margin, the chance the
// engine uses after calibration, whether its market may go on a slip, the side's hold-backs, and
// how legs priced like it did in the last two seasons. Nothing here changes a chance; it only
// combines the builder's numbers, with the same rules (slip.py, weekly.py).
//
// SLIP_ENGINE is pure and is unit-tested (tests/unit/builder.test.ts); the block after it draws
// the tab and only runs in a browser that has the tab's data on the page.

const SLIP_ENGINE = (() => {
  const SPORT = { soccer: "football", basketball: "basketball", hockey: "ice hockey", football: "American football", baseball: "baseball" };
  const MARKET = { winner: "winners", double_chance: "double-chance picks", handicap: "handicap picks", total: "totals" };
  const pct = (x) => `${Math.round(x * 100)}%`;
  const exact = (x) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
  const prod = (xs) => xs.reduce((a, b) => a * b, 1);
  const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
  const poss = (name) => name + (name.endsWith("s") ? "'" : "'s");
  const days = (x) => (x >= 7 ? "7+ days" : `${Math.round(x)} day${Math.round(x) === 1 ? "" : "s"}`);

  /** A leg's identity on the page: game, market, side and line. */
  const key = (g, l) => `${g.id}|${l.m}|${l.s}|${l.l}`;
  const backs = (l) => (l.s === "home" || l.s === "away" ? l.s : "total");
  const heldFor = (g, l) => (g.hold && g.hold[backs(l)]) || [];

  /** Why the engine would not put this leg on a slip. Hard reasons are its own rules; soft ones are thresholds. */
  function problems(g, l, rules) {
    const out = [];
    if (!l.u) out.push({ kind: "market", hard: true, text: `its market is not used on slips${l.n ? `: ${l.n}` : ""}` });
    const held = heldFor(g, l);
    if (held.length) out.push({ kind: "held", hard: true, text: `held back: ${held.join("; ")}` });
    if (l.c < 0.5) out.push({ kind: "outsider", hard: true, text: `the engine gives it ${pct(l.c)}, so it is more likely to lose than win` });
    else if (l.c < rules.min_leg) out.push({ kind: "low", hard: false, text: `its ${pct(l.c)} chance is under the engine's ${pct(rules.min_leg)} floor` });
    if (l.p < (rules.min_price || 0)) out.push({ kind: "filler", hard: false, text: `at ${l.p.toFixed(2)} it adds almost nothing to the payout for the risk it adds` });
    return out;
  }
  const passes = (g, l, rules) => problems(g, l, rules).length === 0;

  /** P(exactly k legs win) for k = 0..n, legs independent. */
  function distribution(chances) {
    let d = [1];
    for (const p of chances) {
      const next = new Array(d.length + 1).fill(0);
      d.forEach((v, k) => { next[k] += v * (1 - p); next[k + 1] += v * p; });
      d = next;
    }
    return d;
  }

  /** The history row for legs of this sport and market priced like this one (only kept from 50%). */
  function band(history, sport, market, chance) {
    if (chance < 0.5) return null;
    const rows = history[`${sport}/${market}`] || [];
    return rows.find((r) => chance >= r.from - 1e-9 && (chance < r.to - 1e-9 || r.to >= 1)) || null;
  }

  /** slip.best_of: the n legs reaching the target with the highest product of chances, one per game, at most cap per competition. */
  function bestOf(cands, n, target, cap) {
    const scored = cands.map((x) => ({ x, lc: Math.log(x.l.c), lp: Math.log(x.l.p) }));
    const pick = (lam) => {
      const ranked = scored.slice().sort((a, b) => (b.lc + lam * b.lp) - (a.lc + lam * a.lp));
      const chosen = []; const per = {}; const games = new Set();
      for (const { x } of ranked) {
        if (games.has(x.g.id) || (cap && (per[x.g.competition] || 0) >= cap)) continue;
        chosen.push(x); per[x.g.competition] = (per[x.g.competition] || 0) + 1; games.add(x.g.id);
        if (chosen.length === n) return chosen;
      }
      return null;
    };
    const price = (s) => prod(s.map((x) => x.l.p));
    const top = pick(1e6);
    if (!top || price(top) < target) return null;
    const first = pick(0);
    if (price(first) >= target) return first;
    let lo = 0, hi = 1e6;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2; const s = pick(mid);
      if (s && price(s) >= target) hi = mid; else lo = mid;
    }
    return pick(hi);
  }

  /** The engine's own slip paying at least the target: the highest chance over every size up to maxLegs. */
  function bestFor(cands, target, cap, maxLegs) {
    let best = null;
    for (let n = 1; n <= maxLegs; n++) {
      const s = bestOf(cands, n, target, cap);
      if (s && (!best || prod(s.map((x) => x.l.c)) > best.chance)) best = { picks: s, chance: prod(s.map((x) => x.l.c)), price: prod(s.map((x) => x.l.p)) };
    }
    return best;
  }

  function handicapWords(side, line) {
    const whole = Number.isInteger(line);
    if (line < 0) return `${side} must win by more than ${-line}${whole ? `; winning by exactly ${-line} returns the stake.` : "."}`;
    return `${side} cover unless they lose by more than ${line}${whole ? `; losing by exactly ${line} returns the stake.` : "."}`;
  }

  /** explain.py for any leg: the price paragraph and the checks paragraph. */
  function reasons(g, l, history) {
    const team = { home: g.home, away: g.away };
    const s = [`The bookmakers price ${l.m === "total" ? l.t.toLowerCase() : l.t} at ${l.p.toFixed(2)}, which is a ${pct(l.f)} chance once their margin is taken out.`];
    if (l.m === "handicap" && l.l !== null) s.push(handicapWords(team[l.s], l.l));
    if (l.m === "double_chance") s.push(`It wins if ${team[l.s]} win or draw.`);
    const b = band(history, g.sport, l.m, l.f);
    const what = `${SPORT[g.sport] || g.sport} ${MARKET[l.m] || l.m}`;
    if (b) s.push(`In the last two seasons, ${what} priced between ${pct(b.from)} and ${pct(b.to)} won ${pct(b.won)} of ${b.n.toLocaleString("en-GB")} times.`);
    else if (l.f < 0.5) s.push("The engine's history only covers legs at 50% or more, the side it would ever pick; this leg is the outsider.");
    if (Math.round(l.c * 100) < Math.round(l.f * 100)) s.push(`Legs of this market have won a little less often than priced overall, so the engine lowers the chance to ${pct(l.c)}.`);
    else s.push(`The engine uses ${pct(l.c)}.`);
    const opening = g.open || {};
    const was = l.m === "winner" ? opening[{ home: "H", away: "A" }[l.s]] : null;
    if (was) {
      if (was - l.p >= 0.03) s.push(`The price has shortened from ${was.toFixed(2)} when the market opened, so money has come in on this side.`);
      else if (l.p - was >= 0.03) s.push(`The price has drifted from ${was.toFixed(2)} at the open, so the market has cooled on this side a little.`);
      else s.push(`The price has hardly moved since the market opened (${was.toFixed(2)}).`);
    }
    const c = [];
    const rank = g.rank || {};
    if (rank.home && rank.away) c.push(`${g.home} are ${ordinal(rank.home)} and ${g.away} ${ordinal(rank.away)} of ${rank.of}.`);
    const form = g.form || {};
    const parts = [["home", g.home], ["away", g.away]].filter(([v]) => form[v]).map(([v, n]) => `${poss(n)} last five: ${form[v].split("").join(" ")}`);
    if (parts.length) c.push(`${parts.join("; ")} (oldest first).`);
    const rest = g.rest_days;
    if (rest && (g.sport === "basketball" || g.sport === "hockey")) {
      const tired = [["home", g.home], ["away", g.away]].filter(([v]) => rest[v] != null && rest[v] <= 1.2).map(([, n]) => n);
      c.push(tired.length ? `${tired.join(" and ")} play on the second night of a back-to-back.` : `Rest since their last game: ${g.home} ${days(rest.home ?? 7)}, ${g.away} ${days(rest.away ?? 7)}.`);
    }
    const out = g.key_out || {};
    for (const [v, n] of [["home", g.home], ["away", g.away]]) if (out[v] && out[v].length) c.push(`${n} are missing ${out[v].join(", ")}.`);
    const held = heldFor(g, l);
    if (held.length) c.push(`The engine holds it back: ${held.join("; ")}.`);
    else if (l.m === "total") c.push("A total backs neither side, so the form checks do not apply.");
    else {
      const mine = team[l.s]; const theirs = l.s === "home" ? g.away : g.home;
      c.push(`No check holds it back: ${mine} are not cold or on a losing run, and ${theirs} are not on a winning run.`);
    }
    if (g.can_go_to_extra_time && (l.m === "winner" || l.m === "double_chance")) c.push("This tie can go to extra time, but the pick settles on the score after 90 minutes.");
    if (!l.u && l.n) c.push(`Its market is not used on slips: ${l.n}.`);
    return [s.join(" "), c.join(" ")].filter(Boolean);
  }

  /** The leg that passed every check, from a game not on the slip, paying about as much, with the best chance. */
  function swapFor(leg, pool, taken) {
    let best = null;
    for (const x of pool) {
      if (taken.has(x.g.id) || x.l.p < leg.l.p * 0.85 || x.l.c <= leg.l.c + 0.01) continue;
      const score = Math.log(x.l.c) + Math.log(x.l.p) * 0.5;
      if (!best || score > best.score) best = { x, score };
    }
    return best ? best.x : null;
  }

  /**
   * The engine's opinion of a hand-built slip. picks: [{g, l, key}] from the page's board.
   * ctx: { rules, history, now (ms), cands (legs that passed every check), cap, maxLegs, record (by_band tallies or null) }.
   */
  function evaluate(picks, ctx) {
    const { rules, history, now } = ctx;
    const n = picks.length;
    if (!n) return null;
    const price = prod(picks.map((x) => x.l.p));
    const chance = prod(picks.map((x) => x.l.c));
    const fair = prod(picks.map((x) => x.l.f));
    const dist = distribution(picks.map((x) => x.l.c));
    const legs = picks.map((x) => ({
      ...x, problems: problems(x.g, x.l, rules), started: Date.parse(x.g.kickoff) <= now,
      band: band(history, x.g.sport, x.l.m, x.l.f), without: { chance: chance / x.l.c, price: price / x.l.p }, reasons: reasons(x.g, x.l, history),
    }));
    const pool = ctx.cands.filter((x) => Date.parse(x.g.kickoff) > now);
    const taken = new Set(picks.map((x) => x.g.id));
    const weakest = legs.reduce((a, b) => (b.l.c < a.l.c ? b : a));
    for (const leg of [...legs].sort((a, b) => a.l.c - b.l.c)) {
      if (leg.started || (!leg.problems.length && leg !== weakest)) continue;
      const swap = swapFor(leg, pool, taken);
      if (!swap) continue;
      taken.add(swap.g.id);
      leg.swap = { ...swap, chance: (chance / leg.l.c) * swap.l.c, price: (price / leg.l.p) * swap.l.p };
    }
    const per = {};
    for (const x of picks) per[x.g.competition] = (per[x.g.competition] || 0) + 1;
    const crowded = Object.entries(per).filter(([, k]) => k > rules.cap_mix);
    const engine = price >= 1.01 ? bestFor(pool, price, rules.cap_mix, rules.max_legs) : null;
    const ratio = engine ? chance / engine.chance : null;
    const started = legs.filter((x) => x.started);
    const hard = legs.filter((x) => x.problems.some((p) => p.hard));
    const soft = legs.filter((x) => x.problems.length && !x.problems.some((p) => p.hard));
    const level = started.length || hard.length >= 2 || (ratio !== null && ratio < 0.5) || chance < 0.005 ? "avoid"
      : hard.length || soft.length || crowded.length || (ratio !== null && ratio < 0.85) ? "change" : "play";
    const headline = started.length ? `${started.length === 1 ? "A game has" : `${started.length} games have`} already started`
      : { play: "The engine would play this slip as it is", change: "Playable, but the engine would change it", avoid: "The engine would not play this slip" }[level];

    const say = [];
    const oneIn = chance >= 0.5 ? `${pct(chance)} of the time` : `about 1 time in ${Math.round(1 / chance)}`;
    say.push(`Your ${n} leg${n === 1 ? "" : "s"} pay ${price.toFixed(2)}× and the engine gives ${n === 1 ? "it" : "all of them together"} a ${exact(chance)} chance, ${oneIn}. `
      + `On average a slip like this returns ${(chance * price).toFixed(2)} per 1 staked: the bookmakers' margin, paid on every leg, takes about ${pct(Math.max(0, 1 - fair * price))} before the engine's own adjustments.`);
    if (started.length) say.push(`${started.map((x) => x.l.t).join(", ")} ${started.length === 1 ? "has" : "have"} kicked off since this page was built, so the slip cannot be placed as it is.`);
    if (hard.length || soft.length) {
      const list = [...hard, ...soft].map((x) => `${x.l.t} (${x.problems.map((p) => p.text).join("; ")})`);
      say.push(`${list.length === 1 ? "One leg" : `${list.length} legs`} would not make the engine's list: ${list.join("; ")}.`);
    } else say.push("Every leg passed every check the engine runs: its market held up in history, nothing holds the backed side back, and each chance and price clears the floors.");
    if (crowded.length) say.push(`${crowded.map(([c, k]) => `${k} legs come from ${ctx.name ? ctx.name(c) : c}`).join(" and ")}; the engine keeps at most ${rules.cap_mix} per competition, so one bad day in one league cannot sink the whole slip.`);
    if (engine) {
      if (ratio >= 0.97 && (hard.length || soft.length)) say.push(`On chance alone this is level with the engine's best slip at ${price.toFixed(2)}× (${exact(engine.chance)}), but the engine trusts its own list more: the checks your other legs failed look for risks the price does not show.`);
      else if (ratio >= 0.97) say.push(`At ${price.toFixed(2)}×, the best slip the engine can build from this week's list has a ${exact(engine.chance)} chance; yours is as good as it gets for this payout.`);
      else say.push(`For the same payout of ${price.toFixed(2)}× or more, the engine's best slip from this week's list has a ${exact(engine.chance)} chance with ${engine.picks.length} legs, ${(engine.chance / chance).toFixed(1)} times yours.`);
    } else if (price >= 1.01) say.push(`No slip of up to ${rules.max_legs} legs from the engine's list reaches ${price.toFixed(2)}×, so it has nothing to compare at this price.`);
    if (n > 1) {
      const swapped = legs.filter((x) => x.swap);
      if (weakest.swap) say.push(`The weakest leg is ${weakest.l.t} at ${pct(weakest.l.c)}. ${weakest.swap.l.t} (${pct(weakest.swap.l.c)} at ${weakest.swap.l.p.toFixed(2)}) would lift the slip's chance to ${exact(weakest.swap.chance)} at ${weakest.swap.price.toFixed(2)}×.`);
      else say.push(`The weakest leg is ${weakest.l.t} at ${pct(weakest.l.c)}. Dropping it lifts the chance to ${exact(weakest.without.chance)} and the payout falls to ${weakest.without.price.toFixed(2)}×.`);
      if (swapped.length > 1) say.push(`${swapped.length} swaps are suggested below; together they keep the payout close and raise the chance.`);
      const mostLikely = dist.indexOf(Math.max(...dist));
      say.push(`Most likely ${mostLikely} of the ${n} legs win. The chance of losing on exactly one leg is ${exact(dist[n - 1])}, about ${(dist[n - 1] / chance).toFixed(1)} times the chance of winning, which is why long slips feel close so often.`);
    }
    return { n, price, chance, fair, expected: chance * price, margin: Math.max(0, 1 - fair * price), dist, legs, engine, ratio, level, headline, say, per, crowded };
  }

  return { key, problems, passes, distribution, band, bestOf, bestFor, reasons, evaluate };
})();

if (typeof document === "object" && document.getElementById("bs-data")) (() => {
  const D = JSON.parse(document.getElementById("bs-data").textContent);
  const E = SLIP_ENGINE;
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (m) => `&#${m.charCodeAt(0)};`);
  const pct = (x) => `${Math.round(x * 100)}%`;
  const exact = (x) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
  const times = (x) => `${x >= 100 ? x.toFixed(0) : x.toFixed(x >= 10 ? 1 : 2)}×`;
  const clock = (iso) => iso.slice(11, 16);
  const dayOf = (iso) => iso.slice(0, 10);
  const dayName = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const shortDay = (iso) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const name = (code) => D.names[code] || code;
  const sportName = (s) => D.sports[s] || s;
  const MARKETS = [["winner", "Winner"], ["double_chance", "Double chance"], ["handicap", "Handicap"], ["total", "Total"]];
  const marketName = Object.fromEntries(MARKETS);
  const rules = D.rules;
  const now = () => Date.now();

  const byKey = new Map();
  for (const g of D.board.games) for (const l of g.legs) byKey.set(E.key(g, l), { g, l, key: E.key(g, l) });
  const cands = [...byKey.values()].filter((x) => E.passes(x.g, x.l, rules));
  const state = { sport: "all", day: "", comp: "", q: "", only: false };
  let slip = [];
  let note = "";
  let evaluated = null;
  try { slip = (JSON.parse(localStorage.getItem("bs-slip") || "[]") || []).filter((k) => byKey.has(k)); } catch { slip = []; }
  const save = () => { try { localStorage.setItem("bs-slip", JSON.stringify(slip)); } catch {} };

  const started = (g) => Date.parse(g.kickoff) <= now();
  const status = (x) => (E.passes(x.g, x.l, rules) ? "ok" : (x.g.hold?.[x.l.s === "home" || x.l.s === "away" ? x.l.s : "total"] || []).length ? "held" : "off");
  const tipOf = (x) => {
    const p = E.problems(x.g, x.l, rules);
    return `${x.l.t} at ${x.l.p.toFixed(2)}: ${pct(x.l.c)} chance${p.length ? `. Not on the engine's list: ${p.map((q) => q.text).join("; ")}` : ". Passed every check"}`;
  };

  function toggle(k) {
    const x = byKey.get(k);
    if (!x) return;
    note = "";
    if (slip.includes(k)) slip = slip.filter((s) => s !== k);
    else {
      const same = slip.find((s) => byKey.get(s).g.id === x.g.id);
      if (same) { slip = slip.filter((s) => s !== same); note = `Swapped ${byKey.get(same).l.t} for ${x.l.t}: one leg per game, because two legs of one game win or lose together.`; }
      slip.push(k);
    }
    order(); save(); drawSlip(); syncButtons();
    if (evaluated) $("bs-stale").hidden = false;
  }

  function filtered() {
    const q = state.q.trim().toLowerCase();
    return D.board.games.filter((g) => !started(g) && (state.sport === "all" || g.sport === state.sport) && (!state.day || dayOf(g.kickoff) === state.day)
      && (!state.comp || g.competition === state.comp)
      && (!q || `${g.home} ${g.away} ${name(g.competition)}`.toLowerCase().includes(q))
      && (!state.only || g.legs.some((l) => E.passes(g, l, rules))));
  }

  function gameCard(g) {
    const off = started(g);
    const groups = MARKETS.map(([m, label]) => {
      const legs = g.legs.filter((l) => l.m === m && (!state.only || E.passes(g, l, rules)));
      if (!legs.length) return "";
      return `<div class="bs-mkt"><span class="mkt">${label}</span><div class="bs-odds">${legs.map((l) => {
        const x = byKey.get(E.key(g, l));
        return `<button type="button" class="bs-odd ${status(x)}" data-key="${esc(x.key)}" aria-pressed="${slip.includes(x.key)}"${off ? " disabled" : ""} data-tip="${esc(tipOf(x))}"><span class="bs-odd-t">${esc(l.t)}</span><span class="bs-odd-p">${l.p.toFixed(2)}</span><span class="bs-odd-c">${pct(l.c)}</span></button>`;
      }).join("")}</div></div>`;
    }).join("");
    const form = g.form ? ` · <span class="wl">${[g.form.home, g.form.away].map((f) => (f ? [...f].map((r) => `<i class="r${esc(r)}">${esc(r)}</i>`).join("") : "–")).join(" v ")}</span>` : "";
    const out = [...(g.key_out?.home || []), ...(g.key_out?.away || [])];
    return `<article class="bs-game${off ? " started" : ""}"><div class="bs-game-head"><span class="time">${esc(clock(g.kickoff))}</span><div><div class="team">${esc(g.home)} <span class="muted">v</span> ${esc(g.away)}</div>
      <div class="muted small">${esc(sportName(g.sport))} · ${esc(name(g.competition))}${form}${out.length ? ` · Out: ${esc(out.join(", "))}` : ""}${off ? " · started" : ""}</div></div></div>${groups}</article>`;
  }

  function drawList() {
    const games = filtered();
    const by = new Map();
    for (const g of games) by.set(dayOf(g.kickoff), [...(by.get(dayOf(g.kickoff)) || []), g]);
    const gone = D.board.games.filter(started).length;
    $("bs-shown").textContent = `${games.length} game${games.length === 1 ? "" : "s"}${gone ? ` · ${gone} already started, hidden` : ""}`;
    $("bs-list").innerHTML = games.length ? [...by].map(([d, gs]) => `<div class="day"><h3>${esc(dayName(d))}</h3><div class="bs-games">${gs.map(gameCard).join("")}</div></div>`).join("")
      : `<p class="empty">No game matches these filters.</p>`;
  }

  function syncButtons() {
    document.querySelectorAll(".bs-odd").forEach((b) => b.setAttribute("aria-pressed", slip.includes(b.dataset.key)));
  }

  function drawSlip() {
    const picks = slip.map((k) => byKey.get(k));
    const price = picks.reduce((p, x) => p * x.l.p, 1);
    const chance = picks.reduce((p, x) => p * x.l.c, 1);
    $("bs-count").textContent = picks.length ? `${picks.length} leg${picks.length === 1 ? "" : "s"}` : "Empty";
    $("bs-legs").innerHTML = picks.map((x) => `<li class="bs-leg ${status(x)}"><div><div class="pick">${esc(x.l.t)}</div><div class="muted small">${esc(x.g.home)} v ${esc(x.g.away)} · ${esc(shortDay(x.g.kickoff))} ${esc(clock(x.g.kickoff))}</div></div>
      <div class="bs-leg-n"><b>${x.l.p.toFixed(2)}</b><span class="muted small">${pct(x.l.c)}</span></div><button type="button" class="bs-x" data-key="${esc(x.key)}" aria-label="Remove ${esc(x.l.t)}">✕</button></li>`).join("")
      || `<li class="muted small bs-hint">Pick legs from the games. Green ones passed every check of the engine; amber ones are held back; grey ones fail a rule. You can still pick any of them.</li>`;
    $("bs-price").textContent = picks.length ? times(price) : "–";
    $("bs-chance").textContent = picks.length ? exact(chance) : "–";
    $("bs-note").textContent = note;
    $("bs-eval").disabled = !picks.length;
    $("bs-clear").disabled = !picks.length;
  }

  function bars(dist) {
    const n = dist.length - 1; const top = Math.max(...dist);
    const every = n <= 14 ? 1 : n <= 30 ? 5 : 10;
    return `<div class="bs-dist" role="img" aria-label="Chance of each number of legs winning">${dist.map((p, k) => `<span class="size" tabindex="0" data-tip="${esc(`${k} of ${n} legs win: ${exact(p)}`)}"><span class="size-bar${k === n ? " all" : ""}" style="height:${Math.max((p / top) * 100, 2).toFixed(0)}%"></span><span class="size-n">${k % every === 0 || k === n ? k : ""}</span></span>`).join("")}</div>
      <div class="muted small">Legs won, from none to all ${n}. The last bar is the slip winning.</div>`;
  }

  const verdictBadge = { play: ["good", "✓ Would play"], change: ["warning", "! Would change"], avoid: ["critical", "✕ Would not play"] };
  const legBadge = (leg) => (leg.started ? `<span class="badge critical">✕ Started</span>`
    : leg.problems.some((p) => p.hard) ? `<span class="badge ${leg.problems.some((p) => p.kind === "held") ? "warning" : "critical"}">${leg.problems.some((p) => p.kind === "held") ? "! Held back" : "✕ Fails a rule"}</span>`
    : leg.problems.length ? `<span class="badge neutral">• Below a floor</span>` : `<span class="badge good">✓ On the list</span>`);

  function report(r) {
    const [tone, label] = verdictBadge[r.started ? "avoid" : r.level] || verdictBadge[r.level];
    const passing = r.legs.filter((x) => !x.problems.length).length;
    const stats = `<div class="stats">
      <div class="stat"><div class="stat-value">${times(r.price)}</div><div class="stat-label">pays</div></div>
      <div class="stat"><div class="stat-value">${exact(r.chance)}</div><div class="stat-label">chance all ${r.n} win${r.chance < 0.5 ? ` · 1 in ${Math.round(1 / r.chance)}` : ""}</div></div>
      <div class="stat"><div class="stat-value">${r.expected.toFixed(2)}</div><div class="stat-label" tabindex="0" data-tip="Chance times payout: what 1 staked returns on average over many slips like this one. Below 1 loses money over time.">returns per 1 staked</div></div>
      <div class="stat"><div class="stat-value">${passing} / ${r.n}</div><div class="stat-label">legs on the engine's list</div></div>
      <div class="stat"><div class="stat-value">${pct(r.margin)}</div><div class="stat-label" tabindex="0" data-tip="How much of a fair payout the bookmakers keep across all the legs together. It grows with every leg added.">bookmakers' margin on the slip</div></div></div>`;
    const engine = r.engine ? `<p class="muted small">${r.engine.picks.length} legs · pays ${times(r.engine.price)} · ${exact(r.engine.chance)} chance${r.ratio !== null ? ` · ${r.ratio >= 0.97 ? "level with yours" : `${(r.engine.chance / r.chance).toFixed(1)}× your chance`}` : ""}</p>
      <ul class="legs">${r.engine.picks.map((x) => `<li><div class="leg-row"><div><span class="pick">${esc(x.l.t)}</span> <span class="mkt">${esc(marketName[x.l.m])}</span><div class="muted small">${esc(x.g.home)} v ${esc(x.g.away)} · ${esc(shortDay(x.g.kickoff))} ${esc(clock(x.g.kickoff))} · ${esc(name(x.g.competition))}</div></div><div class="leg-chance">${pct(x.l.c)}<span class="muted small">@ ${x.l.p.toFixed(2)}</span></div></div></li>`).join("")}</ul>
      <button type="button" class="primary" id="bs-use-engine">Use the engine's slip</button>`
      : `<p class="muted">No slip of up to ${rules.max_legs} legs from the engine's list pays ${times(r.price)}.</p>`;
    const swaps = r.legs.filter((x) => x.swap);
    const rows = r.legs.map((x, i) => {
      const b = x.band;
      return `<tr><td class="n muted bs-num">${i + 1}</td><td class="bs-pick"><button type="button" class="why-btn pick" aria-expanded="false" aria-controls="bs-why-${i}">${esc(x.l.t)} <span class="why-arrow" aria-hidden="true">▾</span></button><div class="muted small">${esc(x.g.home)} v ${esc(x.g.away)} · ${esc(name(x.g.competition))}</div></td>
        <td class="nowrap small" data-label="Kickoff UTC">${esc(shortDay(x.g.kickoff))} ${esc(clock(x.g.kickoff))}</td><td class="n" data-label="Price">${x.l.p.toFixed(2)}</td>
        <td class="n" data-label="Chance"><b>${pct(x.l.c)}</b>${Math.round(x.l.f * 100) !== Math.round(x.l.c * 100) ? `<div class="muted small">priced ${pct(x.l.f)}</div>` : ""}</td>
        <td class="n small" data-label="History">${b ? `<span tabindex="0" data-tip="${esc(`${b.n} settled legs priced ${pct(b.from)}–${pct(b.to)} in this sport and market: priced ${exact(b.priced)} on average, won ${exact(b.won)}`)}">${exact(b.won)} of ${b.n.toLocaleString("en-GB")}</span>` : `<span class="muted">–</span>`}</td>
        <td class="bs-eng">${legBadge(x)}${x.problems.length ? `<div class="muted small">${esc(x.problems.map((p) => p.text).join("; "))}</div>` : ""}</td>
        <td class="small bs-without" data-label="Without it">${r.n > 1 ? `${exact(x.without.chance)} at ${times(x.without.price)}` : "–"}${x.swap ? `<div><button type="button" class="bs-swap" data-from="${esc(x.key)}" data-to="${esc(x.swap.key)}">Swap for ${esc(x.swap.l.t)} (${pct(x.swap.l.c)} @ ${x.swap.l.p.toFixed(2)})</button></div>` : ""}</td></tr>
        <tr class="why-row" id="bs-why-${i}" hidden><td></td><td colspan="7"><div class="why-text">${x.reasons.map((p) => `<p>${esc(p)}</p>`).join("")}</div></td></tr>`;
    }).join("");
    const spread = (counts) => Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="chip">${esc(k)} · <b>${n}</b></span>`).join("");
    const bySport = {}; const byDay = {};
    for (const x of r.legs) { bySport[sportName(x.g.sport)] = (bySport[sportName(x.g.sport)] || 0) + 1; byDay[shortDay(x.g.kickoff)] = (byDay[shortDay(x.g.kickoff)] || 0) + 1; }
    const byComp = Object.fromEntries(Object.entries(r.per).map(([c, n]) => [name(c), n]));
    const bandOf = (c) => (c < 0.6 ? "under 60%" : c < 0.7 ? "60%-70%" : c < 0.8 ? "70%-80%" : c < 0.9 ? "80%-90%" : "90%-100%");
    const bands = [...new Set(r.legs.map((x) => bandOf(x.l.c)))];
    const rec = D.record && bands.some((b) => D.record[b]?.settled) ? `<table><thead><tr><th>Engine's chance</th><th class="n">Your legs</th><th class="n">Engine's settled picks</th><th class="n">Won</th><th class="n">Expected</th></tr></thead><tbody>${bands.map((b) => {
      const t = D.record[b];
      return `<tr><td>${esc(b)}</td><td class="n">${r.legs.filter((x) => bandOf(x.l.c) === b).length}</td><td class="n">${t ? t.settled : 0}</td><td class="n">${t && t.settled ? `${t.won} (${pct(t.won / t.settled)})` : "–"}</td><td class="n">${t && t.settled ? `${t.expected.toFixed(1)} (${pct(t.expected / t.settled)})` : "–"}</td></tr>`;
    }).join("")}</tbody></table>` : `<p class="muted small">The engine's archived picks have not settled in these chance groups yet. The Track record on the Picks tab fills in as games finish.</p>`;
    return `<div class="bs-verdict ${tone}"><div class="slip-head"><span class="badge ${tone}">${label}</span><h2>${esc(r.headline)}</h2></div>${r.say.map((p) => `<p>${esc(p)}</p>`).join("")}</div>
      ${stats}
      <div class="grid2"><div class="card"><h3>How many legs win</h3>${bars(r.dist)}</div>
        <div class="card"><h3>The engine's slip at your payout</h3>${engine}</div></div>
      <div class="card bs-table"><h3>Leg by leg</h3><p class="muted small">Open a pick to read why the engine rates it as it does. History is how often legs of the same sport, market and price won in the last two seasons. Without it: the slip's chance and payout if that leg is dropped.</p>
        ${swaps.length > 1 ? `<button type="button" class="primary" id="bs-swap-all">Make all ${swaps.length} swaps</button>` : ""}
        <div class="scroll"><table><thead><tr><th class="n">#</th><th>Pick</th><th>Kickoff UTC</th><th class="n">Price</th><th class="n">Chance</th><th class="n">History</th><th>Engine</th><th>Without it</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <div class="grid2"><div class="card"><h3>Spread</h3><div class="why-head">Sports</div><div class="chips">${spread(bySport)}</div><div class="why-head">Competitions</div><div class="chips">${spread(byComp)}</div><div class="why-head">Days</div><div class="chips">${spread(byDay)}</div>
        ${r.crowded.length ? `<p class="small warning-text">More than ${rules.cap_mix} legs from one competition: ${esc(r.crowded.map(([c, n]) => `${name(c)} ${n}`).join(", "))}.</p>` : ""}</div>
        <div class="card"><h3>How the engine's own picks have done</h3>${rec}</div></div>
      <p class="foot">Built from prices saved ${esc(D.built.slice(0, 16).replace("T", " "))} UTC; prices move. Legs of different games are treated as independent. A chance is an estimate from the bookmakers' prices and two seasons of results, not a promise; most slips lose. Private research, not advice.</p>`;
  }

  function evaluate() {
    const picks = slip.map((k) => byKey.get(k));
    const r = E.evaluate(picks, { rules, history: D.board.history, now: now(), cands, cap: rules.cap_mix, maxLegs: rules.max_legs, name });
    evaluated = r;
    $("bs-stale").hidden = true;
    $("bs-report").innerHTML = r ? report(r) : "";
    $("bs-report").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function order() { slip.sort((a, b) => byKey.get(a).g.kickoff.localeCompare(byKey.get(b).g.kickoff)); }
  function setSlip(keys) {
    slip = keys.filter((k) => byKey.has(k) && !started(byKey.get(k).g));
    order(); note = ""; save(); drawSlip(); syncButtons();
  }

  // Filters
  const sports = [...new Set(D.board.games.map((g) => g.sport))];
  $("bs-sports").innerHTML = [["all", "All sports"], ...sports.map((s) => [s, sportName(s)])].map(([s, t], i) => `<button type="button" class="bs-sport" data-s="${esc(s)}" aria-pressed="${i === 0}">${esc(t)}</button>`).join("");
  const comps = () => [...new Set(D.board.games.filter((g) => state.sport === "all" || g.sport === state.sport).map((g) => g.competition))].sort((a, b) => name(a).localeCompare(name(b)));
  const drawComps = () => { $("bs-comp").innerHTML = `<option value="">All competitions</option>${comps().map((c) => `<option value="${esc(c)}"${c === state.comp ? " selected" : ""}>${esc(name(c))}</option>`).join("")}`; };
  $("bs-day").innerHTML = `<option value="">Every day</option>${[...new Set(D.board.games.map((g) => dayOf(g.kickoff)))].map((d) => `<option value="${d}">${esc(dayName(d))}</option>`).join("")}`;
  drawComps();
  $("bs-sports").addEventListener("click", (ev) => {
    const b = ev.target.closest(".bs-sport"); if (!b) return;
    state.sport = b.dataset.s; if (state.comp && !comps().includes(state.comp)) state.comp = "";
    document.querySelectorAll(".bs-sport").forEach((x) => x.setAttribute("aria-pressed", x === b)); drawComps(); drawList();
  });
  $("bs-day").addEventListener("change", (ev) => { state.day = ev.target.value; drawList(); });
  $("bs-comp").addEventListener("change", (ev) => { state.comp = ev.target.value; drawList(); });
  let typing;
  $("bs-q").addEventListener("input", (ev) => { clearTimeout(typing); typing = setTimeout(() => { state.q = ev.target.value; drawList(); }, 150); });
  $("bs-only").addEventListener("change", (ev) => { state.only = ev.target.checked; drawList(); });

  // Picking and the slip
  $("bs-list").addEventListener("click", (ev) => { const b = ev.target.closest(".bs-odd"); if (b && !b.disabled) toggle(b.dataset.key); });
  $("bs-legs").addEventListener("click", (ev) => { const b = ev.target.closest(".bs-x"); if (b) toggle(b.dataset.key); });
  $("bs-clear").addEventListener("click", () => { setSlip([]); });
  $("bs-ten").addEventListener("click", () => { setSlip(D.ten); note = D.ten.length ? "Loaded the engine's 10× slip across all sports. Change any leg, then evaluate." : "The engine has no 10× slip this week."; drawSlip(); });
  $("bs-eval").addEventListener("click", evaluate);
  $("bs-stale-btn").addEventListener("click", evaluate);
  $("bs-report").addEventListener("click", (ev) => {
    const t = ev.target.closest("button"); if (!t) return;
    if (t.id === "bs-use-engine" && evaluated?.engine) { setSlip(evaluated.engine.picks.map((x) => x.key)); evaluate(); }
    else if (t.classList.contains("bs-swap")) { setSlip(slip.map((k) => (k === t.dataset.from ? t.dataset.to : k))); evaluate(); }
    else if (t.id === "bs-swap-all" && evaluated) { const m = new Map(evaluated.legs.filter((x) => x.swap).map((x) => [x.key, x.swap.key])); setSlip(slip.map((k) => m.get(k) || k)); evaluate(); }
  });

  drawList(); drawSlip();
})();
