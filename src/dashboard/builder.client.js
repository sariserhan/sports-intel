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
  const SPORT = { soccer: "football", basketball: "basketball", hockey: "hockey", football: "American football", baseball: "baseball" };
  const MARKET = { winner: "winners", double_chance: "double-chance picks", handicap: "handicap picks", total: "totals", btts: "both-teams-to-score picks" };
  const pct = (x) => `${Math.round(x * 100)}%`;
  const exact = (x) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
  const prod = (xs) => xs.reduce((a, b) => a * b, 1);
  const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
  const poss = (name) => name + (name.endsWith("s") ? "'" : "'s");
  const days = (x) => (x >= 7 ? "7+ days" : `${Math.round(x)} day${Math.round(x) === 1 ? "" : "s"}`);

  /** A leg's identity on the page: game, market, side and line. */
  const key = (g, l) => `${g.id}|${l.m}|${l.s}|${l.l}`;
  const backs = (l) => (l.s === "home" || l.s === "away" ? l.s : "total");
  /** markets.cal_market: an estimated leg is calibrated apart from the priced legs of its market. */
  const calKey = (l) => (l.e ? `${l.m}_est` : l.m);
  const heldFor = (g, l) => (g.hold && g.hold[backs(l)]) || [];

  /** A decimal price as an American bookmaker shows it: +120 pays 120 on 100, -450 needs 450 to win 100. */
  function americanOf(p) {
    if (!(p > 1)) return "";
    return p >= 2 ? `+${Math.round((p - 1) * 100)}` : `-${Math.round(100 / (p - 1))}`;
  }

  /**
   * A price typed as the bookmaker shows it: American (+120, -450, EVEN; a bare 120 is +120) or
   * decimal (1.40). Returns the decimal price and the American text to keep, or null.
   */
  function readPrice(text) {
    const t = String(text ?? "").trim().toUpperCase().replace(/[−–]/g, "-").replace(/\s+/g, "");
    if (!t) return null;
    if (t === "EVEN" || t === "EV") return { price: 2, american: "EVEN" };
    const us = /^([+-]?)(\d{3,6})$/.exec(t);
    if (us) {
      const v = Number(us[2]);
      if (v < 100) return null;
      return us[1] === "-" ? { price: 1 + 100 / v, american: `-${v}` } : { price: 1 + v / 100, american: `+${v}` };
    }
    if (/^\d{1,3}([.,]\d{1,3})?$/.test(t)) {
      const p = Number(t.replace(",", "."));
      return p > 1 && p < 1000 ? { price: p, american: americanOf(p) } : null;
    }
    return null;
  }

  /**
   * Where a bet can be recorded. A sportsbook shows American odds and takes a slip; an exchange
   * (Kalshi, Polymarket) sells a contract that pays $1, priced in cents, and charges a fee instead of
   * a margin, so each leg is its own trade. Fee per contract = rate × p × (1 − p) at price p. Rates:
   * Polymarket's docs give 5% for sports takers and nothing for makers; Kalshi's 7% taker and 1.75%
   * maker are as reported, since its fee schedule could not be read here. The fee actually paid,
   * when typed, replaces the estimate.
   */
  const BOOKS = {
    draftkings: { name: "DraftKings", exchange: false },
    fanduel: { name: "FanDuel", exchange: false },
    betmgm: { name: "BetMGM", exchange: false },
    betrivers: { name: "BetRivers", exchange: false },
    espnbet: { name: "theScore Bet", exchange: false },
    hardrockbet: { name: "Hard Rock Bet", exchange: false },
    ballybet: { name: "Bally Bet", exchange: false },
    betparx: { name: "betPARX", exchange: false },
    // Any other sportsbook: its prices start from DraftKings' and are typed as it shows them.
    other: { name: "Another book", exchange: false, other: true },
    kalshi: { name: "Kalshi", exchange: true, taker: 0.07, maker: 0.0175 },
    // Polymarket US (docs.polymarket.us/fees, 3 Dec 2026): app and web takers pay 0.11 x C x p x (1 - p)
    // at the lowest 30-day volume tier (0.0695 at the highest and for API traders); makers pay nothing.
    polymarket: { name: "Polymarket", exchange: true, taker: 0.11, maker: 0 },
  };

  /** An exchange price as typed: 72, 72¢, 72.5c or $0.72. Returns the price as a share of $1 and its text, or null. */
  function readCents(text) {
    const t = String(text ?? "").trim().toLowerCase().replace(/\s+/g, "").replace(",", ".");
    const m = /^\$?(\d{0,2}(?:\.\d{1,3})?)(¢|c)?$/.exec(t);
    if (!m || !m[1] || m[1] === ".") return null;
    const v = Number(m[1]);
    const cents = !m[2] && t.startsWith("$") || (!m[2] && v < 1) ? v * 100 : v;
    if (!(cents >= 1 && cents <= 99)) return null;
    const c = Math.round(cents * 10) / 10;
    return { p: c / 100, shown: `${c}¢` };
  }

  /** A dollar amount as typed: a number, null when blank, false when it is not an amount. */
  const money = (text) => {
    // 1,000 is a thousand; 2,5 is two and a half.
    const raw = String(text ?? "").trim().replace(/^\$/, "");
    const t = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw) ? raw.replace(/,/g, "") : raw.replace(",", ".");
    if (!t) return null;
    const v = Number(t);
    return Number.isFinite(v) && v >= 0 && v < 1e6 ? v : false;
  };

  /**
   * An exchange trade as a decimal price after its fee: what each dollar staked returns if it wins.
   * With the amount spent and the fee paid, that is exact; otherwise the fee comes from the rate.
   */
  function exchangePrice(p, rate, spent = null, fee = null) {
    if (spent > 0 && fee !== null && fee >= 0) {
      const contracts = spent / p;
      return { net: contracts / (spent + fee), fee: fee / contracts, exact: true };
    }
    const per = rate * p * (1 - p);
    return { net: 1 / (p + per), fee: per, exact: false };
  }

  /**
   * The bet to save once it is placed, each leg beside the DraftKings price and margin-free chance the
   * page had, so research/clv.py can score it against the close. `typed` maps a leg's key to
   * {price, spent, fee} as typed. At a sportsbook every leg needs a price and the slip price is
   * optional, since a slip usually pays its legs' product. At an exchange each leg with a price is a
   * trade of its own, and `maker` says the orders were the reader's own resting prices.
   */
  /** The price a sportsbook leg is saved at when none is known or typed: about a 91% favourite. */
  const UNKNOWN_PRICE = "-1000";
  function placedBet(book, picks, typed, { slip = "", stake = "", maker = false } = {}) {
    const B = BOOKS[book];
    if (!B) return { error: "Choose where you placed it." };
    const legs = []; const unknown = [];
    for (const x of picks) {
      const t = typed[x.key] || {};
      const base = { id: x.g.id, sport: x.g.sport, league: x.g.competition, kickoff: x.g.kickoff, home: x.g.home, away: x.g.away,
        market: x.l.m, side: x.l.s, line: x.l.l, pick: x.l.t, dk: { price: x.l.p, chance: Number(x.l.f.toFixed(4)), estimated: !!x.l.e } };
      if (!B.exchange) {
        // A leg with no price is saved at UNKNOWN_PRICE (-1000) rather than stopping the save: the slip is
        // mostly kept to follow its games, and a near-certain price barely moves what it says it paid.
        const blank = !String(t.price ?? "").trim();
        const p = readPrice(blank ? UNKNOWN_PRICE : t.price);
        if (!p) return { error: `${x.l.t}: the price reads as neither +120-style nor 1.85-style odds. Fix it, or clear it to save the leg at ${UNKNOWN_PRICE}.` };
        if (blank) unknown.push(x.l.t);
        legs.push({ ...base, shown: p.american, price: Number(p.price.toFixed(4)), net: Number(p.price.toFixed(4)) });
        continue;
      }
      if (!String(t.price ?? "").trim()) continue;
      const c = readCents(t.price);
      if (!c) return { error: `${x.l.t}: type ${B.name}'s price in cents, for example 72 or 72¢.` };
      const spent = money(t.spent); const fee = money(t.fee);
      if (spent === false || fee === false) return { error: `${x.l.t}: amounts should be plain dollar figures, for example 25 or 0.42.` };
      const rate = maker ? B.maker : B.taker;
      const e = exchangePrice(c.p, rate, spent, fee);
      legs.push({ ...base, shown: c.shown, price: Number((1 / c.p).toFixed(4)), net: Number(e.net.toFixed(4)),
        fee_rate: rate, spent, fee_paid: fee, maker: !!maker });
    }
    if (!legs.length) return { error: B.exchange ? `Type ${B.name}'s price for at least one leg you traded.` : "The slip is empty." };
    if (B.exchange) return { bet: { book, slip_american: null, slip_price: null, stake: null, legs } };
    const own = String(slip ?? "").trim() ? readPrice(slip) : null;
    if (String(slip ?? "").trim() && !own) return { error: "The slip price reads as neither +950-style nor 10.5-style odds." };
    const st = money(stake);
    if (st === false || st === 0) return { error: "The stake should be a positive amount." };
    return { bet: { book, slip_american: own ? own.american : null, slip_price: own ? Number(own.price.toFixed(4)) : null, stake: st, legs }, unknown };
  }

  /** What a price is worth against a margin-free chance: price × chance − 1 (positive beats the market). */
  const worth = (price, chance) => price * chance - 1;

  /**
   * What a slip costs before it is placed: its payout times the market's own chance without the
   * margin (each leg's f) is what $1 returns on average. Below 1 is the bookmakers' cut, and it
   * compounds with every leg. Null for an empty slip.
   */
  function slipCost(legs) {
    if (!legs.length) return null;
    const back = legs.reduce((a, l) => a * l.p * l.f, 1);
    return { back, keep: 1 - back, perLeg: 1 - back ** (1 / legs.length), estimated: legs.some((l) => l.e) };
  }

  /** Why the engine would not put this leg on a slip. Hard reasons are its own rules; soft ones are thresholds. */
  function problems(g, l, rules) {
    const out = [];
    if (!l.u) out.push({ kind: "market", hard: true, text: `its market is not used on slips${l.n ? `: ${l.n}` : ""}` });
    const held = heldFor(g, l);
    if (held.length) out.push({ kind: "held", hard: true, text: `left off slips: ${held.join("; ")}` });
    if (l.c < 0.5) out.push({ kind: "outsider", hard: true, text: `ScoreVane gives it ${pct(l.c)}, so it is more likely to lose than win` });
    else if (l.c < rules.min_leg) out.push({ kind: "low", hard: false, text: `its ${pct(l.c)} chance is under ScoreVane's ${pct(rules.min_leg)} floor` });
    if (l.p < (rules.min_price || 0)) out.push({ kind: "filler", hard: false, text: `at ${l.p.toFixed(2)} it adds almost nothing to the payout for the risk it adds` });
    return out;
  }
  /** On the engine's list: no problem, and a real price (the engine's slips never use an estimated one). */
  const passes = (g, l, rules) => !l.e && problems(g, l, rules).length === 0;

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
    const what1 = l.m === "total" || l.m === "btts" ? l.t.toLowerCase() : l.t;
    const s = [l.e
      ? `ESPN carries no price for ${what1}, so ScoreVane estimates it from this game's result and goals prices: a ${pct(l.f)} chance, which a bookmaker would price at about ${l.p.toFixed(2)}. Check the real price before you place it.`
      : `The bookmakers price ${what1} at ${l.p.toFixed(2)}, which is a ${pct(l.f)} chance once their margin is taken out.`];
    if (l.m === "handicap" && l.l !== null) s.push(handicapWords(team[l.s], l.l));
    if (l.m === "double_chance") s.push(`It wins if ${team[l.s]} win or draw.`);
    if (l.m === "btts") s.push(l.s === "yes" ? "It wins if both teams score in the 90 minutes." : "It wins if at least one team fails to score in the 90 minutes.");
    if (l.m === "winner" && l.s === "draw") s.push("It wins if the score is level after 90 minutes.");
    const b = band(history, g.sport, calKey(l), l.f);
    const what = `${SPORT[g.sport] || g.sport} ${MARKET[l.m] || l.m}${l.e ? " estimated this way" : ""}`;
    if (b) s.push(`In the last two seasons, ${what} priced between ${pct(b.from)} and ${pct(b.to)} won ${pct(b.won)} of ${b.n.toLocaleString("en-GB")} times.`);
    else if (l.f < 0.5) s.push("ScoreVane's history only covers legs at 50% or more, the side it would ever pick; this leg is the outsider.");
    if (Math.round(l.c * 100) < Math.round(l.f * 100)) s.push(`Legs of this market have won a little less often than priced overall, so ScoreVane lowers the chance to ${pct(l.c)}.`);
    else s.push(`ScoreVane uses ${pct(l.c)}.`);
    const opening = g.open || {};
    const was = l.m === "winner" ? opening[{ home: "H", draw: "D", away: "A" }[l.s]] : null;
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
    if (held.length) c.push(`ScoreVane leaves it off slips: ${held.join("; ")}.`);
    else if (l.m === "total") c.push("A total backs neither side, so the form checks do not apply.");
    else {
      const mine = team[l.s]; const theirs = l.s === "home" ? g.away : g.home;
      c.push(`No check holds it back: ${mine} are not cold or on a losing run, and ${theirs} are not on a winning run.`);
    }
    if (g.can_go_to_extra_time && (l.m === "winner" || l.m === "double_chance" || l.m === "btts")) c.push("This tie can go to extra time, but the pick settles on the score after 90 minutes.");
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

  /** markets.fair_pair and fair_three: margin-free chances by the power method. */
  function fair(prices) {
    const r = prices.map((x) => 1 / x);
    const sum = (k) => r.reduce((a, x) => a + x ** k, 0);
    if (sum(1) <= 1) return r.map((x) => x / sum(1));
    let lo = 1, hi = 4;
    for (let i = 0; i < 60; i++) { const k = (lo + hi) / 2; if (sum(k) > 1) lo = k; else hi = k; }
    const k = (lo + hi) / 2; const t = sum(k);
    return r.map((x) => x ** k / t);
  }

  const UNIT = { soccer: "goals", basketball: "points", hockey: "goals", football: "points", baseball: "runs" };
  const signed = (x) => `${x > 0 ? "+" : ""}${x}`;
  const num = (x) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));

  /** P(N <= k) for N ~ Poisson(mu). */
  function poissonCdf(k, mu) {
    let term = Math.exp(-mu); let total = term;
    for (let i = 1; i <= Math.floor(k); i++) { term *= mu / i; total += term; }
    return total;
  }
  const overShare = (mu, line) => { const under = poissonCdf(Math.ceil(line) - 1, mu); const over = 1 - poissonCdf(Math.floor(line), mu); return over / (over + under); };
  const factorial = (n) => { let f = 1; for (let i = 2; i <= n; i++) f *= i; return f; };
  function homeShare(lh, la) {
    const fh = []; const fa = [];
    for (let i = 0; i < 16; i++) { fh.push(Math.exp(-lh) * lh ** i / factorial(i)); fa.push(Math.exp(-la) * la ** i / factorial(i)); }
    let ph = 0; let pa = 0;
    for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) { if (i > j) ph += fh[i] * fa[j]; else if (j > i) pa += fh[i] * fa[j]; }
    return ph / (ph + pa);
  }
  /** markets.goals: expected goals (home, away) from the margin-free 1X2 and total chances. */
  function goals(ph, pa, line, over) {
    let lo = 0.05, hi = 10;
    for (let i = 0; i < 60; i++) { const mu = (lo + hi) / 2; if (overShare(mu, line) < over) lo = mu; else hi = mu; }
    const mu = (lo + hi) / 2; const want = ph / (ph + pa);
    lo = 0.001; hi = 0.999;
    for (let i = 0; i < 50; i++) { const s = (lo + hi) / 2; if (homeShare(s * mu, (1 - s) * mu) < want) lo = s; else hi = s; }
    const s = (lo + hi) / 2;
    return [s * mu, (1 - s) * mu];
  }
  /** markets.estimated: the football bets ESPN does not price, marked e. `have` holds "market|side|line" of the priced legs. */
  function estimated(o, home, away, have) {
    if (!o.H || !o.D || !o.A) return [];
    const t = num(o.line);
    if (t === null || !o.over || !o.under || Math.min(o.over, o.under) <= 1) return [];
    const [ph, pd, pa] = fair([o.H, o.D, o.A]); const [qo] = fair([o.over, o.under]);
    const margin = 1 / o.over + 1 / o.under;
    const leg = (m, s, l, t, f) => ({ m, s, l, t, p: Math.round(100 / (f * margin)) / 100, f, e: 1 });
    const out = [];
    if (!have.has("double_chance|home|0.5")) out.push(leg("double_chance", "home", 0.5, `${home} or draw`, ph + pd));
    if (!have.has("double_chance|away|0.5")) out.push(leg("double_chance", "away", 0.5, `${away} or draw`, pa + pd));
    const [lh, la] = goals(ph, pa, t, qo);
    const yes = (1 - Math.exp(-lh)) * (1 - Math.exp(-la));
    out.push(leg("btts", "yes", null, "Both teams to score", yes), leg("btts", "no", null, "Not both teams to score", 1 - yes));
    if (t !== 2.5) { const over = 1 - poissonCdf(2, lh + la); out.push(leg("total", "over", 2.5, "Over 2.5 goals", over), leg("total", "under", 2.5, "Under 2.5 goals", 1 - over)); }
    return out;
  }

  /** markets.legs: every leg of one game from its raw prices, as {m, s, l, t, p, f}, estimated ones with e. */
  function legsFrom(sport, o, home, away) {
    if (!o || !o.H || !o.A) return [];
    const out = [];
    const three = sport === "soccer" && o.D ? fair([o.H, o.D, o.A]) : null;
    const [ph, pa] = three ? [three[0], three[2]] : fair([o.H, o.A]);
    out.push({ m: "winner", s: "home", l: null, t: `${home} to win`, p: o.H, f: ph });
    if (three) out.push({ m: "winner", s: "draw", l: null, t: "Draw", p: o.D, f: three[1] });
    out.push({ m: "winner", s: "away", l: null, t: `${away} to win`, p: o.A, f: pa });
    const h = num(o.hcap);
    if (h !== null && o.hcap_home && o.hcap_away && Math.min(o.hcap_home, o.hcap_away) > 1) {
      const [qh, qa] = fair([o.hcap_home, o.hcap_away]);
      if (sport === "soccer" && Math.abs(h) === 0.5) {
        if (h > 0) out.push({ m: "double_chance", s: "home", l: h, t: `${home} or draw`, p: o.hcap_home, f: qh });
        else out.push({ m: "double_chance", s: "away", l: -h, t: `${away} or draw`, p: o.hcap_away, f: qa });
      } else if (h !== 0) {
        out.push({ m: "handicap", s: "home", l: h, t: `${home} ${signed(h)}`, p: o.hcap_home, f: qh }, { m: "handicap", s: "away", l: -h, t: `${away} ${signed(-h)}`, p: o.hcap_away, f: qa });
      }
    }
    const t = num(o.line);
    if (t !== null && o.over && o.under && Math.min(o.over, o.under) > 1) {
      const [qo, qu] = fair([o.over, o.under]);
      out.push({ m: "total", s: "over", l: t, t: `Over ${t} ${UNIT[sport] || ""}`.trim(), p: o.over, f: qo }, { m: "total", s: "under", l: t, t: `Under ${t} ${UNIT[sport] || ""}`.trim(), p: o.under, f: qu });
    }
    if (sport === "soccer") out.push(...estimated(o, home, away, new Set(out.map((l) => `${l.m}|${l.s}|${l.l}`))));
    return out;
  }

  /** markets.Calibration.refuses, from the history rows on the page. */
  function refuses(history, sport, market, chance) {
    const b = band(history, sport, market, chance);
    if (!b || b.n < 30) return null;
    const se = Math.sqrt(Math.max(b.won * (1 - b.won), 1e-6) / b.n);
    return b.won - b.priced < -2 * se ? `legs priced ${pct(b.from)}-${pct(b.to)} won ${(b.won * 100).toFixed(1)}% against ${(b.priced * 100).toFixed(1)}% priced over ${b.n}` : null;
  }

  /** A leg from live prices with the engine's chance and verdict: weekly.legs_of with Calibration.adjust. */
  function scoreLeg(sport, l, markets, history) {
    const v = markets[`${sport}/${calKey(l)}`] || { usable: false, why: "never tested", n: 0 };
    const c = l.f < 0.5 || !v.n ? l.f : Math.max(l.f + (v.n / (v.n + 200)) * Math.min(v.gap || 0, 0), 0.01);
    const refused = refuses(history, sport, calKey(l), l.f);
    const u = Boolean(v.usable) && !refused;
    const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
    return { ...l, p: round(l.p, 2), f: round(l.f, 4), c: round(c, 4), u, ...(u ? {} : { n: refused || v.why || "never tested" }) };
  }

  const KEY_OUT = "key player out";
  /**
   * One game brought up to date from the live check: its state, its legs at today's prices, and
   * its key-player hold-backs from today's absences (us_picks.py's rule: the backed side's key
   * player out holds a side; one on either side holds the total). Form and the table are as of
   * this morning, which is when the last results came in. Returns the game and what changed.
   */
  function liveGame(g, live, markets, history) {
    const changes = [];
    const next = { ...g, hold: { home: [...(g.hold?.home || [])], away: [...(g.hold?.away || [])], total: [...(g.hold?.total || [])] } };
    if (live.state) next.state = live.state;
    if (/postpon|cancel|suspend|abandon|ppd/i.test(live.detail || "")) {
      next.state = "off";
      changes.push({ kind: "postponed", text: "Schedule alert: " + live.detail });
    } else if (live.state && live.state !== "pre") changes.push({ kind: "started", text: `Game status: ${live.detail || "under way"}.` });
    if (live.kickoff && Date.parse(live.kickoff) !== Date.parse(g.kickoff)) {
      next.kickoff = live.kickoff;
      changes.push({ kind: "moved", text: `Kickoff has moved to ${shortDay(live.kickoff)} ${clock(live.kickoff)}.` });
    }
    if (live.prices) next.legs = legsFrom(g.sport, live.prices, g.home, g.away).map((l) => scoreLeg(g.sport, l, markets, history));
    if (live.prices?.open && Object.keys(live.prices.open).length) next.open = live.prices.open;
    if (!g.key_players && live.out) {
      for (const side of ["home","away"]) {
        const listed = live.out[side] || [];
        if (listed.length) changes.push({kind:"out", text:g[side] + " listed out or doubtful: " + listed.map(([name]) => name).join(", ") + "."});
      }
    }
    if (g.key_players && live.out) {
      const before = g.key_out || { home: [], away: [] };
      const missing = {};
      for (const v of ["home", "away"]) missing[v] = live.out[v].filter(([n]) => (g.key_players[v] || []).includes(n)).map(([n, st]) => `${n} (${st})`);
      for (const v of ["home", "away", "total"]) next.hold[v] = next.hold[v].filter((h) => !h.startsWith(KEY_OUT));
      for (const v of ["home", "away"]) if (missing[v].length) next.hold[v].push(`${KEY_OUT}: ${missing[v].join(", ")}`);
      if (missing.home.length || missing.away.length) next.hold.total.push(`${KEY_OUT}: ${[...missing.home, ...missing.away].join(", ")}`);
      next.key_out = missing;
      for (const v of ["home", "away"]) {
        const team = v === "home" ? g.home : g.away;
        const was = (before[v] || []).map((x) => x.replace(/ \(.*\)$/, ""));
        const now = missing[v].map((x) => x.replace(/ \(.*\)$/, ""));
        const added = now.filter((n) => !was.includes(n)); const back = was.filter((n) => !now.includes(n));
        if (added.length) changes.push({ kind: "out", text: `${team}: ${added.join(", ")} now listed out or doubtful.` });
        if (back.length) changes.push({ kind: "back", text: `${team}: ${back.join(", ")} no longer listed out.` });
      }
    }
    return { g: next, changes };
  }

  /** A fall in the market's chance this big since the morning (5 points) is flagged as the market knowing more. */
  const DRIFT_WARN = 0.05;

  /** A slip leg after the live check: the same market, side and line today, or the same side at a moved line. */
  function liveLeg(x, live, markets, history) {
    if (!live || !live.state) return { ...x, before: x.l, changes: [{ kind: "unread", text: "ESPN did not answer for this game, so this morning's numbers are used." }] };
    const { g, changes } = liveGame(x.g, live, markets, history);
    let l = live.prices ? g.legs.find((y) => y.m === x.l.m && y.s === x.l.s && y.l === x.l.l) : null;
    if (live.prices && !l) {
      l = g.legs.find((y) => y.m === x.l.m && y.s === x.l.s);
      if (l) changes.push({ kind: "line", text: `The line has moved from ${x.l.l} to ${l.l}, so this is ${l.t} at the new line.` });
      else changes.push({ kind: "gone", text: "This market is no longer priced; this morning's price is used." });
    }
    if (!live.prices && live.state === "pre") changes.push({ kind: "gone", text: "ESPN shows no price for this game right now; this morning's price is used." });
    if (!l) { l = x.l; g.legs = x.g.legs; }
    if (Math.abs(l.p - x.l.p) >= 0.01) changes.push({ kind: "price", text: `Price ${x.l.p.toFixed(2)} this morning, ${l.p.toFixed(2)} now, so the chance is ${pct(l.c)} against ${pct(x.l.c)}.` });
    // A big drift is the market learning something before kickoff: the losses the loss review calls
    // "market knew more". The new price already counts it, but the pick the engine liked is gone.
    const drop = (x.l.f ?? x.l.c) - (l.f ?? l.c);
    if (l !== x.l && drop >= DRIFT_WARN) changes.push({ kind: "drift", points: Math.round(drop * 100), text: `The market has moved against it: ${pct(x.l.f ?? x.l.c)} this morning, ${pct(l.f ?? l.c)} now. A drop this size usually means news ScoreVane has not seen (an absence, a line-up, weather). Consider dropping it.` });
    return { g, l, key: x.key, before: x.l, changes };
  }

  /** How many points (goals, runs) make a clear margin, and a total clearly off the line, by sport. */
  const CLEAR = { soccer: 1, hockey: 1, baseball: 1.5, basketball: 8, football: 7 };
  const OFF_LINE = { soccer: 0.3, hockey: 0.4, baseball: 0.7, basketball: 6, football: 4 };
  const one = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
  /** "1 goal", "2.3 goals": the unit after a per-game average. */
  const perGame = (x, unit) => `${one(x)} ${x === 1 ? unit.replace(/s$/, "") : unit}`;
  const where = (v) => (v === "home" ? "at home" : "away");
  /** A team's last games as text, newest first: "W 2-1 v Mainz (a)". */
  const lastText = (t, k = 6) => t.last.slice(0, k).map(([, opp, v, f, a]) => `${f > a ? "W" : f < a ? "L" : "D"} ${f}-${a} v ${opp} (${v})`).join(", ");
  const record = (v, draws) => `${v.w}-${draws ? `${v.d}-` : ""}${v.l}`;

  /**
   * The form and match-up read of one leg, from the game's profile (research/matchup.py): what in
   * the two teams' recent games argues against the bet and what argues for it, each weighted 1
   * (a note) or 2 (a clear sign), and a risk score (against minus half of for). Descriptive only:
   * unlike the chances, these reads have not been tested against results.
   */
  function matchup(g, l) {
    const t = g.tech || {};
    const soccer = g.sport === "soccer";
    const unit = UNIT[g.sport] || "points";
    const name = { home: g.home, away: g.away };
    const against = []; const support = [];
    const no = (w, text) => against.push({ w, text });
    const yes = (w, text) => support.push({ w, text });
    const H = t.home; const A = t.away;
    const thin = [[g.home, H], [g.away, A]].filter(([, x]) => !x || x.n < 4).map(([nm, x]) => `${nm} ${x ? `have only ${x.n} recent game${x.n === 1 ? "" : "s"}` : "have no recent games"} on record here`);
    const note = thin.length ? `${thin.join(", and ")}, so this read is thin.` : null;
    const done = () => ({ against: against.sort((a, b) => b.w - a.w), support: support.sort((a, b) => b.w - a.w), risk: against.reduce((a, x) => a + x.w, 0) - 0.5 * support.reduce((a, x) => a + x.w, 0), note });
    if (!H && !A) return { ...done(), none: true };

    if (l.s === "home" || l.s === "away") {
      const s = l.s; const o = s === "home" ? "away" : "home";
      const T = t[s]; const O = t[o]; const me = name[s]; const them = name[o];
      // What the bet needs: a win, a win by a margin, or only not losing (by much).
      const need = l.m === "double_chance" || (l.m === "handicap" && l.l > 0) ? "avoid" : "win";
      const big = need === "win" ? 2 : 1;
      if (T) {
        const gd = T.gf - T.ga;
        const goals = `${me} have scored ${one(T.gf)} and conceded ${perGame(T.ga, unit)} a game over their last ${T.n}`;
        if (gd < 0) no(2, `${goals}.`);
        else if (gd >= CLEAR[g.sport]) yes(1, `${goals}.`);
        if (need === "win" && T.n >= 5 && T.w <= 1) no(2, `${me} have won ${T.w} of their last ${T.n}: ${lastText(T, 5)}.`);
        else if (need === "win" && T.n >= 5 && T.w * 3 <= T.n) no(1, `${me} have won only ${T.w} of their last ${T.n}: ${lastText(T, 5)}.`);
        if (need === "avoid" && T.n >= 5 && T.l >= 3) no(2, `${me} have lost ${T.l} of their last ${T.n}: ${lastText(T, 5)}.`);
        const v = T.v;
        if (v && v.n >= 3) {
          const rec = `${me} are ${record(v, soccer)} in their last ${v.n} ${where(s)}, ${one(v.gf)} ${unit} for and ${one(v.ga)} against a game`;
          if (need === "win" && v.w <= 1) no(2, `${rec}.`);
          else if (need === "avoid" && v.l * 2 >= v.n) no(2, `${rec}.`);
          else if (v.w >= v.n - 1) yes(1, `${rec}.`);
        }
        if (soccer && T.ns >= 3 && T.tf != null) {
          const shots = `${me} have had ${one(T.tf)} shots on target a game and allowed ${one(T.ta)} (${one(T.sf)} shots to ${one(T.sa)}, ${T.ns} games with stats)`;
          if (T.tf < T.ta) no(big, `${shots}, so they are being out-played.`);
          else if (T.tf - T.ta >= 2) yes(1, `${shots}.`);
          if (T.w * 2 > T.n && T.tf <= T.ta) no(1, `${me} have won ${T.w} of ${T.n} without creating more on target than they allow, so their results are running ahead of their play.`);
        }
        if (soccer && need === "win" && T.fts >= 2) no(2, `${me} failed to score in ${T.fts} of their last ${T.n}.`);
        if (l.m === "handicap" && l.l < 0) {
          const by = T.last.filter(([, , , f, a]) => f - a > -l.l).length;
          if (by <= 1) no(2, `${me} won by more than ${-l.l} in ${by} of their last ${T.last.length}; this bet needs that.`);
          else if (by * 3 >= T.last.length * 2) yes(1, `${me} won by more than ${-l.l} in ${by} of their last ${T.last.length}.`);
        }
        if (l.m === "handicap" && l.l > 0) {
          const heavy = T.last.filter(([, , , f, a]) => a - f > l.l).length;
          if (heavy >= 2) no(2, `${me} lost by more than ${l.l} in ${heavy} of their last ${T.last.length}.`);
        }
      }
      if (O) {
        const v = O.v;
        if (v && v.n >= 4) {
          const rec = `${them} are ${record(v, soccer)} in their last ${v.n} ${where(o)}`;
          if (v.l === 0) no(need === "win" ? 2 : 1, `${rec}: unbeaten there.`);
          else if (v.w === 0) yes(1, `${rec}: without a win there.`);
        }
        if (soccer && O.ns >= 3 && O.tf != null && O.w <= 1 && O.tf > O.ta + 1) no(1, `${them} have won ${O.w} of ${O.n} but out-shot their opponents on target (${one(O.tf)} to ${one(O.ta)} a game), so they are playing better than their results.`);
        if (soccer && T && T.ta != null && O.tf != null && O.tf >= 5 && T.ta >= 4) no(1, `${them} put ${one(O.tf)} shots on target a game and ${me} allow ${one(T.ta)}.`);
        if (soccer && need === "win" && T && O.fts === 0 && T.cs === 0 && O.n >= 5) no(1, `${them} scored in each of their last ${O.n} and ${me} kept no clean sheet in theirs, so ${me} will probably have to outscore them.`);
        if (soccer && O.fts >= 3) yes(1, `${them} failed to score in ${O.fts} of their last ${O.n}.`);
        // The tactical clash: the side that keeps the ball against a side that sits back and counters.
        if (soccer && need === "win" && T && T.pos >= 57 && O.pos != null && O.pos <= 45) no(1, `${me} keep the ball (${T.pos}% possession) and ${them} usually play without it (${O.pos}%): against a deep block and the counter, a side that dominates the ball often drops points.`);
      }
      const met = (t.h2h || []).map(([, , h, a]) => (s === "home" ? [h, a] : [a, h]));
      if (met.length >= 2) {
        const won = met.filter(([f, a]) => f > a).length; const lost = met.filter(([f, a]) => f < a).length;
        const list = (t.h2h || []).map(([d, , h, a]) => `${h}-${a} (${d.slice(0, 7)})`).join(", ");
        if (need === "win" && won === 0) no(1, `${me} have not beaten ${them} in their last ${met.length} meetings (${g.home} first: ${list}).`);
        else if (need === "avoid" && lost === met.length) no(1, `${me} lost all of their last ${met.length} meetings with ${them} (${g.home} first: ${list}).`);
        else if (won === met.length) yes(1, `${me} won all of their last ${met.length} meetings with ${them}.`);
      }
      if (g.rest_days && (g.sport === "basketball" || g.sport === "hockey")) {
        const r = g.rest_days;
        if (r[s] != null && r[s] <= 1.2 && !(r[o] != null && r[o] <= 1.2)) no(1, `${me} play the second night of a back-to-back and ${them} do not.`);
      }
      return done();
    }

    if (l.m === "winner" && l.s === "draw") {
      if (H && A && H.d != null) {
        if (H.n >= 5 && A.n >= 5 && H.d + A.d === 0) no(1, `Neither side has drawn in its last games (${g.home} ${record(H, true)}, ${g.away} ${record(A, true)}).`);
        else if (H.d + A.d >= 4) yes(1, `${H.d + A.d} of their last ${H.n + A.n} games together were draws.`);
        const open = (H.gf + H.ga + A.gf + A.ga) / 2;
        if (open >= 3.2) no(1, `Their games average ${one(open)} goals; draws are rarer in open games.`);
        else if (open <= 2.2) yes(1, `Their games average ${one(open)} goals; tight, low-scoring games draw more often.`);
        if (Math.abs((H.gf - H.ga) - (A.gf - A.ga)) >= 1.5) no(1, `The form gap is wide: ${g.home} ${one(H.gf - H.ga)} and ${g.away} ${one(A.gf - A.ga)} goal difference a game.`);
      }
      return done();
    }

    if (l.m === "total" && l.l != null) {
      const over = l.s === "over"; const L = l.l;
      const teams = [[g.home, H], [g.away, A]].filter(([, x]) => x);
      const k = teams.reduce((a, [, x]) => a + x.last.filter(([, , , f, a2]) => f + a2 > L).length, 0);
      const n = teams.reduce((a, [, x]) => a + x.last.length, 0);
      const avg = teams.map(([nm, x]) => `${nm} ${one(x.gf + x.ga)}`).join(", ");
      if (n >= 6) {
        const share = k / n; const text = `${k} of their last ${n} games went over ${L} (${unit} a game: ${avg}).`;
        if ((over && share <= 0.35) || (!over && share >= 0.65)) no(2, text);
        else if ((over && share >= 0.65) || (!over && share <= 0.35)) yes(1, text);
      }
      if (H && A) {
        const projected = (H.gf + A.ga) / 2 + (A.gf + H.ga) / 2;
        const text = `On recent scoring this game projects to about ${one(projected)} ${unit} (each side's scoring averaged with what the other concedes), against a line of ${L}.`;
        if ((over && projected < L - OFF_LINE[g.sport]) || (!over && projected > L + OFF_LINE[g.sport])) no(2, text);
        else if ((over && projected > L + OFF_LINE[g.sport]) || (!over && projected < L - OFF_LINE[g.sport])) yes(1, text);
        if (soccer && H.tf != null && A.tf != null) {
          const target = H.tf + A.tf;
          const text2 = `Together they put ${one(target)} shots on target a game.`;
          if ((over && target <= 7) || (!over && target >= 11)) no(1, text2);
          else if ((over && target >= 11) || (!over && target <= 7)) yes(1, text2);
        }
      }
      return done();
    }

    if (l.m === "btts" && H && A) {
      const yesBet = l.s === "yes";
      const both = [H, A].reduce((a, x) => a + x.last.filter(([, , , f, a2]) => f > 0 && a2 > 0).length, 0);
      const n = H.last.length + A.last.length;
      const text = `Both teams scored in ${both} of their last ${n} games together.`;
      if (n >= 6 && ((yesBet && both * 3 <= n) || (!yesBet && both * 3 >= n * 2))) no(2, text);
      else if (n >= 6 && ((yesBet && both * 3 >= n * 2) || (!yesBet && both * 3 <= n))) yes(1, text);
      for (const [nm, x, other, y] of [[g.home, H, g.away, A], [g.away, A, g.home, H]]) {
        if (x.fts >= 2) (yesBet ? no : yes)(yesBet ? 2 : 1, `${nm} failed to score in ${x.fts} of their last ${x.n}.`);
        if (y.cs >= 3) (yesBet ? no : yes)(1, `${other} kept ${y.cs} clean sheets in their last ${y.n}.`);
      }
      if (!yesBet && H.fts === 0 && A.fts === 0 && H.n >= 5 && A.n >= 5) no(2, `Both sides scored in every one of their last games (${H.n} and ${A.n}).`);
      return done();
    }
    return done();
  }

  // Side-by-side experimental estimate. Do not replace the calibrated board or placed-bet values.
  function v4Slip(picks, now) {
    const warnings = new Set(), seen = [], chances = [];
    for (const { g, l } of picks) {
      const v = g.v4;
      if (g.sport !== "soccer" || v?.version !== 1 || v.source !== "V4" || v.status !== "experimental"
          || Date.parse(g.kickoff) <= now || (g.state && g.state !== "pre")
          || !(Date.parse(v.issuedAt) <= now && now - Date.parse(v.issuedAt) <= 6 * 3600e3)
          || !Array.isArray(v.teams) || !Array.isArray(v.correlated) || !Array.isArray(v.p) || v.p.length !== 3 || !v.p.every(x => Number.isFinite(x) && x >= 0 && x <= 1)
          || Math.abs(v.p[0]+v.p[1]+v.p[2]-1) > .002) continue;
      for (const other of seen) {
        if (g.id === other.id) warnings.add("Same game");
        else if (v.teams.some(id => other.v4.teams.includes(id))) warnings.add("Shared team");
        else if (v.league === other.v4.league) warnings.add("Same league");
        else if ((v.correlated.includes(other.v4.league) || other.v4.correlated.includes(v.league)) &&
            Math.floor(Date.parse(g.kickoff)/86400000) === Math.floor(Date.parse(other.kickoff)/86400000))
          warnings.add("Historically correlated leagues");
      }
      seen.push(g);
      const side = ["home", "draw", "away"].indexOf(l.s);
      if (l.m === "winner" && side >= 0) chances.push(v.p[side]);
      if (l.m === "double_chance" && (side === 0 || side === 2)) chances.push(v.p[side] + v.p[1]);
    }
    if (!seen.length) return null;
    const chance = !warnings.size && chances.length === picks.length ? prod(chances) : null;
    const text = warnings.size ? "Correlation warning · " + [...warnings].join(", ") + ". The production estimate assumes independence. V4 withholds a joint estimate."
      : chance === null ? "V4 covers " + chances.length + " of " + picks.length + " legs. No joint estimate."
      : "Chance all win " + exact(chance) + (picks.length > 1 ? " assuming independence." : ".");
    return { chance, warnings: [...warnings], text: "V4 · Experimental · " + text +
      (seen.some(g => g.v4.heldBack) ? " V4 held back at least one game from its own selections." : "") };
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
      ...x, problems: problems(x.g, x.l, rules), started: x.g.state ? x.g.state !== "pre" : Date.parse(x.g.kickoff) <= now,
      band: band(history, x.g.sport, calKey(x.l), x.l.f), without: { chance: chance / x.l.c, price: price / x.l.p }, reasons: reasons(x.g, x.l, history),
      tech: matchup(x.g, x.l),
    }));
    // Most likely to break on form first; level reads go to the leg with the lower chance.
    const onForm = [...legs].sort((a, b) => b.tech.risk - a.tech.risk || a.l.c - b.l.c);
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
    // What the slip returns at the best price on offer for each leg (a book or an exchange after its fee).
    const bestPrice = prod(picks.map((x) => { const o = offersFor(x.l)[0]; return o ? Math.max(o.net, x.l.p) : x.l.p; }));
    const returns = chance * bestPrice;
    const losing = returns < MIN_RETURN;
    const level = started.length || hard.length >= 2 || (ratio !== null && ratio < 0.5) || chance < 0.005 || (losing && n >= 4) ? "avoid"
      : hard.length || soft.length || crowded.length || (ratio !== null && ratio < 0.85) || losing ? "change" : "play";
    const headline = started.length ? `${started.length === 1 ? "A game has" : `${started.length} games have`} already started`
      : { play: "ScoreVane would play this slip as it is", change: "Playable, but ScoreVane would change it", avoid: "ScoreVane would not play this slip" }[level];

    const say = [];
    const worst = onForm[0];
    if (worst.tech.risk > 0 && worst.tech.against.length) say.push(`On form and match-up, the leg most likely to break is ${worst.l.t} (${worst.g.home} v ${worst.g.away}): ${worst.tech.against[0].text.replace(/\.$/, "")}${worst.tech.against.length > 1 ? `, and ${worst.tech.against.length - 1} more point${worst.tech.against.length > 2 ? "s" : ""} against it below` : ""}.`);
    else if (legs.every((x) => x.tech.none)) say.push("There is no form on record for these games, so the slip can only be judged on price.");
    else say.push("On form and match-up, no leg stands out: nothing in the teams' recent games argues clearly against any of them.");
    const oneIn = chance >= 0.5 ? `${pct(chance)} of the time` : `about 1 time in ${Math.round(1 / chance)}`;
    const estimates = picks.filter((x) => x.l.e);
    say.push(`Your ${n} leg${n === 1 ? "" : "s"} pay ${estimates.length ? "about " : ""}${price.toFixed(2)}× and ScoreVane gives ${n === 1 ? "it" : "all of them together"} a ${exact(chance)} chance, ${oneIn}. `
      + `On average a slip like this returns ${(chance * price).toFixed(2)} per 1 staked: the bookmakers' margin, paid on every leg, takes about ${pct(Math.max(0, 1 - fair * price))} before ScoreVane's own adjustments.`);
    if (losing) say.push(`Even at the best price on offer for each leg, this slip returns ${returns.toFixed(2)} per 1 staked by ScoreVane's own chances, so over time it loses money: every leg pays the bookmakers' margin, and ${n > 1 ? `${n} legs multiply it` : "nothing here beats it"}. ${n >= 4 ? "Slips this long are what lost every week until 6 Dec. " : ""}The Value tab lists prices above the fair chance; a single or a double of those returns more than 1.`);
    else say.push(`At the best price on offer for each leg, this slip returns ${returns.toFixed(2)} per 1 staked by ScoreVane's chances: more than it costs, which is rare. Take those prices, not the first book's.`);
    if (estimates.length) say.push(`${estimates.length === 1 ? `${estimates[0].l.t} has` : `${estimates.length} legs have`} an estimated price, because ESPN does not price ${estimates.length === 1 ? "that bet" : "those bets"}: the chance is ScoreVane's, tested on past results, but the payout moves with what your bookmaker actually offers. ScoreVane's own slips use real prices only.`);
    if (started.length) say.push(`${started.map((x) => x.l.t).join(", ")} ${started.length === 1 ? "has" : "have"} kicked off since this page was built, so the slip cannot be placed as it is.`);
    if (hard.length || soft.length) {
      const list = [...hard, ...soft].map((x) => `${x.l.t} (${x.problems.map((p) => p.text).join("; ")})`);
      say.push(`${list.length === 1 ? "One leg" : `${list.length} legs`} would not make ScoreVane's list: ${list.join("; ")}.`);
    } else say.push("Every leg passed every check ScoreVane runs: its market held up in history, nothing keeps the backed side off slips, and each chance and price clears the floors.");
    if (crowded.length) say.push(`${crowded.map(([c, k]) => `${k} legs come from ${ctx.name ? ctx.name(c) : c}`).join(" and ")}; ScoreVane keeps at most ${rules.cap_mix} per competition, so one bad day in one league cannot sink the whole slip.`);
    if (engine) {
      if (ratio >= 0.97 && (hard.length || soft.length)) say.push(`On chance alone this is level with ScoreVane's best slip at ${price.toFixed(2)}× (${exact(engine.chance)}), but ScoreVane trusts its own list more: the checks your other legs failed look for risks the price does not show.`);
      else if (ratio >= 0.97) say.push(`At ${price.toFixed(2)}×, the best slip ScoreVane can build from this week's list has a ${exact(engine.chance)} chance; yours is as good as it gets for this payout.`);
      else say.push(`For the same payout of ${price.toFixed(2)}× or more, ScoreVane's best slip from this week's list has a ${exact(engine.chance)} chance with ${engine.picks.length} legs, ${(engine.chance / chance).toFixed(1)} times yours.`);
    } else if (price >= 1.01) say.push(`No slip of up to ${rules.max_legs} legs from ScoreVane's list reaches ${price.toFixed(2)}×, so it has nothing to compare at this price.`);
    if (n > 1) {
      const swapped = legs.filter((x) => x.swap);
      if (weakest.swap) say.push(`The weakest leg is ${weakest.l.t} at ${pct(weakest.l.c)}. ${weakest.swap.l.t} (${pct(weakest.swap.l.c)} at ${weakest.swap.l.p.toFixed(2)}) would lift the slip's chance to ${exact(weakest.swap.chance)} at ${weakest.swap.price.toFixed(2)}×.`);
      else say.push(`The weakest leg is ${weakest.l.t} at ${pct(weakest.l.c)}. Dropping it lifts the chance to ${exact(weakest.without.chance)} and the payout falls to ${weakest.without.price.toFixed(2)}×.`);
      if (swapped.length > 1) say.push(`${swapped.length} swaps are suggested below; together they keep the payout close and raise the chance.`);
      const mostLikely = dist.indexOf(Math.max(...dist));
      say.push(`Most likely ${mostLikely} of the ${n} legs win. The chance of losing on exactly one leg is ${exact(dist[n - 1])}, about ${(dist[n - 1] / chance).toFixed(1)} times the chance of winning, which is why long slips feel close so often.`);
    }
    return { v4: v4Slip(picks, now), n, price, chance, fair, expected: chance * price, bestPrice, returns, losing, margin: Math.max(0, 1 - fair * price), dist, legs, onForm, engine, ratio, level, headline, say, per, crowded };
  }

  /** A goals leg (total, both teams to score) needs this chance to be shown on Favourites. */
  const GOALS_MIN = 0.65;

  /**
   * The Favourites tab: in every competition, the games whose favourite is likeliest to win, `per` of
   * them, ranked by the engine's chance. One leg a game, its likelier side to win (never the draw), and
   * only games not started. Competitions come in order of their best favourite, grouped by sport.
   * With `dayOf` (kickoff → day) the `per` are counted each day instead of over the week, so a league
   * playing today shows its best game today even when its likeliest winners of the week play later.
   */
  function favourites(games, { per = 2, now = Date.now(), min = 0.5, goalsMin = GOALS_MIN, dayOf = null } = {}) {
    const byComp = new Map();
    const goalsBy = new Map();
    const best = (legs) => legs.reduce((a, b) => (b.c > a.c ? b : a), legs[0]);
    for (const g of games) {
      if (Date.parse(g.kickoff) <= now) continue;
      const day = dayOf ? dayOf(g.kickoff) : null;
      const k = `${g.sport}|${g.competition}|${day ?? ""}`;
      // Football only: a total or both-teams-to-score leg that is likely enough to sit beside the winners.
      // Elsewhere totals are priced near 50/50, so none would belong in a list of likely legs.
      if (g.sport === "soccer") {
        for (const m of ["total", "btts"]) {
          const ls = g.legs.filter((l) => l.m === m && l.c >= goalsMin);
          if (ls.length) goalsBy.set(k, [...(goalsBy.get(k) || []), { g, l: best(ls), key: key(g, best(ls)) }]);
        }
      }
      const sides = g.legs.filter((l) => l.m === "winner" && (l.s === "home" || l.s === "away"));
      if (!sides.length) continue;
      const l = best(sides);
      if (l.c < min) continue;
      byComp.set(k, [...(byComp.get(k) || []), { g, l, key: key(g, l) }]);
    }
    const comps = [...byComp.entries()].map(([k, xs]) => {
      const picks = xs.sort((a, b) => b.l.c - a.l.c || a.g.kickoff.localeCompare(b.g.kickoff)).slice(0, per);
      // The likeliest total and the likeliest both-teams-to-score leg in the competition, one of each at most.
      const pool = (goalsBy.get(k) || []).sort((a, b) => b.l.c - a.l.c);
      const goals = ["total", "btts"].map((m) => pool.find((x) => x.l.m === m)).filter(Boolean);
      return { sport: picks[0].g.sport, competition: picks[0].g.competition, day: dayOf ? dayOf(picks[0].g.kickoff) : null, best: picks[0].l.c, picks, goals };
    }).sort((a, b) => b.best - a.best);
    const sports = [];
    for (const c of comps) {
      let s = sports.find((x) => x.sport === c.sport);
      if (!s) { s = { sport: c.sport, comps: [] }; sports.push(s); }
      s.comps.push(c);
    }
    return sports;
  }

  /**
   * A round robin "by k": every slip of k legs from the n, the stake split evenly between them. It
   * returns something when at least k legs win, so it pays far more often than the full slip, and
   * pays less when everything wins. Per $1 in total: what it pays if all win, the chance of any
   * return and of a profit (simulated with a fixed seed, so the page and the tests agree), and the
   * average return at the engine's chances. Legs are {p, c}.
   */
  function roundRobin(legs, k, { trials = 20000, seed = 7 } = {}) {
    const n = legs.length;
    if (k < 1 || k > n) return null;
    const combos = [];
    (function pick(start, chosen) {
      if (chosen.length === k) { combos.push(chosen.slice()); return; }
      for (let i = start; i <= n - (k - chosen.length); i++) { chosen.push(i); pick(i + 1, chosen); chosen.pop(); }
    })(0, []);
    const each = 1 / combos.length;
    const pays = combos.map((cb) => cb.reduce((a, i) => a * legs[i].p, 1) * each);
    const avg = combos.reduce((a, cb) => a + cb.reduce((b, i) => b * legs[i].p * legs[i].c, 1) * each, 0);
    let s = seed >>> 0;
    const rand = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    let any = 0, profit = 0;
    const won = new Array(n);
    for (let t = 0; t < trials; t++) {
      let count = 0;
      for (let i = 0; i < n; i++) { won[i] = rand() < legs[i].c; if (won[i]) count++; }
      if (count < k) continue;
      any++;
      let back = 0;
      for (let j = 0; j < combos.length; j++) if (combos[j].every((i) => won[i])) back += pays[j];
      if (back > 1) profit++;
    }
    return { k, n, bets: combos.length, allWin: pays.reduce((a, x) => a + x, 0), any: any / trials, profit: profit / trials, avg };
  }

  /**
   * The least a slip must return per 1 staked, by the engine's chances at the best price on offer,
   * for Check my slip to call it playable (research/slip.py MIN_RETURN). Since 6 Dec 2026: the 10x slips
   * before it returned 0.66-0.86 by the engine's own chances.
   */
  const MIN_RETURN = 1;

  /** The least edge, against Pinnacle's fair chance, that the Value tab lists: 2% back per $1 on average. */
  const VALUE_MIN = 0.02;
  /** Above this the "edge" is far likelier a mismatched game or line than a real price, so it is left out. */
  const VALUE_MAX = 0.25;
  /** Books the page can bet at; Pinnacle is the yardstick, not a place to bet from the US. */
  const BETTABLE = ["draftkings", "betmgm", "fanduel", "betrivers", "espnbet", "hardrockbet", "ballybet", "betparx"];

  /**
   * The Value tab: legs where a book or exchange pays more than Pinnacle's margin-free chance says
   * the leg is worth. Pinnacle takes the sharpest bettors' money and moves to it, so its fair chance
   * is the best estimate there is; a price above it, taken before the close, is where long-run edge
   * comes from. edge = best price (after an exchange's taker fee) x fair chance - 1. Kelly is the
   * full Kelly share of a bankroll, (edge) / (price - 1); the page suggests a quarter of it.
   * Only games not started, legs with Pinnacle's price, and edges between VALUE_MIN and VALUE_MAX.
   */
  /** Every price a leg can be bet at, best first: the books, then the exchanges after their taker fee. */
  function offersFor(l, books = null) {
    const offers = [];
    const dk = (l.x && l.x.draftkings) || l.p;
    for (const b of BETTABLE) {
      if (books && !books.includes(b)) continue;
      const price = b === "draftkings" ? dk : l.x && l.x[b];
      if (price > 1) offers.push({ book: b, price, net: price });
    }
    for (const [b, c] of Object.entries(l.ex || {})) {
      if (!(c > 0 && c < 1) || !BOOKS[b] || (books && !books.includes(b))) continue;
      const taker = exchangePrice(c, BOOKS[b].taker).net;
      const maker = exchangePrice(c, BOOKS[b].maker).net;
      offers.push({ book: b, price: 1 / c, net: taker, cents: c, maker });
    }
    return offers.sort((a, b) => b.net - a.net);
  }

  /**
   * The best value bets to start a slip from: the top `n` by edge, from different games. Each one
   * returns more than 1 per 1 staked at its best price, so together they do too; past two or three
   * the edges are small beside the margin of a single bad leg, so the button loads two.
   */
  function valueStart(games, { now = Date.now(), n = 2, books = null } = {}) {
    const out = [];
    const ids = new Set();
    for (const v of valueBets(games, { now, books })) {
      if (ids.has(v.g.id)) continue;
      ids.add(v.g.id); out.push(v);
      if (out.length === n) break;
    }
    return out;
  }

  function valueBets(games, { now = Date.now(), min = VALUE_MIN, max = VALUE_MAX, books = null } = {}) {
    const out = [];
    for (const g of games) {
      if (!(Date.parse(g.kickoff) > now) || (g.xat && !(now - Date.parse(g.xat) <= 30 * 3600000))) continue;
      for (const l of g.legs) {
        if (!(l.pf > 0 && l.pf < 1) || l.e) continue;
        const offers = offersFor(l, books);
        if (!offers.length) continue;
        const best = offers[0];
        const edge = best.net * l.pf - 1;
        if (edge < min || edge > max) continue;
        out.push({ key: key(g, l), g, l, fair: l.pf, offers, best, edge, kelly: edge / (best.net - 1),
          worth: offers.filter((o) => o.net * l.pf - 1 >= min).map((o) => o.book) });
      }
    }
    return out.sort((a, b) => b.edge - a.edge);
  }

  function upcomingKeys(keys, board, blocked, time) {
    return keys.filter(key => {
      const game = board.get(key)?.g;
      return game && !blocked.has(String(game.id)) && Date.parse(game.kickoff) > time;
    });
  }
  return { upcomingKeys, v4Slip, key, calKey, goals, valueBets, valueStart, offersFor, MIN_RETURN, VALUE_MIN, BETTABLE, problems, passes, distribution, band, bestOf, bestFor, reasons, evaluate, fair, legsFrom, scoreLeg, liveGame, liveLeg, matchup, lastText, americanOf, readPrice, readCents, exchangePrice, placedBet, UNKNOWN_PRICE, money, worth, slipCost, favourites, roundRobin, BOOKS };
})();

if (typeof document === "object" && document.getElementById("bs-data")) (async () => {
  // The board is on the page, or (ScoreVane) its own file named in data-src, so the page paints before
  // the board's megabyte arrives; the list says so meanwhile.
  const dataEl = document.getElementById("bs-data");
  let D;
  if (dataEl.dataset.src) {
    const list = document.getElementById("bs-list");
    if (list) list.innerHTML = '<p class="empty" role="status">Loading this week\'s games…</p>';
    try {
      const r = await fetch(dataEl.dataset.src);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      D = await r.json();
    } catch {
      if (list) list.innerHTML = '<p class="empty" role="alert">This week\'s games could not be loaded. Reload the page to try again.</p>';
      return;
    }
  } else D = JSON.parse(dataEl.textContent);
  const E = SLIP_ENGINE;
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (m) => `&#${m.charCodeAt(0)};`);
  const pct = (x) => `${Math.round(x * 100)}%`;
  const exact = (x) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
  const times = (x) => `${x >= 100 ? x.toFixed(0) : x.toFixed(x >= 10 ? 1 : 2)}×`;
  // Every time and date in the viewer's own time zone; the board holds UTC instants.
  const pad2 = (n) => String(n).padStart(2, "0");
  const clock = (iso) => { const d = new Date(iso); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  const dayOf = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  const dayName = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const shortDay = (iso) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const name = (code) => D.names[code] || code;
  const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
  /**
   * A competition's flag: its country's, from the code's prefix (ger.2 is Germany), England's and
   * Scotland's own, Europe's for UEFA's, Canada's for the CFL and the USA's for the other American
   * leagues, which have no prefix. None for a code not listed.
   */
  const FLAGS = { arg: "AR", aus: "AU", aut: "AT", bel: "BE", bra: "BR", chi: "CL", den: "DK", esp: "ES", fra: "FR", ger: "DE", gre: "GR", ita: "IT", jpn: "JP", ksa: "SA", ned: "NL", nor: "NO", por: "PT", rsa: "ZA", swe: "SE", tur: "TR", usa: "US", uefa: "EU", cfl: "CA" };
  const SUBDIVISION = { eng: "gbeng", sco: "gbsct" };
  function flagOf(code) {
    const pre = String(code).split(".")[0];
    if (SUBDIVISION[pre]) return String.fromCodePoint(0x1f3f4, ...[...SUBDIVISION[pre]].map((c) => 0xe0000 + c.charCodeAt(0)), 0xe007f);
    const iso = FLAGS[pre] || (String(code).includes(".") ? "" : "US");
    return iso ? String.fromCodePoint(...[...iso].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "";
  }
  /** A competition as HTML: its flag, then its name. */
  const league = (code) => { const f = flagOf(code); return `${f ? `<span class="flag" aria-hidden="true">${f}</span> ` : ""}${esc(name(code))}`; };
  const TAG_NAME = { injury: "Injury", ban: "Ban", coach: "Coach", fans: "Fan unrest", crisis: "Crisis" };
  const LANG_NAME = { it: "Italian", es: "Spanish", de: "German", fr: "French", nl: "Dutch", pt: "Portuguese", tr: "Turkish", no: "Norwegian", sv: "Swedish", da: "Danish", el: "Greek" };
  /** The Analyst's chance for a leg from its home/draw/away and expected goals, or null where it has none. */
  function anChance(g, l) {
    const a = g.an;
    if (!a) return null;
    const [h, d, w] = a.p;
    if (l.m === "winner") return l.s === "home" ? h : l.s === "away" ? w : l.s === "draw" ? d : null;
    if (l.m === "double_chance") return l.s === "home" ? h + d : l.s === "away" ? w + d : null;
    const pois = (k, m) => { let p = Math.exp(-m); for (let i = 1; i <= k; i++) p *= m / i; return p; };
    if ((l.m === "total" || l.m === "total_est") && l.l != null) {
      const m = a.g[0] + a.g[1]; let under = 0;
      for (let k = 0; k <= Math.floor(l.l); k++) under += pois(k, m);
      return l.s === "over" ? 1 - under : l.s === "under" ? under : null;
    }
    if (l.m === "btts" || l.m === "btts_est") {
      const yes = (1 - Math.exp(-a.g[0])) * (1 - Math.exp(-a.g[1]));
      return l.s === "yes" ? yes : l.s === "no" ? 1 - yes : null;
    }
    return null;
  }
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  /** The two teams' last meetings (research/matchup.py) as small score boards, as on the Picks tab. */
  function meetingsList(g) {
    const h2h = ((g.tech && g.tech.h2h) || []).slice(0, 4);
    if (!h2h.length) return "";
    const mark = (x, y) => (x > y ? "won" : x < y ? "lost" : "");
    const box = (x, y) => (x > y ? "win" : x < y ? "lose" : "");
    const one = ([d, hosted, h, a, venue]) => {
      const [first, f, second, x] = hosted ? [g.home, h, g.away, a] : [g.away, a, g.home, h];
      return `<li><span class="h ${mark(f, x)}">${esc(first)}</span><span class="board"><span class="${box(f, x)}">${esc(f)}</span><span class="${box(x, f)}">${esc(x)}</span></span><span class="w ${mark(x, f)}">${esc(second)}</span><span class="when">${esc(MONTHS[Number(d.slice(5, 7)) - 1] || "")} ${esc(d.slice(0, 4))}${venue ? ` · ${esc(venue)}` : ""}</span></li>`;
    };
    return `<div class="mt"><div class="mt-head">Last meetings</div><ul>${h2h.map(one).join("")}</ul></div>`;
  }
  function metLine(g) {
    return meetingsList(g) + simLine(g);
  }
  /** Each side's record at this venue since 2019 against sides like the opponent (research/matchup.py Strength). */
  /** Each side's record since 2019, home or away as in this game, against sides about as strong as today's opponent (weekly.ts similarText). */
  function simLine(g) {
    const sim = (g.tech && g.tech.sim) || {};
    const one = (r, who, where, them) => (r ? `<div class="met">${esc(who)} ${where} since 2019, against sides as strong as ${esc(them)}: <b>won ${esc(r.w)}</b>${r.d ? `, drew ${esc(r.d)}` : ""}, lost ${esc(r.l)}</div>` : "");
    const parts = [one(sim.home, g.home, "at home", g.away), one(sim.away, g.away, "away", g.home)].filter(Boolean);
    return parts.length ? `<div class="muted small meetings">${parts.join("")}</div>` : "";
  }
  /** A side's last five league results, oldest first; the latest, on the right, is underlined. */
  const FORM_TIP = "Last five league games this season, oldest first: the underlined letter on the right is the latest.";
  const AWAY_FORM_TIP = "Last five league games this season, newest first: the underlined letter on the left is the latest.";
  // The away side's form reads newest first, so both sides' latest games sit next to the "v";
  // a Favourites pick on the away side reads the same way, so a team's form always reads alike.
  const formSpan = (f, away) => {
    if (!f) return "–";
    const shown = away ? [...f].reverse() : [...f];
    const now = away ? 0 : shown.length - 1;
    return `<span class="wl f5" title="${away ? AWAY_FORM_TIP : FORM_TIP}">${shown.map((r, i) => `<i class="r${esc(r)}${i === now ? " now" : ""}">${esc(r)}</i>`).join("")}</span>`;
  };
  function anLine(g) {
    if (!g.an) return "";
    return `<div class="muted small">Analyst${g.an.c ? " (line-ups confirmed)" : ""}: ${esc(g.home)} ${pct(g.an.p[0])} · draw ${pct(g.an.p[1])} · ${esc(g.away)} ${pct(g.an.p[2])}</div>`;
  }
  /** A game's local headlines, both teams together, newest first; a story naming both teams once. */
  function pressItems(g) {
    const seen = new Set(); const out = [];
    for (const side of ["home", "away"]) for (const it of (g.press && g.press[side]) || []) if (!seen.has(it.u)) { seen.add(it.u); out.push(it); }
    return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  }
  const translate = (u) => `https://translate.google.com/translate?sl=auto&tl=en&u=${encodeURIComponent(u)}`;
  function pressList(items) {
    return `<ul class="press">${items.map((it) => `<li><span class="when">${esc(shortDay(it.at))} ${esc(clock(it.at))} · ${esc(it.p)}</span><a href="${esc(it.u)}" target="_blank" rel="noopener noreferrer"${it.lang !== "en" ? ` lang="${esc(it.lang)}"` : ""}>${esc(it.t)}</a>${it.tags.map((t) => `<span class="ptag ${esc(t)}">${esc(TAG_NAME[t] || t)}</span>`).join("")}${it.lang !== "en" ? `<a class="tr" href="${esc(translate(it.u))}" target="_blank" rel="noopener noreferrer">Translate${LANG_NAME[it.lang] ? ` from ${esc(LANG_NAME[it.lang])}` : ""}</a>` : ""}</li>`).join("")}</ul>`;
  }
  function pressBlock(g) {
    const items = pressItems(g);
    if (!items.length) return "";
    const tagged = [...new Set(items.flatMap((it) => it.tags))].map((t) => TAG_NAME[t] || t);
    return `<details class="bs-press"><summary>Local press · ${items.length} headline${items.length === 1 ? "" : "s"}${tagged.length ? ` · <b>${esc(tagged.join(", "))}</b>` : ""}</summary>${pressList(items)}</details>`;
  }
  /** Check my slip: what the papers in each slip game's country said in the week before it. */
  function pressCard(r) {
    if (!D.press) return "";
    const games = [...new Map(r.legs.map((x) => [x.g.id, x.g])).values()];
    const rows = games.map((g) => [g, pressItems(g)]).filter(([, items]) => items.length);
    const none = games.length - rows.length;
    return `<div class="card bs-presscard"><h3>Local press on your games</h3>
      <p class="muted small">Headlines from each league's own papers in the week before kickoff, in their own language, read ${esc(shortDay(D.press.built))} ${esc(clock(D.press.built))}. Tags mark injuries, bans, the coach, fan unrest and a crisis. In football, fan unrest, a coach under threat or a crisis keeps the side it names off ScoreVane's slips, like a cold run (shown with the leg's other reasons); injuries and bans are shown only. No headline changes a chance, and the hold is untested: the track record scores the legs it holds, so it can be dropped if they win as often as their price says.</p>
      ${rows.length ? rows.map(([g, items]) => `<div class="bs-pressgame"><b>${esc(g.home)} v ${esc(g.away)}</b> <span class="muted small">${league(g.competition)}</span>${pressList(items)}</div>`).join("") : `<p class="muted small">No headline named these teams this week.</p>`}
      ${rows.length && none ? `<p class="muted small">${none} other game${none === 1 ? "" : "s"} on the slip had no headline naming either team.</p>` : ""}</div>`;
  }
  const sportName = (s) => (typeof SI_SPORT === "function" ? SI_SPORT(s, D.sports[s] || s) : D.sports[s] || s);
  const MARKETS = [["winner", "Winner"], ["double_chance", "Double chance"], ["handicap", "Handicap"], ["total", "Total"], ["btts", "Both teams to score"]];
  const marketName = Object.fromEntries(MARKETS);
  const SIDES = ["home", "draw", "away", "over", "under", "yes", "no"];
  const US_SIDES = ["away", "home", "draw", "over", "under", "yes", "no"];
  const rules = D.rules;
  const now = () => Date.now();

  const byKey = new Map();
  for (const g of D.board.games) for (const l of g.legs) byKey.set(E.key(g, l), { g, l, key: E.key(g, l) });
  const cands = [...byKey.values()].filter((x) => E.passes(x.g, x.l, rules));
  const state = { sport: "all", day: "", comps: new Set(), q: "", only: false };
  let slip = [];
  let note = "";
  let evaluated = null;
  try { slip = (JSON.parse(localStorage.getItem("bs-slip") || "[]") || []).filter((k) => byKey.has(k)); } catch { slip = []; }
  /**
   * The slip is kept in this browser and, on a site that keeps it (LeagueCred's admin page, ScoreVane), there too (D.slip), so
   * the phone and the computer show the same one. A change is sent a moment after it is made; the
   * site's copy is read when the page opens and whenever the reader comes back to it. A change not
   * yet sent wins over the site's copy, so nothing picked is lost to a slow connection.
   */
  let unsent = false;
  try { unsent = localStorage.getItem("bs-unsent") === "1"; } catch {}
  let sending;
  const markUnsent = (on) => { unsent = on; try { localStorage.setItem("bs-unsent", on ? "1" : "0"); } catch {} };
  const save = () => {
    try { localStorage.setItem("bs-slip", JSON.stringify(slip)); } catch {}
    if (!D.slip) return;
    markUnsent(true);
    clearTimeout(sending);
    sending = setTimeout(push, 600);
  };
  async function push() {
    const sent = [...slip];
    try {
      const r = await fetch(D.slip, { method: "PUT", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ legs: sent }) });
      if (r.ok && sent.join() === slip.join()) markUnsent(false);
    } catch {}
  }
  async function pull() {
    if (!D.slip) return;
    if (unsent) { push(); return; }
    try {
      const r = await fetch(D.slip, { credentials: "same-origin", cache: "no-store" });
      if (!r.ok) return;
      const keys = ((await r.json()).legs || []).filter((k) => byKey.has(k));
      if (unsent || keys.join() === slip.join()) return;
      const had = slip.length;
      slip = keys; order();
      try { localStorage.setItem("bs-slip", JSON.stringify(slip)); } catch {}
      note = ""; drawSlip(); syncButtons();
      if (evaluated) $("bs-stale").hidden = false;
      if (!had && slip.length && !phone()) setOpen(true);
    } catch {}
  }
  /**
   * What was typed in the "Placed it?" card, per book and leg ({price, spent, fee}), plus each
   * sportsbook's slip price and the exchanges' maker box. Kept in this browser until the bet is saved.
   */
  /**
   * The books the Placed it? card offers (D.placeBooks): the owner's dashboard keeps BetMGM and the two
   * exchanges, the public site lists the US sportsbooks too, so a member names their own.
   */
  const PLACE = (Array.isArray(D.placeBooks) ? D.placeBooks : ["betmgm", "kalshi", "polymarket"]).filter((k) => E.BOOKS[k]);
  const SPORTSBOOKS = PLACE.filter((k) => !E.BOOKS[k].exchange);
  const fresh = () => ({ ...Object.fromEntries(PLACE.map((k) => [k, {}])), slip: {}, maker: {} });
  let typed = fresh();
  try { const t = JSON.parse(localStorage.getItem("bs-typed2") || "null"); if (t && typeof t === "object" && t.slip) typed = { ...fresh(), ...t }; } catch { typed = fresh(); }
  const saveTyped = () => { try { localStorage.setItem("bs-typed2", JSON.stringify(typed)); } catch {} };
  let book = PLACE[0];
  try { const b = localStorage.getItem("bs-book"); if (b && PLACE.includes(b)) book = b; } catch {}
  /** The sportsbook the side slip saves at: the chosen book when it is one, else the first listed. */
  const sideBook = () => (E.BOOKS[book].exchange ? SPORTSBOOKS[0] : book);
  /** "BetMGM", or "your book" for another book, in a sentence. */
  const bookWord = (bk = book) => (E.BOOKS[bk].other ? "your book" : E.BOOKS[bk].name);
  /** A price as a sportsbook shows it; 1.00 has no American form, so it stays decimal. */
  const us = (p) => E.americanOf(p) || p.toFixed(2);

  /**
   * Whose prices the page shows: the "Prices from" row under the tabs, kept in this browser. Every
   * leg's price on Picks, Favourites, Value and Build a slip is the best among the chosen books, a
   * sportsbook's own or an exchange's after its taker fee; a slip's is the best one sportsbook that
   * prices every leg, since a slip is placed at one book. DraftKings' is the board's own (ESPN's
   * feed), and the engine's estimate stands in for it where ESPN has none. Pinnacle is there to
   * compare: it takes no bets from the US.
   */
  const PRICE_BOOKS = [["draftkings", "DraftKings"], ["betmgm", "BetMGM"], ["fanduel", "FanDuel"], ["betrivers", "BetRivers"], ["espnbet", "theScore Bet"], ["hardrockbet", "Hard Rock Bet"], ["ballybet", "Bally Bet"], ["betparx", "betPARX"], ["pinnacle", "Pinnacle"], ["kalshi", "Kalshi"], ["polymarket", "Polymarket"]];
  /**
   * European books (books.ts EU_BOOKS), soccer only, behind their own switch, off until turned on and
   * then kept in this browser: none takes bets in a US state. Added to whichever books are chosen.
   */
  const EU = Array.isArray(D.books && D.books.eu) ? D.books.eu : [];
  // Until the reader picks, on for a reader outside the US and its territories (ScoreVane tells the page
  // their country as data-country, then sends sv:country); off where the country is unknown.
  const US_LIKE = ["US", "PR", "GU", "VI", "AS", "MP"];
  const abroad = () => { const c = document.documentElement.dataset.country; return !!c && !US_LIKE.includes(c); };
  const euSaved = () => { try { return localStorage.getItem("px-eu"); } catch { return null; } };
  let euOn = euSaved() === null ? abroad() : euSaved() === "1";
  document.addEventListener("sv:country", () => { if (euSaved() === null && abroad() !== euOn) { euOn = abroad(); redrawPrices(); } });
  const bookName = (k) => (PRICE_BOOKS.find(([b]) => b === k) || [k, (D.books && D.books.names && D.books.names[k]) || k])[1];
  let chosen = PRICE_BOOKS.map(([k]) => k);
  /** The books a price may come from: the chosen ones, and the European ones when switched on. */
  const pool = () => (euOn && EU.length ? [...chosen, ...EU] : chosen);
  try { const c = JSON.parse(localStorage.getItem("px-books") || "null"); const ok = Array.isArray(c) ? c.filter((k) => PRICE_BOOKS.some(([b]) => b === k)) : []; if (ok.length) chosen = ok; } catch {}
  const allChosen = () => chosen.length === PRICE_BOOKS.length;
  const isExchange = (k) => !!(E.BOOKS[k] && E.BOOKS[k].exchange);
  /** A sportsbook's decimal price for a leg, or null; exchanges have none (see quotes). */
  const priceAt = (l, k) => { if (isExchange(k)) return null; const p = k === "draftkings" ? (l.x && l.x.draftkings) || l.p : l.x && l.x[k]; return p > 1 ? p : null; };
  /** A leg's price at each chosen book, best first, as {book, price, net, cents?, est?}: net is what $1 returns, after an exchange's fee. */
  function quotes(l) {
    const out = [];
    for (const k of pool()) {
      if (isExchange(k)) { const c = l.ex && l.ex[k]; if (c > 0 && c < 1) out.push({ book: k, price: 1 / c, net: E.exchangePrice(c, E.BOOKS[k].taker).net, cents: c }); continue; }
      const p = priceAt(l, k);
      if (p) out.push({ book: k, price: p, net: p, est: k === "draftkings" && !(l.x && l.x.draftkings) && !!l.e });
    }
    return out.sort((a, b) => b.net - a.net);
  }
  const bestQuote = (l) => quotes(l)[0] || null;
  /** A quote as text: "FanDuel -150", "Kalshi 60¢", "DraftKings about +120". */
  const quoteText = (q) => `${bookName(q.book)} ${q.cents ? `${Math.round(q.cents * 100)}¢` : `${q.est ? "about " : ""}${us(q.price)}`}`;
  /** A quote's price as a number: decimal, after the fee for an exchange, ≈ when estimated. */
  const quoteNum = (q) => `${q.est ? "≈" : ""}${q.net.toFixed(2)}`;
  /** How far a quote pays above Pinnacle's margin-free chance, where there is one and it does. */
  const aboveSharp = (l, q) => (q && l.pf && q.net * l.pf > 1 ? ` · ${((q.net * l.pf - 1) * 100).toFixed(1)}% above Pinnacle` : "");
  /** The best price for a whole slip at one chosen sportsbook that prices every leg, as {book, price}, or null. */
  function slipBook(ls) {
    let top = null;
    for (const k of pool()) {
      const ps = ls.map((l) => priceAt(l, k));
      if (!ls.length || ps.some((p) => !p)) continue;
      const price = ps.reduce((a, b) => a * b, 1);
      if (!top || price > top.price) top = { book: k, price, est: k === "draftkings" && ls.some((l) => l.e && !(l.x && l.x.draftkings)) };
    }
    return top;
  }
  const noneText = () => (pool().length === 1 ? `No ${bookName(pool()[0])} price` : "None of your books prices it");
  /**
   * The price filled in for a leg at a sportsbook, so nothing has to be typed: BetMGM's from this
   * morning where it had one, else DraftKings' (not an estimated one). Exchanges stay blank: each leg there is a trade of
   * its own, so only the legs actually traded get a price.
   */
  // An estimated (≈) price is no book's price, so a leg with only that is left to type.
  const autoPrice = (x, bk = book) => {
    const p = E.BOOKS[bk].exchange ? null : priceAt(x.l, bk) || (x.l.e ? null : x.l.p);
    return p > 1 && E.readPrice(us(p)) ? us(p) : "";   // no usable price: left blank, so the leg saves at E.UNKNOWN_PRICE
  };

  /** The book names books.ts sends with the prices (leg.x), for the Value tab's offers. */
  const bookNames = (D.books && D.books.names) || {};
  const exAt = () => (D.exchanges?.fetched ? `${shortDay(D.exchanges.fetched)} ${clock(D.exchanges.fetched)}` : "");
  const pricedAt = (g) => (g.xat ? `${shortDay(g.xat)} ${clock(g.xat)}` : "");
  /** A game card button's price: the best among the chosen books, and whose it is when more than one book is chosen. */
  const oddPrice = (l) => {
    const q = bestQuote(l);
    const tag = q && (chosen.length > 1 || aboveSharp(l, q)) ? `<span class="bs-odd-x${aboveSharp(l, q) ? " sharp" : ""}">${esc(chosen.length > 1 ? quoteText(q) : "")}${esc(aboveSharp(l, q))}</span>` : "";
    return `<span class="bs-odd-p">${q ? quoteNum(q) : "–"}</span><span class="bs-odd-c">${pct(l.c)}</span>${q ? tag : `<span class="bs-odd-x">${esc(noneText())}</span>`}`;
  };

  const blocked = new Set();
  const started = (g) => !(Date.parse(g.kickoff) > now());
  const available = keys => E.upcomingKeys(keys, byKey, blocked, now());
  const status = (x) => (E.passes(x.g, x.l, rules) ? "ok" : x.l.e && !E.problems(x.g, x.l, rules).length ? "est" : (x.g.hold?.[x.l.s === "home" || x.l.s === "away" ? x.l.s : "total"] || []).length ? "held" : "off");
  const tipOf = (x) => {
    const p = E.problems(x.g, x.l, rules);
    const est = x.l.e ? ". Estimated price: ESPN does not price this bet, so check your bookmaker's" : "";
    const qs = quotes(x.l);
    const at = [pricedAt(x.g) && `books ${pricedAt(x.g)}`, x.l.ex && exAt() && `exchanges ${exAt()}`].filter(Boolean).join(", ");
    return `${x.l.t}: ${pct(x.l.c)} chance${est}${p.length ? `. Not on ScoreVane's list: ${p.map((q) => q.text).join("; ")}` : x.l.e ? "" : ". Passed every check"}. ${qs.length ? `Prices${at ? ` (${at})` : ""}: ${qs.map((q) => `${quoteText(q)}${q.cents ? ` (${q.net.toFixed(2)} after fee)` : ""}`).join(", ")}` : noneText()}`;
  };

  function toggle(k) {
    const x = byKey.get(k);
    if (!x || (!slip.includes(k) && !available([k]).length)) return;
    note = "";
    const was = slip.length;
    if (slip.includes(k)) slip = slip.filter((s) => s !== k);
    else {
      const same = slip.find((s) => byKey.get(s).g.id === x.g.id);
      if (same) { slip = slip.filter((s) => s !== same); note = `Swapped ${byKey.get(same).l.t} for ${x.l.t}: one leg per game, because two legs of one game win or lose together.`; }
      slip.push(k);
    }
    order(); save(); drawSlip(); syncButtons();
    if (evaluated) $("bs-stale").hidden = false;
    // On a phone the open slip would cover the games, so there it stays a bar that nudges.
    if (slip.length >= was && slip.length) { if (!was && !phone()) setOpen(true); else if (!isOpen()) pulse(); }
  }

  /**
   * The slip sits on the page itself, outside the tabs, so it follows the reader to every tab. It
   * opens on the first pick and remembers being collapsed; collapsed, it is a tab on the right edge
   * (a bar along the bottom on a phone) with the legs and the payout.
   */
  const slipBox = $("bs-slip");
  document.body.append(slipBox);
  const isOpen = () => slipBox.classList.contains("open");
  const phone = () => matchMedia("(max-width:900px)").matches;
  function setOpen(on) {
    slipBox.classList.toggle("open", on);
    document.body.classList.toggle("slip-open", on);
    $("bs-tab").setAttribute("aria-expanded", on);
    try { localStorage.setItem("bs-open", on ? "1" : "0"); } catch {}
  }
  function pulse() { const t = $("bs-tab"); t.classList.remove("pulse"); void t.offsetWidth; t.classList.add("pulse"); }
  let startOpen = false;
  try { startOpen = localStorage.getItem("bs-open") === "1"; } catch {}
  $("bs-tab").addEventListener("click", () => { setOpen(true); $("bs-collapse").focus(); });
  $("bs-collapse").addEventListener("click", () => { setOpen(false); $("bs-tab").focus(); });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && isOpen() && slipBox.contains(document.activeElement)) { setOpen(false); $("bs-tab").focus(); } });

  function filtered() {
    const q = state.q.trim().toLowerCase();
    return D.board.games.filter((g) => !started(g) && (state.sport === "all" || g.sport === state.sport) && (!state.day || dayOf(g.kickoff) === state.day)
      && (!state.comps.size || state.comps.has(g.competition))
      && (!q || `${g.home} ${g.away} ${name(g.competition)}`.toLowerCase().includes(q))
      && (!state.only || g.legs.some((l) => E.passes(g, l, rules))));
  }

  function gameCard(g) {
    const off = started(g);
    // US games read away @ home, as US sites and broadcasters write them; soccer reads home v away.
    // The pick buttons follow the same order, so the away side's button comes first in a US game.
    const us = g.sport !== "soccer";
    const order = us ? US_SIDES : SIDES;
    const groups = MARKETS.map(([m, label]) => {
      const legs = g.legs.filter((l) => l.m === m && (!state.only || E.passes(g, l, rules))).sort((a, b) => Math.abs(a.l ?? 0) - Math.abs(b.l ?? 0) || order.indexOf(a.s) - order.indexOf(b.s));
      if (!legs.length) return "";
      return `<div class="bs-mkt"><span class="mkt">${label}</span><div class="bs-odds">${legs.map((l) => {
        const x = byKey.get(E.key(g, l));
        return `<button type="button" class="bs-odd ${status(x)}" data-key="${esc(x.key)}" aria-pressed="${slip.includes(x.key)}"${off ? " disabled" : ""} data-tip="${esc(tipOf(x))}"><span class="bs-odd-t">${esc(l.t)}</span>${oddPrice(l)}</button>`;
      }).join("")}</div></div>`;
    }).join("");
    const [first, second] = us ? ["away", "home"] : ["home", "away"];
    const form = g.form ? ` · ${formSpan(g.form[first])} ${us ? "@" : "v"} ${formSpan(g.form[second], true)}` : "";
    const out = [[g.home, g.key_out?.home], [g.away, g.key_out?.away]].filter(([, n]) => n && n.length).map(([t, n]) => `<b class="who">${esc(t)}</b>: ${esc(n.join(", "))}`);
    // Each side's place in its league table, when the game is a league game ("4th of 20").
    const place = (side) => (g.rank?.[side] && g.rank.of ? `<span class="bs-rank" data-tip="${esc(`${side === "home" ? g.home : g.away}: ${ordinal(g.rank[side])} of ${g.rank.of} in the table`)}">${ordinal(g.rank[side])} of ${g.rank.of}</span>` : "");
    return `<article class="bs-game${off ? " started" : ""}"><div class="bs-game-head"><span class="time">${esc(clock(g.kickoff))}</span><div><div class="team bs-teams"><span class="bs-side">${esc(g[first])}${place(first)}</span><span class="muted bs-sep">${us ? "@" : "v"}</span><span class="bs-side">${esc(g[second])}${place(second)}</span></div>
      <div class="muted small bs-meta">${esc(sportName(g.sport))} · ${league(g.competition)}${form}${out.length ? ` · Out: ${out.join(" · ")}` : ""}${off ? " · started" : ""}</div>${metLine(g)}${anLine(g)}${pressBlock(g)}</div></div>${groups}</article>`;
  }

  function drawList() {
    const games = filtered();
    const by = new Map();
    for (const g of games) by.set(dayOf(g.kickoff), [...(by.get(dayOf(g.kickoff)) || []), g]);
    const gone = D.board.games.filter(started).length;
    $("bs-shown").textContent = `${games.length} game${games.length === 1 ? "" : "s"}${gone ? ` · ${gone} already started, hidden` : ""}`;
    // Each day on its own, and within it the games league by league (by name), each league in kickoff order.
    // Each league folds on its own (its heading is a button); a shut league stays shut while the filters change.
    const byLeague = (d, gs) => [...gs.reduce((m, g) => m.set(g.competition, [...(m.get(g.competition) || []), g]), new Map())].sort((a, b) => name(a[0]).localeCompare(name(b[0])))
      .map(([c, xs]) => {
        const k = `${d}|${c}`; const open = !shutLeagues.has(k);
        return `<section class="bs-lgs${open ? "" : " shut"}" data-lg="${esc(k)}"><h4 class="bs-lg"><button type="button" class="bs-lg-toggle" aria-expanded="${open}"><span class="day-arrow" aria-hidden="true"></span><span>${league(c)}</span><span class="bs-lg-n">${xs.length} game${xs.length === 1 ? "" : "s"}</span></button></h4><div class="bs-games">${xs.sort((a, b) => a.kickoff.localeCompare(b.kickoff)).map(gameCard).join("")}</div></section>`;
      }).join("");
    // Only open days are drawn: each day's games are drawn when it is opened (a Saturday has 300), so the
    // page shows today's games without first building every card of the week. Its count is on the day.
    lazy = new Map([...by].map(([d, gs]) => [d, () => byLeague(d, gs)]));
    $("bs-list").innerHTML = games.length ? [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([d, gs]) => `<div class="day" data-day="${esc(d)}" data-count="${gs.length}" data-unit="game"><h3>${esc(dayName(d))}</h3><div class="bs-day-body"></div></div>`).join("")
      : `<p class="empty">No game matches these filters.</p>`;
    setTimeout(fillOpen); // after the folds have chosen which day starts open
  }

  let lazy = new Map();
  // Shut leagues are kept on this device (by day and league), so a league shut once stays shut on the
  // next visit; days already past are dropped.
  const shutLeagues = (() => {
    try { const today = new Date().toISOString().slice(0, 10); return new Set((JSON.parse(localStorage.getItem("bs-shut-lg")) || []).filter((k) => String(k).slice(0, 10) >= today)); } catch { return new Set(); }
  })();
  const keepShut = () => { try { localStorage.setItem("bs-shut-lg", JSON.stringify([...shutLeagues])); } catch {} };
  // A league's heading opens or shuts it. Shutting one whose heading is stuck at the top brings the
  // next league up under it, instead of leaving the reader far down the page.
  if ($("bs-list")) $("bs-list").addEventListener("click", (ev) => {
    const b = ev.target.closest && ev.target.closest(".bs-lg-toggle"); if (!b) return;
    const sec = b.closest(".bs-lgs"); const open = sec.classList.contains("shut");
    sec.classList.toggle("shut", !open); b.setAttribute("aria-expanded", String(open));
    if (open) shutLeagues.delete(sec.dataset.lg); else shutLeagues.add(sec.dataset.lg); keepShut();
    if (!open) { const stick = parseFloat(getComputedStyle(sec.firstElementChild).top) || 0; const top = sec.getBoundingClientRect().top; if (top < stick) window.scrollBy(0, top - stick); }
  });
  /** Draws every open day not drawn yet. The day folds (COMMON_SCRIPT) open and shut days by their class. */
  function fillOpen() {
    for (const d of $("bs-list").querySelectorAll(".day:not(.shut)")) {
      const body = d.querySelector(":scope>.bs-day-body");
      if (body && !body.dataset.drawn) { body.dataset.drawn = "1"; body.innerHTML = lazy.get(d.dataset.day)?.() ?? ""; }
    }
  }
  if ($("bs-list")) new MutationObserver(fillOpen).observe($("bs-list"), { attributes: true, attributeFilter: ["class"], subtree: true });

  // Picks keeps its rows in place, including copies of the same leg under All sports and its sport.
  const presets = new Map([[$("bs-sure"), D.sure || []], [$("bs-ten"), D.ten || []]]);
  const presetLabels = new Map([...presets.keys()].map(b => [b, b.textContent]));
  function loadable(button) {
    let keys = presets.get(button);
    if (!keys) {
      try { keys = JSON.parse(button.dataset.keys); } catch { keys = []; }
    }
    const ready = available(Array.isArray(keys) ? keys : []);
    const total = Number(button.dataset.total) || keys?.length;
    const partial = ready.length && ready.length < total;
    const label = partial ? `Add ${ready.length} upcoming ${ready.length === 1 ? "game" : "games"} to slip`
      : presetLabels.get(button) || "Add to slip";
    button.disabled = !ready.length;
    button.title = partial ? "Only upcoming games will be added. Totals refer to the original slip."
      : ready.length ? label : "No upcoming games available to add";
    const text = ready.length ? label : "🔒 " + label;
    if (button.textContent !== text) button.textContent = text;
    return ready;
  }
  function syncPicks() {
    for (const b of document.querySelectorAll(".slip-load[data-keys]")) loadable(b);
    for (const b of presets.keys()) loadable(b);
    for (const b of document.querySelectorAll(".fav-add[data-key]")) {
      const x = byKey.get(b.dataset.key);
      b.hidden = false;
      b.disabled = !available([b.dataset.key]).length;
      if (!x || !b.closest(".pick-ready")) continue;
      const on = slip.includes(x.key);
      b.setAttribute("aria-pressed", on);
      const text = on ? "✓ In slip" : "+ Add to slip";
      if (b.textContent !== text) b.textContent = text;
      b.setAttribute("aria-label", `${text}: ${x.l.t}, ${x.g.home} v ${x.g.away}`);
    }
  }

  function syncButtons() {
    document.querySelectorAll(".bs-odd").forEach((b) => b.setAttribute("aria-pressed", slip.includes(b.dataset.key)));
    syncPicks(); drawFavs(); drawValue();
    document.dispatchEvent(new CustomEvent("si-slip-changed"));
  }
  /**
   * Other tabs (Top 3) put legs in this same slip: the board's games, a leg's key, whether it is in
   * the slip, the switch, whether a game has started, and a leg's best price in the chosen books.
   */
  window.SI_SLIP = {
    games: () => D.board.games, key: E.key, has: (k) => slip.includes(k), toggle, started,
    price: (l) => { const q = bestQuote(l); return q ? quoteText(q) : null; },
  };

  /** The Value tab: legs a book or exchange pays above Pinnacle's fair chance for, biggest edge first. */
  const valState = { sport: "all" };
  const bankroll = () => { try { return Number(localStorage.getItem("mb-bankroll")) || 0; } catch { return 0; } };
  /** A quarter of the Kelly share, never more than 2% of the bankroll on one bet. */
  const valStake = (v) => Math.min(v.kelly / 4, 0.02);
  const BOOK_LABEL = { draftkings: "DraftKings", betmgm: "BetMGM", fanduel: "FanDuel", betrivers: "BetRivers", espnbet: "theScore Bet", hardrockbet: "Hard Rock Bet", ballybet: "Bally Bet", betparx: "betPARX" };
  const offerText = (o) => (o.cents ? `${E.BOOKS[o.book].name} ${Math.round(o.cents * 100)}¢ (${us(o.net)} after fee)` : `${bookNames[o.book] || BOOK_LABEL[o.book] || o.book} ${us(o.price)}`);
  /** The meetings under a Favourites or Value row, across the whole row: a narrow column squeezes the score boards. */
  const wide = (html) => (html ? `<div class="fav-met">${html}</div>` : "");
  function valRow(v) {
    const on = slip.includes(v.key);
    const money = bankroll();
    const share = valStake(v);
    const maker = v.best.cents && v.best.maker ? ` An order resting at ${Math.round(v.best.cents * 100)}¢ pays ${us(v.best.maker)} after the maker fee: ${((v.best.maker * v.fair - 1) * 100).toFixed(1)}% edge, if someone fills it.` : "";
    return `<article class="val-row${on ? " on" : ""}"><div class="fav-main"><div class="pick">${esc(v.l.t)}</div>
      <div class="muted small">${esc(v.g.home)} v ${esc(v.g.away)} · ${league(v.g.competition)} · ${esc(shortDay(v.g.kickoff))} ${esc(clock(v.g.kickoff))}</div>
      <div class="small">Worth <b>${exact(v.fair)}</b> (${esc(us(1 / v.fair))}) · best <span class="val-best">${esc(offerText(v.best))}</span></div></div>
      <div class="val-edge"><b>+${(v.edge * 100).toFixed(1)}%</b><span class="muted small">edge</span></div>
      <button type="button" class="fav-add" data-key="${esc(v.key)}" aria-pressed="${on}"${available([v.key]).length ? "" : " disabled"}>${on ? "✓ In slip" : "+ Add"}</button>
      ${wide(metLine(v.g))}<div class="fav-books">${v.offers.map((o) => `<span class="chip${o.net * v.fair - 1 >= E.VALUE_MIN ? " up" : ""}">${esc(offerText(o))}</span>`).join("")}</div>
      <div class="val-stake">Stake: ${(share * 100).toFixed(1)}% of your bankroll${money ? ` = <b>$${(money * share).toFixed(2)}</b> of $${money.toFixed(0)}` : " (type your bankroll on My Slips to see dollars)"}, a quarter of the Kelly share.${esc(maker)}</div></article>`;
  }
  function drawValue() {
    if (!$("val-list")) return;
    const games = D.board.games.filter(g => !started(g));
    const options = { now: now(), books: allChosen() ? null : chosen };
    const all = E.valueBets(games, options);
    const sportsHere = [...new Set(games.map(g => g.sport))];
    if ($("val-sports").dataset.n !== String(sportsHere.length)) {
      $("val-sports").innerHTML = [["all", "All sports"], ...sportsHere.map((x) => [x, sportName(x)])].map(([x, t]) => `<button type="button" class="bs-sport" data-s="${esc(x)}" aria-pressed="${x === valState.sport}">${esc(t)}</button>`).join("");
      $("val-sports").dataset.n = String(sportsHere.length);
    }
    const shown = all.filter((v) => valState.sport === "all" || v.g.sport === valState.sport);
    const scope = games.filter(g => valState.sport === "all" || g.sport === valState.sport);
    const comparisons = E.valueBets(scope, { ...options, min: -Infinity, max: Infinity });
    const count = new Set(comparisons.map(v => v.g.id)).size;
    $("val-shown").textContent = count ? `${shown.length} value bets · ${count} upcoming game${count === 1 ? "" : "s"} compared` : "";
    const days = new Map();
    for (const v of shown) days.set(dayOf(v.g.kickoff), [...(days.get(dayOf(v.g.kickoff)) || []), v]);
    $("val-list").innerHTML = shown.length ? [...days.keys()].sort().map((d) => `<div class="day" data-day="${esc(d)}"><h3>${esc(dayName(d))}</h3><div class="val-list">${days.get(d).map(valRow).join("")}</div></div>`).join("")
      : `<p class="empty">${!scope.length ? "No upcoming games in this view."
        : count ? "We compared current prices, but none meet the value criteria."
        : !allChosen() && E.valueBets(scope, { now: options.now, min: -Infinity, max: Infinity }).length
          ? "No comparable prices from your selected books. Try all price sources."
          : "Current prices are unavailable for comparison with Pinnacle. We can’t assess value yet."}</p>`;
  }

  /** The Favourites tab: two likeliest winners a competition, picked into the same slip as Build a slip. */
  const favState = { sport: "all" };
  function favRow(x) {
    const opp = x.l.s === "home" ? x.g.away : x.g.home;
    const p = E.problems(x.g, x.l, rules);
    const st = status(x);
    const badge = st === "ok" ? `<span class="badge good" title="Passed every check, so ScoreVane can put it on a slip">✓ Passed every check</span>`
      : st === "held" ? `<span class="badge warning">! Held back</span>` : x.l.e ? `<span class="badge neutral" tabindex="0" data-tip="ESPN does not price this bet, so the price is ScoreVane's estimate from the winner and goals markets. Check your bookmaker's real price before adding it.">≈ Estimated price</span>` : `<span class="badge neutral">• ${esc(p[0]?.text || "Below a floor")}</span>`;
    const why = st === "held" ? `<div class="muted small">${esc(heldReasons(x).join("; "))}</div>` : "";
    const on = slip.includes(x.key);
    const team = x.l.m === "winner" || x.l.m === "handicap";
    const where = team ? `${x.l.s === "home" ? "at home to" : "away at"} ${esc(opp)}` : `${esc(x.g.home)} v ${esc(x.g.away)}`;
    // Both sides' last five, home first as everywhere else, so the pick's form reads against the opponent's.
    const form = x.g.form && (x.g.form.home || x.g.form.away)
      ? `<div class="muted small fav-form">${esc(x.g.home)} ${formSpan(x.g.form.home)} <span class="muted">v</span> ${formSpan(x.g.form.away, true)} ${esc(x.g.away)}</div>` : "";
    // The league too, though the card above names it: a row read alone (or copied) still says where it is played.
    return `<li class="fav-pick${on ? " on" : ""}"><div class="fav-main"><div class="pick">${esc(x.l.t)}</div>
      <div class="muted small">${where} · ${league(x.g.competition)} · ${esc(shortDay(x.g.kickoff))} ${esc(clock(x.g.kickoff))}</div>${badge}${why}</div>
      <div class="fav-n"><b>${pct(x.l.c)}</b><span class="muted small">${esc(bestQuote(x.l) ? quoteText(bestQuote(x.l)) : noneText())}</span></div>
      <button type="button" class="fav-add" data-key="${esc(x.key)}" aria-pressed="${on}"${available([x.key]).length ? "" : " disabled"}>${on ? "✓ In slip" : "+ Add"}</button>
      ${form}${wide(metLine(x.g))}${favBooks(x.l)}</li>`;
  }
  /** The other chosen books' prices for a favourite, one chip each, green where one pays above Pinnacle's fair price. */
  function favBooks(l) {
    const chips = quotes(l).slice(1).map((q) => [!!aboveSharp(l, q), `${quoteText(q)}${aboveSharp(l, q)}`]);
    const top = bestQuote(l);
    if (top && aboveSharp(l, top)) chips.unshift([true, `${quoteText(top)}${aboveSharp(l, top)}`]);
    return chips.length ? `<div class="fav-books">${chips.map(([up, t]) => `<span class="chip${up ? " up" : ""}">${esc(t)}</span>`).join("")}</div>` : "";
  }
  const heldReasons = (x) => (x.g.hold?.[x.l.s === "home" || x.l.s === "away" ? x.l.s : "total"] || []);
  function drawFavs() {
    if (!$("fav-list")) return;
    // Two a league each day, by the reader's own dates, so a league playing today always shows today.
    const all = E.favourites(D.board.games, { per: 2, now: now(), dayOf });
    if (!$("fav-sports").dataset.ready) {
      $("fav-sports").innerHTML = [["all", "All sports"], ...all.map((s) => [s.sport, sportName(s.sport)])].map(([s, t]) => `<button type="button" class="bs-sport" data-s="${esc(s)}" aria-pressed="${s === favState.sport}">${esc(t)}</button>`).join("");
      $("fav-sports").dataset.ready = "1";
    }
    const shown = all.filter((s) => favState.sport === "all" || s.sport === favState.sport);
    // By day, then sport, then competition: the same picks, folded under the date they are played.
    const days = new Map();
    for (const s of shown) for (const c of s.comps) for (const [part, xs] of [["picks", c.picks], ["goals", c.goals]]) for (const x of xs) {
      const full = byKey.get(x.key) || x; const d = dayOf(full.g.kickoff);
      if (!days.has(d)) days.set(d, new Map());
      const sports = days.get(d); if (!sports.has(s.sport)) sports.set(s.sport, new Map());
      const comps = sports.get(s.sport); if (!comps.has(c.competition)) comps.set(c.competition, { picks: [], goals: [] });
      comps.get(c.competition)[part].push(full);
    }
    const order = [...days.keys()].sort();
    // A shut day still says which leagues it holds, so a league is found without opening every day.
    const leaguesOf = (d) => [...new Set([...days.get(d).values()].flatMap((comps) => [...comps.keys()]))];
    $("fav-list").innerHTML = order.length ? order.map((d) => `<div class="day" data-day="${esc(d)}"><h3>${esc(dayName(d))}<span class="day-leagues">${leaguesOf(d).map(league).join(", ")}</span></h3>${[...days.get(d)].map(([sport, comps]) => `<div class="fav-sport"><h4>${esc(sportName(sport))} <span class="muted small">· ${comps.size} competition${comps.size === 1 ? "" : "s"}</span></h4>
      <div class="fav-grid">${[...comps].map(([comp, c]) => `<article class="fav-comp"><div class="fav-comp-head"><b>${league(comp)}</b></div>${c.picks.length ? `<ul class="fav-picks">${c.picks.map(favRow).join("")}</ul>` : ""}${c.goals.length ? `<div class="fav-goals mkt">Goals</div><ul class="fav-picks">${c.goals.map(favRow).join("")}</ul>` : ""}</article>`).join("")}</div></div>`).join("")}</div>`).join("")
      : `<p class="empty">No game left to play this week has a favourite above 50%.</p>`;
  }

  /** Every chosen book's price on a leg in the slip, best first, one chip each; the best is green when there is more than one. */
  function legOdds(l) {
    const qs = quotes(l);
    if (!qs.length) return `<div class="bs-leg-odds"><span>${esc(noneText())}</span></div>`;
    return `<div class="bs-leg-odds">${qs.map((q, i) => `<span${i === 0 && qs.length > 1 ? ' class="up"' : ""}>${esc(quoteText(q))}</span>`).join("")}</div>`;
  }

  function drawSlip() {
    const picks = slip.map((k) => byKey.get(k));
    const one = slipBook(picks.map((x) => x.l));
    const price = one ? one.price : null;
    const chance = picks.reduce((p, x) => p * x.l.c, 1);
    $("bs-tab-n").textContent = picks.length;
    $("bs-tab-p").textContent = picks.length && price ? `pays ${times(price)}` : "";
    $("bs-tab").setAttribute("aria-label", picks.length ? `Open your slip: ${picks.length} leg${picks.length === 1 ? "" : "s"}${price ? `, pays ${times(price)} at ${bookName(one.book)}` : ""}` : "Open your slip, empty");
    $("bs-count").textContent = picks.length ? `${picks.length} leg${picks.length === 1 ? "" : "s"}` : "Empty";
    $("bs-legs").innerHTML = picks.map((x) => `<li class="bs-leg ${started(x.g) ? "started" : status(x)}"><div><div class="pick">${esc(x.l.t)}</div><div class="muted small">${esc(x.g.home)} v ${esc(x.g.away)} · ${esc(shortDay(x.g.kickoff))} ${esc(clock(x.g.kickoff))} · ${league(x.g.competition)}</div>${started(x.g) ? `<span class="badge critical">✕ Started: remove it</span>` : legOdds(x.l)}</div>
      <div class="bs-leg-n"><b>${bestQuote(x.l) ? quoteNum(bestQuote(x.l)) : "–"}</b><span class="muted small">${pct(x.l.c)} chance</span></div><button type="button" class="bs-x" data-key="${esc(x.key)}" aria-label="Remove ${esc(x.l.t)}">✕</button></li>`).join("")
      || `<li class="muted small bs-hint">Add legs from Picks, Favourites or Build a slip. Green ones passed every ScoreVane check; amber ones are left off slips; grey ones fail a rule. You can still pick any of them.</li>`;
    $("bs-price").textContent = picks.length && price ? `${one.est ? "≈" : ""}${times(price)}` : "–";
    $("bs-price-at").textContent = !picks.length ? "" : one ? (chosen.length > 1 ? `at ${bookName(one.book)}` : "") : chosen.length === 1 ? `${bookName(chosen[0])} misses a leg` : "No one book you chose prices every leg";
    $("bs-chance").textContent = picks.length ? exact(chance) : "–";
    const gone = picks.filter((x) => started(x.g)).length;
    $("bs-note").textContent = gone ? `${gone} of your legs ${gone === 1 ? "has" : "have"} started and can no longer be bet. Remove ${gone === 1 ? "it" : "them"}.${note ? ` ${note}` : ""}` : note;
    const experimental = E.v4Slip(picks, now());
    if (experimental) $("bs-note").textContent += ($("bs-note").textContent ? " " : "") + experimental.text;
    const cost = E.slipCost(picks.map((x) => x.l));
    const back = cost ? `${cost.estimated ? "about " : ""}$${(10 * cost.back).toFixed(2)}` : "";
    $("bs-cost").className = `small bs-cost${cost && cost.back < 0.85 ? " warning-text" : ""}`;
    $("bs-cost").textContent = !cost ? "" : cost.back >= 1
      ? `On average $10 on this slip comes back as ${back} at the market's own chances: these prices carry no bookmaker's cut.`
      : `On average $10 on this slip comes back as ${back} at the market's own chances. The bookmakers keep ${pct(cost.keep)}${picks.length > 1 ? `, about ${(cost.perLeg * 100).toFixed(1)}% for each leg` : ""}.`;
    // The whole slip at each chosen sportsbook that prices every leg, best first; the exchanges sell each leg on its own.
    if (picks.length) {
      const whole = chosen.filter((k) => !isExchange(k)).map((k) => { const ps = picks.map((x) => priceAt(x.l, k)); return [k, ps.every(Boolean) ? ps.reduce((a, b) => a * b, 1) : null, ps.filter((p) => !p).length]; });
      const priced = whole.filter(([, p]) => p).sort((a, b) => b[1] - a[1]);
      const short = whole.filter(([, p]) => !p);
      if (priced.length > 1 || short.length) $("bs-cost").textContent += ` The whole slip: ${[...priced.map(([k, p]) => `${bookName(k)} ${p.toFixed(2)} (${us(p)})`), ...short.map(([k, , n]) => `${bookName(k)} misses ${n} leg${n === 1 ? "" : "s"}`)].join(", ")}.`;
      const value = picks.filter((x) => aboveSharp(x.l, bestQuote(x.l))).length;
      if (value) $("bs-cost").textContent += ` On ${value} leg${value === 1 ? "" : "s"} the best price pays more than Pinnacle's fair price, the sharpest yardstick there is.`;
      const ex = chosen.filter(isExchange).length ? picks.filter((x) => (bestQuote(x.l) || {}).cents).length : 0;
      if (ex) $("bs-cost").textContent += ` On ${ex} the best price is an exchange's, after its fee: an exchange trade is per leg, not a slip.`;
      if (picks.some((x) => quotes(x.l).length)) $("bs-cost").textContent += " Check the app: prices move.";
    }
    $("bs-eval").disabled = !picks.length;
    $("bs-clear").disabled = !picks.length;
    drawStake();
  }

  /**
   * The side slip's stake (kept with what is typed, and the same box as the Placed it? card's), what
   * it returns at the chosen sportsbook's prices (filled in as on that card), and its save button. A slip once
   * saved shows Saved until a leg changes, so it is not saved twice by accident.
   */
  let savedSlip = "";
  function drawStake() {
    const picks = slip.map((k) => byKey.get(k));
    const st = E.money(typed.stake) || 0;
    const sb = sideBook();
    const at = picks.length ? picks.reduce((a, x) => a * (E.readPrice(entry(x.key, sb).price)?.price || 0), 1) : 0;
    const where = E.BOOKS[sb].other ? "" : ` at ${E.BOOKS[sb].name}`;
    $("bs-win").textContent = !(at > 1) ? "" : st > 0 ? `Returns $${(st * at).toFixed(2)} if it wins (${us(at)}${where})` : `${us(at)}${where}`;
    const done = picks.length > 0 && savedSlip === slip.join(",");
    const button = $("bs-save");
    button.disabled = !D.bets || !picks.length || done || picks.some((x) => started(x.g));
    button.textContent = done ? "Saved" : SPORTSBOOKS.length > 1 ? "Save as placed" : `Save as placed at ${E.BOOKS[sb].name}`;
    const pickAt = $("bs-at-book");
    if (pickAt) { $("bs-at").hidden = SPORTSBOOKS.length < 2; if (pickAt.value !== sb) pickAt.value = sb; }
    button.title = D.bets ? "" : "Saving works on the live site";
    if ($("bs-share")) $("bs-share").hidden = !D.share || !picks.length;
  }
  $("bs-stake").value = typed.stake || "";
  $("bs-stake").addEventListener("input", () => {
    typed.stake = $("bs-stake").value; saveTyped();
    if ($("bs-stake-in")) $("bs-stake-in").value = typed.stake;
    drawStake();
  });
  if ($("bs-at-book")) {
    $("bs-at-book").innerHTML = SPORTSBOOKS.map((k) => `<option value="${k}">${esc(E.BOOKS[k].name)}</option>`).join("");
    $("bs-at-book").addEventListener("change", () => {
      book = $("bs-at-book").value; try { localStorage.setItem("bs-book", book); } catch {}
      savedSlip = ""; drawStake(); drawPlaced();
    });
  }
  // Share: the slip's games and picks in a link (ScoreVane's /slip?c=<code>, src/share/slip-link.ts there),
  // without stake, book or prices. The phone's share sheet where there is one, otherwise the link is copied.
  const shareCode = (picks) => {
    const rows = picks.slice(0, 20).map((x) => [String(x.g.id), x.g.sport, x.g.competition, x.g.kickoff, x.g.home, x.g.away, x.l.m, x.l.s, x.l.l ?? null, x.l.t]);
    const bytes = new TextEncoder().encode(JSON.stringify(rows));
    let bin = ""; for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  if ($("bs-share") && D.share) $("bs-share").addEventListener("click", async () => {
    const picks = slip.map((k) => byKey.get(k)).filter(Boolean);
    if (!picks.length) return;
    const url = `${location.origin}${D.share}?c=${shareCode(picks)}`;
    const title = picks.length === 1 ? "My pick on ScoreVane" : `My ${picks.length}-leg slip on ScoreVane`;
    try {
      if (navigator.share) { await navigator.share({ title, url }); return; }
      await navigator.clipboard.writeText(url);
      $("bs-save-msg").textContent = "Link copied: it shows the games and picks, and their scores once they start.";
    } catch (error) {
      if (error && error.name !== "AbortError") $("bs-save-msg").textContent = `Could not share: ${url}`;
    }
  });
  $("bs-save").addEventListener("click", async () => {
    const keys = slip.join(",");
    const sb = sideBook();
    $("bs-save-msg").textContent = "";
    if (await record(sb, slip.map((k) => byKey.get(k)), { slip: typed.slip[sb], stake: typed.stake }, $("bs-save-msg"), $("bs-save"))) savedSlip = keys;
    drawStake();
  });

  function bars(dist) {
    const n = dist.length - 1; const top = Math.max(...dist);
    const every = n <= 14 ? 1 : n <= 30 ? 5 : 10;
    return `<div class="bs-dist" role="img" aria-label="Chance of each number of legs winning">${dist.map((p, k) => `<span class="size" tabindex="0" data-tip="${esc(`${k} of ${n} legs win: ${exact(p)}`)}"><span class="size-bar${k === n ? " all" : ""}" style="height:${Math.max((p / top) * 100, 2).toFixed(0)}%"></span><span class="size-n">${k % every === 0 || k === n ? k : ""}</span></span>`).join("")}</div>
      <div class="muted small">Legs won, from none to all ${n}. The last bar is the slip winning.</div>`;
  }

  const verdictBadge = { play: ["good", "✓ Would play"], change: ["warning", "! Would change"], avoid: ["critical", "✕ Would not play"] };
  const legBadge = (leg) => (leg.started ? `<span class="badge critical">✕ Started</span>`
    : leg.changes?.some((c) => c.kind === "drift") ? `<span class="badge warning">▼ Market moved against it</span>`
    : leg.problems.some((p) => p.hard) ? `<span class="badge ${leg.problems.some((p) => p.kind === "held") ? "warning" : "critical"}">${leg.problems.some((p) => p.kind === "held") ? "! Held back" : "✕ Fails a rule"}</span>`
    : leg.problems.length ? `<span class="badge neutral">• Below a floor</span>` : leg.l.e ? `<span class="badge neutral">≈ Estimated price</span>` : `<span class="badge good">✓ On the list</span>`);

  /** What the live check found, leg by leg, or why there was none. */
  function liveCard(r) {
    const L = r.live || {};
    if (L.local) return `<p class="notice neutral">Prices, form and absences are from this morning's build (${esc(clock(D.built))}). On the live site, Check my slip first checks every game on the slip with ESPN.</p>`;
    if (L.error) return `<p class="notice warning">The live check failed (${esc(L.error)}), so this uses this morning's prices and absences.</p>`;
    const changed = r.legs.filter((x) => x.changes?.length);
    const rows = changed.map((x) => `<li><span class="pick">${esc(x.l.t)}</span> <span class="muted small">${esc(x.g.home)} v ${esc(x.g.away)}</span><ul class="check">${x.changes.map((c) => `<li class="c-${c.kind === "price" && x.l.c >= x.before.c ? "for" : c.kind === "back" ? "for" : "against"}"><span class="mark" aria-hidden="true">${c.kind === "price" ? (x.l.c >= x.before.c ? "▲" : "▼") : c.kind === "back" ? "✓" : "!"}</span><span>${esc(c.text)}</span></li>`).join("")}</ul></li>`).join("");
    const drifted = r.legs.filter((x) => x.changes?.some((c) => c.kind === "drift"));
    const warn = drifted.length ? `<p class="notice warning"><b>The market moved against ${drifted.length} of your legs since this morning:</b> ${esc(drifted.map((x) => `${x.l.t} (−${x.changes.find((c) => c.kind === "drift").points} points)`).join(", "))}. Past drops like these mean news ScoreVane had not seen; consider swapping them out.</p>` : "";
    return `${warn}<div class="card"><h3>Live check <span class="muted small">ESPN at ${esc(L.checkedAt ? clock(L.checkedAt) : "")}</span></h3>
      ${changed.length ? `<p class="small">${changed.length} of ${r.n} leg${r.n === 1 ? "" : "s"} changed since this morning; the verdict uses today's numbers.</p><ul class="legs">${rows}</ul>`
        : `<p class="small">Every game was re-checked: no price, line, kickoff or key-player change since this morning's build. Form and the table are as of this morning's results.</p>`}</div>`;
  }

  const resultMark = ([, , , f, a]) => (f > a ? "W" : f < a ? "L" : "D");
  /** One game's numbers side by side: the two teams' last games, scoring, shots, venue record and meetings. */
  function numbers(g) {
    const t = g.tech || {};
    const H = t.home; const A = t.away;
    if (!H && !A) return `<p class="muted small">No recent games on record for either team.</p>`;
    const soccer = g.sport === "soccer";
    const cell = (x, f) => (x ? f(x) : `<span class="muted">–</span>`);
    const n1 = (x) => (x == null ? "–" : Number.isInteger(x) ? String(x) : x.toFixed(1));
    const form = (x) => `<span class="wl">${x.last.map((m) => `<i class="r${resultMark(m)}" title="${esc(`${m[0]}: ${m[3]}-${m[4]} v ${m[1]} (${m[2] === "h" ? "home" : "away"})`)}">${resultMark(m)}</i>`).join("")}</span><div class="muted small">${esc(x.last.slice(0, 3).map((m) => `${m[3]}-${m[4]} v ${m[1]}`).join(", "))}</div>`;
    const rows = [
      ["Last games, newest first", (x) => form(x)],
      [`${{ soccer: "Goals", hockey: "Goals", baseball: "Runs" }[g.sport] || "Points"} for / against a game`, (x) => `${n1(x.gf)} / ${n1(x.ga)}`],
      ...(soccer ? [
        ["Shots for / against", (x) => (x.sf != null ? `${n1(x.sf)} / ${n1(x.sa)}` : "–")],
        ["On target for / against", (x) => (x.tf != null ? `${n1(x.tf)} / ${n1(x.ta)}` : "–")],
        ["Possession", (x) => (x.pos != null ? `${x.pos}%` : "–")],
        ["Clean sheets · failed to score", (x) => `${x.cs} · ${x.fts}`],
      ] : []),
    ];
    const venue = (x, v) => (x.v ? `${x.v.w}-${soccer ? `${x.v.d}-` : ""}${x.v.l} ${v} <span class="muted small">(${n1(x.v.gf)}–${n1(x.v.ga)} a game)</span>` : "–");
    const h2h = (t.h2h || []).length ? meetingsList({ home: g.home, away: g.away, tech: t }) : `<p class="muted small">No meetings between them on record.</p>`;
    return `<div class="scroll"><table class="bs-tech"><thead><tr><th></th><th>${esc(g.home)}</th><th>${esc(g.away)}</th></tr></thead><tbody>
      ${rows.map(([label, f]) => `<tr><th scope="row">${esc(label)}</th><td>${cell(H, f)}</td><td>${cell(A, f)}</td></tr>`).join("")}
      <tr><th scope="row">At this venue</th><td>${cell(H, (x) => venue(x, "at home"))}</td><td>${cell(A, (x) => venue(x, "away"))}</td></tr></tbody></table></div>
      ${h2h}${soccer && [H, A].some((x) => x && (x.ns ?? 0) < x.n) ? `<p class="muted small">Shots and possession come from the games ESPN has stats for: ${[[g.home, H], [g.away, A]].filter(([, x]) => x).map(([nm, x]) => `${esc(nm)} ${x.ns ?? 0} of ${x.n}`).join(", ")}.</p>` : ""}`;
  }

  /** Every leg ranked by how much the teams' recent games argue against it. */
  function formCard(r) {
    const tone = (x) => (x.tech.none ? ["neutral", "– No form on record"] : x.tech.risk >= 4 ? ["critical", "✕ Form against it"] : x.tech.risk >= 2 ? ["warning", "! Some doubts"] : x.tech.risk > 0 ? ["neutral", "• Minor doubts"] : ["good", "✓ Form backs it"]);
    const items = r.onForm.map((x, i) => {
      const [t, label] = tone(x);
      const points = [...x.tech.against.map((p) => `<li class="c-against"><span class="mark" aria-hidden="true">${p.w > 1 ? "✕" : "!"}</span><span>${esc(p.text)}</span></li>`),
        ...x.tech.support.map((p) => `<li class="c-for"><span class="mark" aria-hidden="true">✓</span><span>${esc(p.text)}</span></li>`)].join("");
      return `<li class="bs-form-leg${i === 0 && x.tech.risk > 0 ? " worst" : ""}"><div class="leg-row"><div><span class="badge ${t}">${label}</span>${i === 0 && x.tech.risk > 0 ? ` <b class="small">Most likely to break</b>` : ""}
        <div><span class="pick">${esc(x.l.t)}</span> <span class="muted small">${esc(x.g.home)} v ${esc(x.g.away)} · ${league(x.g.competition)} · ${esc(shortDay(x.g.kickoff))} ${esc(clock(x.g.kickoff))}</span></div></div>
        <div class="leg-chance">${pct(x.l.c)}<span class="muted small">engine</span></div></div>
        ${(() => { const a = anChance(x.g, x.l); if (a == null) return ""; const gap = a - x.l.c; return `<p class="small${gap <= -0.1 ? " an-low" : ""}">Analyst ${pct(a)}${x.g.an.c ? " with the confirmed line-ups" : ""}${gap <= -0.1 ? `: ${Math.round(-gap * 100)} points below ScoreVane, a reason to look again` : gap >= 0.1 ? `: ${Math.round(gap * 100)} points above ScoreVane` : ""}.</p>`; })()}
        ${x.tech.note && !x.tech.none ? `<p class="muted small">${esc(x.tech.note)}</p>` : ""}${x.tech.none ? `<p class="muted small">Neither team has recent games on record here, so there is no form to read.</p>` : `${points ? `<ul class="check">${points}</ul>` : `<p class="muted small">Nothing in the recent games argues either way.</p>`}
        <details><summary>The numbers</summary>${numbers(x.g)}</details>`}</li>`;
    }).join("");
    return `<div class="card bs-form"><h3>Form and match-up: where the slip could break</h3>
      <p class="muted small">Each leg is read against the two teams' last six games: results and scores, what they score and concede, shots, shots on target and possession (football), their record at this venue, and recent meetings. Legs are ranked from the most doubts to the fewest. These reads are as of this morning's results and, unlike the chances further down, have not been tested against past results.</p>
      <ul class="legs">${items}</ul></div>`;
  }

  const signed = (w) => `${w >= 0 ? "+" : ""}${(w * 100).toFixed(1)}%`;
  const cents = (p) => `${(Math.round(p * 1000) / 10).toString()}¢`;
  const B = () => E.BOOKS[book];
  const rate = () => (typed.maker[book] ? B().maker : B().taker);
  /** What is typed for a leg at a book, with the filled-in price until one is typed (an emptied box stays empty). */
  const entry = (k, bk = book) => {
    const t = (typed[bk] ||= {})[k] || {};
    const x = byKey.get(k);
    return "price" in t || !x ? t : { ...t, price: autoPrice(x, bk) };
  };

  /** One leg's typed price at the chosen book: its decimal after any fee, and the line comparing it. */
  function priced(x) {
    const t = entry(x.key);
    if (!String(t.price ?? "").trim()) return null;
    if (!B().exchange) { const p = E.readPrice(t.price); return p ? { net: p.price, text: `${p.price.toFixed(2)}` } : { bad: true }; }
    const c = E.readCents(t.price);
    if (!c) return { bad: true };
    const spent = Number(String(t.spent ?? "").replace(/^\$/, "")) || null;
    const feeText = String(t.fee ?? "").trim();
    const e = E.exchangePrice(c.p, rate(), spent, feeText ? Number(feeText.replace(/^\$/, "")) : null);
    return { net: e.net, fee: e.fee, exact: e.exact, text: `${e.net.toFixed(2)}` };
  }
  function compare(x) {
    const q = priced(x);
    if (!q) return `<span class="muted">${B().exchange ? "Not traded" : "–"}</span>`;
    if (q.bad) return `<span class="warning-text">${B().exchange ? "Type cents, such as 72 or 72¢" : "Type it as +120, -450 or 1.40"}</span>`;
    const w = E.worth(q.net, x.l.f);
    const vs = Math.abs(q.net - x.l.p) < 0.005 ? "same as DraftKings" : q.net > x.l.p ? `better than DraftKings (${q.text} v ${x.l.p.toFixed(2)})` : `DraftKings pays more (${x.l.p.toFixed(2)} v ${q.text})`;
    const fee = B().exchange ? ` · fee ${q.exact ? "" : "≈"}${cents(q.fee)} a contract` : "";
    return `<b class="${w > 0 ? "good-text" : w < -0.03 ? "warning-text" : ""}">${signed(w)}</b> worth · ${esc(vs)}${esc(fee)}`;
  }
  /** The footer line: the whole slip at a sportsbook, or the trades typed so far at an exchange. */
  function summary(r) {
    const legs = r.legs.map((x) => [x, priced(x)]).filter(([, q]) => q && !q.bad);
    if (B().exchange) {
      if (!legs.length) return `Type ${B().name}'s price for each leg you traded. Leave the others blank: each leg is a trade of its own, so there is no slip price.`;
      const avg = legs.reduce((a, [x, q]) => a + E.worth(q.net, x.l.f), 0) / legs.length;
      const dk = legs.reduce((a, [x]) => a + E.worth(x.l.p, x.l.f), 0) / legs.length;
      return `${legs.length} trade${legs.length === 1 ? "" : "s"} typed. After fees they are worth ${signed(avg)} on average per $1, against ${signed(dk)} for the same legs at DraftKings.`;
    }
    const all = legs.length === r.legs.length ? legs.reduce((a, [, q]) => a * q.net, 1) : null;
    const own = E.readPrice(typed.slip[book]);
    const pays = own ? own.price : all;
    if (!pays) return `Type every leg's price to see what the slip is worth at ${bookWord()}.`;
    const fair = r.legs.reduce((a, x) => a * x.l.f, 1);
    const at = own ? `${E.BOOKS[book].other ? "Your book" : E.BOOKS[book].name}'s slip price ${own.price.toFixed(2)} (${own.american})${all ? `; its legs multiply to ${all.toFixed(2)}` : ""}` : `The legs multiply to ${all.toFixed(2)} (${us(all)}) at ${bookWord()}`;
    return `${at}, against ${r.price.toFixed(2)} at DraftKings. That is worth ${signed(fair * pays - 1)} per $1 staked (${signed(fair * r.price - 1)} at DraftKings).`;
  }
  function placedInner(r) {
    const ex = B().exchange;
    const tabs = PLACE.map((k) => [k, E.BOOKS[k]]).map(([k, b]) => `<button type="button" class="bs-book" data-book="${k}" aria-pressed="${k === book}">${esc(b.name)}</button>`).join("");
    const how = ex
      ? `${esc(B().name)} sells a contract that pays $1 if the leg wins. Type the price you paid in cents (72 or 72¢). The fee is estimated from ${esc(B().name)}'s fee formula; add what you spent and the fee from your fill to make it exact.`
      : `Each price is filled in from this morning: ${B().other || book === "draftkings" ? "DraftKings'" : `${B().name}'s where it had one, DraftKings' where not`}. Change any that moved before you save, as ${bookWord()} shows it: +120 or -450 (1.40 works too).`;
    const rows = r.legs.map((x) => {
      const t = entry(x.key);
      const dk = ex ? `${cents(x.l.f)}<div class="muted small">fair · ${x.l.p.toFixed(2)}</div>` : `${x.l.e ? "≈" : ""}${x.l.p.toFixed(2)}<div class="muted small">${esc(us(x.l.p))}</div>`;
      const extra = ex ? `<td data-label="Spent $"><input class="bs-in bs-in-s" data-key="${esc(x.key)}" data-f="spent" inputmode="decimal" autocomplete="off" aria-label="Amount spent on ${esc(x.l.t)}" placeholder="optional" value="${esc(t.spent || "")}"></td>
        <td data-label="Fee $"><input class="bs-in bs-in-s" data-key="${esc(x.key)}" data-f="fee" inputmode="decimal" autocomplete="off" aria-label="Fee paid on ${esc(x.l.t)}" placeholder="optional" value="${esc(t.fee || "")}"></td>` : "";
      return `<tr><td class="bs-pick"><span class="pick">${esc(x.l.t)}</span><div class="muted small">${esc(x.g.home)} v ${esc(x.g.away)}</div></td>
        <td class="n" data-label="DraftKings">${dk}</td>
        <td data-label="${esc(B().name)}"><input class="bs-in" data-key="${esc(x.key)}" data-f="price" autocomplete="off" spellcheck="false" aria-label="${esc(B().name)} price for ${esc(x.l.t)}" placeholder="${esc(ex ? cents(x.l.ex?.[book] ?? x.l.f) : autoPrice(x, book) ? us(priceAt(x.l, book) || x.l.p) : `${E.UNKNOWN_PRICE} if blank`)}" value="${esc(t.price || "")}">${!ex && priceAt(x.l, book) ? `<div class="muted small">${esc(B().name)} this morning</div>` : !ex && !B().other ? `<div class="muted small">DraftKings' price: ${esc(B().name)} had none</div>` : !ex ? `<div class="muted small">DraftKings' price</div>` : ex && x.l.ex?.[book] ? `<div class="muted small">this morning ${Math.round(x.l.ex[book] * 100)}¢</div>` : ""}</td>
        ${extra}<td class="small" data-label="Compared" data-cmp="${esc(x.key)}">${compare(x)}</td></tr>`;
    }).join("");
    const foot = ex
      ? `<label class="toggle"><input type="checkbox" id="bs-maker"${typed.maker[book] ? " checked" : ""}> My orders were my own resting prices (maker), not taking the price on offer</label>`
      : `<label class="bs-field"><span>${esc(B().other ? "Your book" : B().name)}'s slip price, if it differs</span><input id="bs-slip-in" autocomplete="off" spellcheck="false" placeholder="${esc(us(r.price))}" value="${esc(typed.slip[book] || "")}"></label>
        <label class="bs-field"><span>Stake $ (optional)</span><input id="bs-stake-in" inputmode="decimal" autocomplete="off" value="${esc(typed.stake || "")}"></label>`;
    return `<h3>Placed it? Record where you bet</h3>
      <div class="bs-books" role="group" aria-label="Where you placed it">${tabs}</div>
      <p class="small">${how}</p>
      <div class="scroll"><table><thead><tr><th>Pick</th><th class="n">DraftKings</th><th>${esc(B().name)}</th>${ex ? "<th>Spent $</th><th>Fee $</th>" : ""}<th>Compared</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="small" id="bs-sum">${esc(summary(r))}</p>
      <div class="bs-placed-foot">${foot}<button type="button" class="primary" id="bs-place"${D.bets ? "" : " disabled"}>Save as placed at ${esc(B().name)}</button></div>
      <p class="small" id="bs-place-msg" role="status">${D.bets ? "" : "Saving works on the live site; this preview has no site behind it."}</p>
      <p class="muted small">Worth is what each $1 returns on average if DraftKings' chance without its margin is right: above 0, you got a better price than the market. Saved bets show on the My Slips tab straight away; the next refresh scores each leg against the closing price and its result once its game finishes.</p>`;
  }
  const placedCard = (r) => `<div class="card bs-placed" id="bs-placed">${placedInner(r)}</div>`;
  const drawPlaced = () => { if (evaluated && $("bs-placed")) $("bs-placed").innerHTML = placedInner(evaluated); };

  /**
   * Saves a bet at a book, at each leg's typed or filled-in price, and keeps a copy in this browser
   * (mb-saved) so My bets shows it before the next refresh reads it back and scores it.
   */
  async function record(bk, picks, opts, msg, button) {
    if (!D.bets) return false;
    const made = E.placedBet(bk, picks, Object.fromEntries(picks.map((x) => [x.key, entry(x.key, bk)])), opts);
    if (made.error) { msg.textContent = made.error; return false; }
    button.disabled = true; msg.textContent = "Saving…";
    try {
      const response = await fetch(D.bets, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(made.bet) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `the site answered ${response.status}`);
      const n = made.bet.legs.length; const at = new Date(body.placedAt || Date.now()).toISOString();
      keepSaved(made.bet, at);
      const guessed = made.unknown?.length ? ` No price was known for ${made.unknown.length === 1 ? made.unknown[0] : `${made.unknown.length} legs`}, so ${made.unknown.length === 1 ? "it is" : "they are"} saved at ${E.UNKNOWN_PRICE}.` : "";
      msg.textContent = `Saved at ${clock(at)}: ${n} leg${n === 1 ? "" : "s"} at ${E.BOOKS[bk].other ? "another book" : E.BOOKS[bk].name}${made.bet.stake ? `, $${made.bet.stake} staked` : ""}. It is on My Slips now; the next refresh scores it.${guessed}`;
      if (D.bets === "/api/intel/bets") {
        const link = document.createElement("a");
        link.href = "/my-bets";
        link.className = "btn";
        link.textContent = "View My Slips";
        msg.append(" ", link);
        window.dispatchEvent(new Event("sv:slips-changed"));
      }
      button.textContent = "Saved";
      for (const x of picks) delete typed[bk][x.key];
      delete typed.slip[bk]; saveTyped();
      return true;
    } catch (error) {
      msg.textContent = `Not saved: ${error.message || error}`; button.disabled = false;
      return false;
    }
  }
  function place() {
    if (!evaluated) return;
    record(book, evaluated.legs, { slip: typed.slip[book], stake: typed.stake, maker: !!typed.maker[book] }, $("bs-place-msg"), $("bs-place"));
  }
  /** A saved bet, kept in this browser for My bets until a refresh has read it from the database. */
  function keepSaved(bet, at) {
    try {
      const list = JSON.parse(localStorage.getItem("mb-saved") || "[]");
      const exchange = !!E.BOOKS[bet.book].exchange;
      list.unshift({ at, book: bet.book, name: E.BOOKS[bet.book].name, exchange, stake: bet.stake,
        pays: exchange ? null : bet.slip_price || Number(bet.legs.reduce((a, l) => a * l.net, 1).toFixed(4)),
        legs: bet.legs.map((l) => ({ pick: l.pick, home: l.home, away: l.away, kickoff: l.kickoff, shown: l.shown })) });
      localStorage.setItem("mb-saved", JSON.stringify(list.slice(0, 30)));
    } catch {}
    document.dispatchEvent(new Event("mb-saved"));
  }

  /**
   * The same legs as a round robin: all n on one slip, or every slip of n-1, n-2 or n-3 legs with the
   * stake split between them. Shown for 3 to 15 legs; past that the number of slips gets silly.
   */
  function robinCard(r) {
    const n = r.legs.length;
    if (n < 3 || n > 15) return "";
    const legs = r.legs.map((x) => ({ p: x.l.p, c: x.l.c }));
    const trials = n > 10 ? 8000 : 20000;
    const rows = [n, n - 1, n - 2, n - 3].filter((k) => k >= 2).map((k) => (k === n
      ? { k, n, bets: 1, allWin: r.price, any: r.chance, profit: r.chance, avg: r.expected }
      : E.roundRobin(legs, k, { trials })));
    const money = (x) => `$${(10 * x).toFixed(2)}`;
    return `<div class="card"><h3>As a round robin ${`<span class="info" tabindex="0" role="note" data-tip="${esc("A round robin splits your stake over every slip of a chosen size from your legs. It pays something when that many legs win, so it returns more often, and pays less when every leg wins. The average return uses ScoreVane's chances and is the same bookmaker cut either way.")}">?</span>`}</h3>
      <p class="muted small">$10 in total on the same ${n} legs, split evenly over the slips. Chances are simulated from ScoreVane's chance for each leg.</p>
      <div class="scroll"><table class="robin"><thead><tr><th>How</th><th class="n">Slips</th><th class="n">Pays if all win</th><th class="n">Chance of any return</th><th class="n">Chance of a profit</th><th class="n">Average back</th></tr></thead><tbody>
      ${rows.map((x) => `<tr><td>${x.k === n ? `<b>All ${n} on one slip</b>` : `Every ${x.k} of the ${n}`}</td><td class="n">${x.bets}${x.bets > 1 ? ` <span class="muted small">at ${money(1 / x.bets)}</span>` : ""}</td>
        <td class="n">${money(x.allWin)}</td><td class="n">${exact(x.any)}</td><td class="n"><b>${exact(x.profit)}</b></td><td class="n">${money(x.avg)}</td></tr>`).join("")}</tbody></table></div>
      <p class="muted small">Smaller slips win something more often but pay less at best; the average back stays below $10, because every slip pays the bookmakers' cut. Check the round robin sizes your sportsbook offers for your legs.</p></div>`;
  }

  function report(r) {
    const [tone, label] = verdictBadge[r.started ? "avoid" : r.level] || verdictBadge[r.level];
    const passing = r.legs.filter((x) => !x.problems.length && !x.l.e).length;
    const stats = `<div class="stats">
      <div class="stat"><div class="stat-value">${times(r.price)}</div><div class="stat-label">pays</div></div>
      <div class="stat"><div class="stat-value">${exact(r.chance)}</div><div class="stat-label">chance all ${r.n} win${r.chance < 0.5 ? ` · 1 in ${Math.round(1 / r.chance)}` : ""}</div></div>
      <div class="stat"><div class="stat-value">${r.expected.toFixed(2)}</div><div class="stat-label" tabindex="0" data-tip="Chance times payout: what 1 staked returns on average over many slips like this one. Below 1 loses money over time.">returns per 1 staked</div></div>
      <div class="stat"><div class="stat-value">${passing} / ${r.n}</div><div class="stat-label">legs on ScoreVane's list</div></div>
      <div class="stat"><div class="stat-value">${pct(r.margin)}</div><div class="stat-label" tabindex="0" data-tip="How much of a fair payout the bookmakers keep across all the legs together. It grows with every leg added.">bookmakers' margin on the slip</div></div></div>`;
    const engine = r.engine ? `<p class="muted small">${r.engine.picks.length} legs · pays ${times(r.engine.price)} · ${exact(r.engine.chance)} chance${r.ratio !== null ? ` · ${r.ratio >= 0.97 ? "level with yours" : `${(r.engine.chance / r.chance).toFixed(1)}× your chance`}` : ""}</p>
      <ul class="legs">${r.engine.picks.map((x) => `<li><div class="leg-row"><div><span class="pick">${esc(x.l.t)}</span> <span class="mkt">${esc(marketName[x.l.m])}</span><div class="muted small">${esc(x.g.home)} v ${esc(x.g.away)} · ${esc(shortDay(x.g.kickoff))} ${esc(clock(x.g.kickoff))} · ${league(x.g.competition)}</div></div><div class="leg-chance">${pct(x.l.c)}<span class="muted small">@ ${x.l.p.toFixed(2)}</span></div></div></li>`).join("")}</ul>
      <button type="button" class="primary" id="bs-use-engine">Use ScoreVane's slip</button>`
      : `<p class="muted">No slip of up to ${rules.max_legs} legs from ScoreVane's list pays ${times(r.price)}.</p>`;
    const swaps = r.legs.filter((x) => x.swap);
    const rows = r.legs.map((x, i) => {
      const b = x.band;
      return `<tr><td class="n muted bs-num">${i + 1}</td><td class="bs-pick"><button type="button" class="why-btn pick" aria-expanded="false" aria-controls="bs-why-${i}">${esc(x.l.t)} <span class="why-arrow" aria-hidden="true">▾</span></button><div class="muted small">${esc(x.g.home)} v ${esc(x.g.away)} · ${league(x.g.competition)}</div></td>
        <td class="nowrap small" data-label="Kickoff">${esc(shortDay(x.g.kickoff))} ${esc(clock(x.g.kickoff))}</td><td class="n" data-label="Price">${bestQuote(x.l) ? `${quoteNum(bestQuote(x.l))}<div class="muted small">${esc(quoteText(bestQuote(x.l)))}</div>` : `–<div class="muted small">${esc(noneText())}</div>`}</td>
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
    const rec = D.record && bands.some((b) => D.record[b]?.settled) ? `<div class="scroll"><table><thead><tr><th>ScoreVane's chance</th><th class="n">Your legs</th><th class="n">ScoreVane's settled picks</th><th class="n">Won</th><th class="n">Expected</th></tr></thead><tbody>${bands.map((b) => {
      const t = D.record[b];
      return `<tr><td>${esc(b)}</td><td class="n">${r.legs.filter((x) => bandOf(x.l.c) === b).length}</td><td class="n">${t ? t.settled : 0}</td><td class="n">${t && t.settled ? `${t.won} (${pct(t.won / t.settled)})` : "–"}</td><td class="n">${t && t.settled ? `${t.expected.toFixed(1)} (${pct(t.expected / t.settled)})` : "–"}</td></tr>`;
    }).join("")}</tbody></table></div>` : `<p class="muted small">ScoreVane's archived picks have not settled in these chance groups yet. The Track record on the Picks tab fills in as games finish.</p>`;
    const live = liveCard(r);
    return `<div class="bs-verdict ${tone}"><div class="slip-head"><span class="badge ${tone}">${label}</span><h2>${esc(r.headline)}</h2></div>${r.say.map((p) => `<p>${esc(p)}</p>`).join("")}</div>
      ${formCard(r)}${pressCard(r)}${live}${stats}${r.v4 ? `<p class="small v4-slip">${esc(r.v4.text)}</p>` : ""}${placedCard(r)}
      <div class="grid2"><div class="card"><h3>How many legs win</h3>${bars(r.dist)}</div>
        <div class="card"><h3>ScoreVane's slip at your payout</h3>${engine}</div></div>
      ${robinCard(r)}
      <div class="card bs-table"><h3>Leg by leg</h3><p class="muted small">Open a pick to read why ScoreVane rates it as it does. History is how often legs of the same sport, market and price won in the last two seasons. Without it: the slip's chance and payout if that leg is dropped.</p>
        ${swaps.length > 1 ? `<button type="button" class="primary" id="bs-swap-all">Make all ${swaps.length} swaps</button>` : ""}
        <div class="scroll"><table><thead><tr><th class="n">#</th><th>Pick</th><th>Kickoff</th><th class="n">Price</th><th class="n">Chance</th><th class="n">History</th><th>ScoreVane</th><th>Without it</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <div class="grid2"><div class="card"><h3>Spread</h3><div class="why-head">Sports</div><div class="chips">${spread(bySport)}</div><div class="why-head">Competitions</div><div class="chips">${spread(byComp)}</div><div class="why-head">Days</div><div class="chips">${spread(byDay)}</div>
        ${r.crowded.length ? `<p class="small warning-text">More than ${rules.cap_mix} legs from one competition: ${esc(r.crowded.map(([c, n]) => `${name(c)} ${n}`).join(", "))}.</p>` : ""}</div>
        <div class="card"><h3>How ScoreVane's own picks have done</h3>${rec}</div></div>
      <p class="foot">Built from prices saved ${esc(shortDay(D.built))} ${esc(clock(D.built))}; prices move. Legs of different games are treated as independent. A chance is an estimate from the bookmakers' prices and two seasons of results, not a promise; most slips lose. Private research, not advice.</p>`;
  }

  /** Asks the site for the slip's games as they are now. Null on the local preview, which has no site behind it. */
  async function fetchLive(picks) {
    if (!D.live) return null;
    const games = [...new Map(picks.map((x) => [x.g.id, { id: x.g.id, sport: x.g.sport, league: x.g.competition }])).values()].slice(0, 40);
    const response = await fetch(D.live, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ games }) });
    if (response.status === 401 || response.status === 403) throw new Error(response.status === 403 ? "the live check is for Supporters; these figures are from this morning's prices" : "you seem to be signed out; sign in again and press Check my slip");
    if (!response.ok) throw new Error(`the site answered ${response.status}`);
    // A login page or an error page is HTML, not the live data: say so in words, not a parser's message.
    try { return await response.json(); } catch { throw new Error("the site sent a page instead of live data, often a sign-in page; reload and try again"); }
  }

  // Only consume the existing on-demand check. Keep starter lists in this
  // page's memory; missing data must never be read as a player being dropped.
  const checkedTeams = new Map();
  function showPickChecks(live, picks) {
    const messages = new Map();
    for (const x of picks) {
      const id = x.g.id, current = live.games[id];
      if (current?.state && (current.state !== "pre" || /postpon|cancel|suspend|abandon|ppd/i.test(current.detail || "") || x.changes.some(c => c.kind === "moved"))) blocked.add(String(id));
      const notes = new Set(x.changes.filter(c => ["moved","out","back","drift","line","started","postponed"].includes(c.kind)).map(c => c.text));
      if (!current?.state) notes.add("Unable to refresh this game.");
      if (!current?.prices && current?.state === "pre") notes.add("No current odds.");
      for (const side of ["home","away"]) {
        const key = id + ":" + side, starters = current?.starters?.[side];
        if (!starters?.length) continue;
        const previous = checkedTeams.get(key);
        if (previous) {
          const removed = previous.filter(name => !starters.includes(name));
          const added = starters.filter(name => !previous.includes(name));
          if (removed.length || added.length) {
            const text = x.g[side] + " lineup changed: off " + removed.join(", ") + "; in " + added.join(", ") + ".";
            notes.add(text);
            x.changes.push({kind:"lineup",text});
          }
        }
        checkedTeams.set(key,starters);
      }
      if (current?.state === "pre") {
        notes.add(current.starters?.home && current.starters?.away ? "Both starting lineups reported." : "Starting lineups incomplete or unavailable.");
        if (!current.out) notes.add("Absences unknown.");
      }
      messages.set(String(id),[...notes].join(" "));
    }
    document.querySelectorAll("[data-pick-alert]").forEach(el => {
      const message = messages.get(el.dataset.pickAlert);
      if (message == null) return;
      el.textContent = "Last check " + new Date().toLocaleTimeString() + " · " + message;
      if (!blocked.has(el.dataset.pickAlert)) return;
      const deadline = el.closest("article")?.querySelector("[data-pick-deadline]");
      if (deadline) {
        deadline.dataset.invalid = "1";
        deadline.textContent = "Status or kickoff changed · affected games excluded";
      }
    });
    syncPicks();
  }

  async function evaluate() {
    const button = $("bs-eval");
    let picks = slip.map((k) => byKey.get(k));
    let live = null; let liveError = null;
    button.disabled = true; button.textContent = D.live ? "Checking live prices…" : "Checking…";
    try { live = await fetchLive(picks); } catch (error) { liveError = String(error.message || error); }
    if (live) picks = picks.map((x) => E.liveLeg(x, live.games[x.g.id], D.markets, D.board.history));
    if (live) showPickChecks(live, picks);
    const r = E.evaluate(picks, { rules, history: D.board.history, now: now(), cands, cap: rules.cap_mix, maxLegs: rules.max_legs, name });
    if (r) r.live = { checkedAt: live?.checkedAt || null, error: liveError, local: !D.live };
    evaluated = r;
    button.textContent = "Check my slip"; button.disabled = !slip.length;
    $("bs-stale").hidden = true;
    $("bs-report").innerHTML = r ? report(r) : "";
    // The report opens in a window over whichever tab the slip is on; on a phone the slip folds away under it.
    if (!r) return;
    if (phone()) setOpen(false);
    const dlg = $("bs-dlg");
    if (!dlg.open) {
      const tip = document.getElementById("tip");
      if (tip && tip.parentElement !== dlg) { tipHome = tip.parentElement; dlg.append(tip); }
      // The page under the window does not scroll while it is open.
      document.documentElement.style.overflow = "hidden";
      dlg.showModal();
    }
    dlg.scrollTop = 0;
  }

  function order() { slip.sort((a, b) => byKey.get(a).g.kickoff.localeCompare(byKey.get(b).g.kickoff)); }
  function setSlip(keys) {
    const ready = available(keys);
    if (keys.length && !ready.length) return false;
    slip = ready;
    order(); note = ""; save(); drawSlip(); syncButtons(); return true;
  }

  // Filters
  const sports = [...new Set(D.board.games.map((g) => g.sport))];
  $("bs-sports").innerHTML = [["all", "All sports"], ...sports.map((s) => [s, sportName(s)])].map(([s, t], i) => `<button type="button" class="bs-sport" data-s="${esc(s)}" aria-pressed="${i === 0}">${esc(t)}</button>`).join("");
  // League chips (the page's shared ones, COMMON_SCRIPT): All, or any number of leagues, kept on this device.
  const comps = () => [...new Set(D.board.games.filter((g) => !started(g) && (state.sport === "all" || g.sport === state.sport)).map((g) => g.competition))].sort((a, b) => name(a).localeCompare(name(b)));
  try { state.comps = new Set(JSON.parse(localStorage.getItem("si-pick:builder")) || []); } catch {}
  const drawComps = () => {
    const here = comps();
    for (const c of [...state.comps]) if (!here.includes(c)) state.comps.delete(c);
    $("bs-comp").innerHTML = `<button type="button" class="filter" data-league="all" aria-pressed="${!state.comps.size}">All leagues</button>${here.map((c) => `<button type="button" class="filter" data-league="${esc(c)}" aria-pressed="${state.comps.has(c)}">${league(c)}</button>`).join("")}`;
  };
  // Football leagues with no game this week (a winter break, or between seasons), greyed under the chips
  // so a missing league reads as resting, not as a gap. Shown with All sports or Football.
  const restDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const drawRest = () => {
    const box = $("bs-rest"); if (!box) return;
    const rest = (D.board.resting || []).filter(() => state.sport === "all" || state.sport === "soccer").sort((a, b) => name(a.competition).localeCompare(name(b.competition)));
    box.hidden = !rest.length;
    const slug = (n) => n.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const pill = (r) => {
      const tip = esc(`${name(r.competition)}: last game ${restDate(r.last)}; ${r.next ? `next game ${restDate(r.next)}` : "ESPN lists no next game yet"}`);
      const inner = `${league(r.competition)} <b>${r.next ? `back ${esc(restDate(r.next))}` : "no date yet"}</b>`;
      return D.leagues ? `<a class="bs-rest-x" href="${esc(`${D.leagues}${slug(name(r.competition))}/return`)}" data-tip="${tip}">${inner}</a>` : `<span class="bs-rest-x" data-tip="${tip}">${inner}</span>`;
    };
    box.innerHTML = rest.length ? `<span>Not playing this week:</span>${rest.map(pill).join("")}` : "";
  };
  drawRest();
  $("bs-day").innerHTML = `<option value="">Every day</option>${[...new Set(D.board.games.map((g) => dayOf(g.kickoff)))].map((d) => `<option value="${d}">${esc(dayName(d))}</option>`).join("")}`;
  drawComps();
  $("bs-sports").addEventListener("click", (ev) => {
    const b = ev.target.closest(".bs-sport"); if (!b) return;
    state.sport = b.dataset.s;
    document.querySelectorAll(".bs-sport").forEach((x) => x.setAttribute("aria-pressed", x === b)); drawComps(); drawRest(); drawList();
  });
  $("bs-day").addEventListener("change", (ev) => { state.day = ev.target.value; drawList(); });
  $("bs-comp").addEventListener("si-pick", (ev) => { state.comps = new Set(ev.detail); drawList(); });
  let typing;
  $("bs-q").addEventListener("input", (ev) => { clearTimeout(typing); typing = setTimeout(() => { state.q = ev.target.value; drawList(); }, 150); });
  $("bs-only").addEventListener("change", (ev) => { state.only = ev.target.checked; drawList(); });

  // Picking and the slip
  $("bs-list").addEventListener("click", (ev) => { const b = ev.target.closest(".bs-odd"); if (b && !b.disabled) toggle(b.dataset.key); });
  $("bs-legs").addEventListener("click", (ev) => { const b = ev.target.closest(".bs-x"); if (b) toggle(b.dataset.key); });
  $("bs-clear").addEventListener("click", () => { setSlip([]); });
  for (const button of presets.keys()) button.addEventListener("click", () => loadUpcoming(button));
  $("bs-value").addEventListener("click", () => {
    const top = E.valueStart(D.board.games, { now: now(), books: allChosen() ? null : chosen });
    if (top.length && !setSlip(top.map((v) => v.key))) return;
    note = top.length ? `Loaded the ${top.length === 1 ? "best value bet" : `${top.length} best value bets`} from different games: ${top.map((v) => `${v.l.t} +${(v.edge * 100).toFixed(1)}% at ${offerText(v.best)}`).join(", ")}. Best placed as singles; check them to see them as a slip.`
      : "No value bet right now: no book or exchange pays above Pinnacle's fair chance. The midday refresh checks again.";
    drawSlip();
  });
  $("bs-eval").addEventListener("click", evaluate);
  $("bs-stale-btn").addEventListener("click", evaluate);
  $("bs-dlg-x").addEventListener("click", () => $("bs-dlg").close());
  // A click on the dimmed page around the window closes it too (outside its box, not in its margins).
  $("bs-dlg").addEventListener("click", (ev) => {
    const b = $("bs-dlg").getBoundingClientRect();
    if (ev.target === $("bs-dlg") && (ev.clientX < b.left || ev.clientX > b.right || ev.clientY < b.top || ev.clientY > b.bottom)) $("bs-dlg").close();
  });
  // The page's tooltip box would sit under the window: it moves into the window while it is open.
  let tipHome = null;
  $("bs-dlg").addEventListener("close", () => {
    document.documentElement.style.overflow = "";
    const tip = document.getElementById("tip"); if (tip && tipHome) { tipHome.append(tip); tipHome = null; }
  });
  $("bs-report").addEventListener("input", (ev) => {
    const t = ev.target;
    if (t.classList?.contains("bs-in")) {
      typed[book][t.dataset.key] = { ...entry(t.dataset.key), [t.dataset.f]: t.value };
      const x = evaluated?.legs.find((y) => y.key === t.dataset.key);
      const cell = [...document.querySelectorAll("[data-cmp]")].find((c) => c.dataset.cmp === t.dataset.key);
      if (x && cell) cell.innerHTML = compare(x);
    } else if (t.id === "bs-slip-in") typed.slip[book] = t.value;
    else if (t.id === "bs-stake-in") { typed.stake = t.value; $("bs-stake").value = t.value; drawStake(); }
    else if (t.id !== "bs-maker") return;
    if (t.id === "bs-maker") { typed.maker[book] = t.checked; document.querySelectorAll("[data-cmp]").forEach((c) => { const x = evaluated?.legs.find((y) => y.key === c.dataset.cmp); if (x) c.innerHTML = compare(x); }); }
    saveTyped();
    if (evaluated) $("bs-sum").textContent = summary(evaluated);
    if ($("bs-place").textContent === "Saved") { $("bs-place").textContent = `Save as placed at ${B().name}`; $("bs-place").disabled = !D.bets; }
  });
  $("bs-report").addEventListener("click", (ev) => {
    const t = ev.target.closest("button"); if (!t) return;
    if (t.id === "bs-place") { place(); return; }
    if (t.classList.contains("bs-book")) { book = t.dataset.book; try { localStorage.setItem("bs-book", book); } catch {} drawPlaced(); return; }
    if (t.id === "bs-use-engine" && evaluated?.engine) { setSlip(evaluated.engine.picks.map((x) => x.key)); evaluate(); }
    else if (t.classList.contains("bs-swap")) { setSlip(slip.map((k) => (k === t.dataset.from ? t.dataset.to : k))); evaluate(); }
    else if (t.id === "bs-swap-all" && evaluated) { const m = new Map(evaluated.legs.filter((x) => x.swap).map((x) => [x.key, x.swap.key])); setSlip(slip.map((k) => m.get(k) || k)); evaluate(); }
  });

  if ($("val-list")) {
    $("val-sports").addEventListener("click", (ev) => {
      const b = ev.target.closest(".bs-sport"); if (!b) return;
      valState.sport = b.dataset.s;
      $("val-sports").querySelectorAll(".bs-sport").forEach((x) => x.setAttribute("aria-pressed", x === b)); drawValue();
    });
  }

  if ($("fav-list")) {
    $("fav-sports").addEventListener("click", (ev) => {
      const b = ev.target.closest(".bs-sport"); if (!b) return;
      favState.sport = b.dataset.s;
      $("fav-sports").querySelectorAll(".bs-sport").forEach((x) => x.setAttribute("aria-pressed", x === b)); drawFavs();
    });
  }

  // Picks, Favourites and Value add or remove a single leg, keeping the rest of the slip.
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest?.(".fav-add");
    if (!b || b.disabled) return;
    const x = byKey.get(b.dataset.key);
    if (!x || !available([x.key]).length) { b.disabled = true; return; }
    toggle(x.key);
  });

  function loadUpcoming(button) {
    const keys = loadable(button);
    const had = slip.length;
    if (!keys.length || !setSlip(keys)) return;
    note = `${had ? "Replaced your slip with" : "Loaded"} ${slip.length} upcoming ${slip.length === 1 ? "game" : "games"}. Check the updated odds in your slip.`;
    if (button.id === "bs-ten" && slip.length === D.ten.length) note += " The 10× slip is a long shot and returns less than it costs on average.";
    drawSlip(); if (phone()) pulse(); else setOpen(true);
  }
  document.addEventListener("click", (ev) => {
    const button = ev.target.closest?.(".slip-load[data-keys]");
    if (button) loadUpcoming(button);
  });
  /**
   * Following (follow.ts): a slip from Picks or Model slips, kept per account on the site (D.follows)
   * with each leg whole, so it is shown and settled after its games leave the board. The live scores
   * settle its legs (data-live, data-back for a long look back) and each result is written back.
   */
  let follows = null;
  let fwShow = "all";
  const keysOf = (f) => JSON.stringify(f.legs.map((l) => l.k).sort());
  const fwState = (f, l) => f.results?.[l.k]?.state || "";
  function fwTicket(f) {
    const states = f.legs.map((l) => fwState(f, l));
    if (states.includes("lost")) return ["critical", "✕ Lost"];
    if (states.every((s) => s === "won" || s === "void")) return ["good", "✓ Won"];
    if (f.legs.some((l) => !fwState(f, l) && Date.parse(l.kickoff) <= now())) return ["warning", "In play"];
    return ["neutral", "Open"];
  }
  const fwDone = (f) => fwTicket(f)[1] !== "In play" && fwTicket(f)[1] !== "Open";
  function fwLeg(f, l) {
    const r = f.results?.[l.k];
    const off = Date.parse(l.kickoff) <= now();
    const [tone, label] = r ? ({ won: ["good", "✓ Won"], lost: ["critical", "✕ Lost"], void: ["neutral", "Void"] })[r.state] : off ? ["warning", "Waiting for the score"] : ["neutral", "Not started"];
    const id = l.k.split("|")[0];
    // A kept result (data-kept) is not news: the live scores leave the slip's badge to the page.
    const live = r ? ` data-state="${esc(r.state)}" data-final="1" data-kept="1"` : ` data-live="${esc(`${l.sport}|${l.competition}|${id}|${new Date(l.kickoff).toISOString()}`)}" data-back="1080"`;
    return `<li class="fw-leg" data-k="${esc(l.k)}" data-leg="${esc(`${l.m}|${l.s}|${l.l ?? ""}`)}"${live}><div><div class="pick">${esc(l.t)}</div>
      <div class="muted small">${esc(l.home)} v ${esc(l.away)} · ${league(l.competition)} · ${esc(shortDay(l.kickoff))} ${esc(clock(l.kickoff))}<span data-live-out>${r ? ` · <b>${esc(r.score)}</b>` : ""}</span></div></div>
      <div class="fw-right">${l.price ? `<span class="fw-px">${esc(l.price.toFixed(2))}</span> ` : ""}<span class="badge ${tone}" data-leg-out>${esc(label)}</span></div></li>`;
  }
  function fwCard(f) {
    const [tone, label] = fwTicket(f);
    const priced = f.legs.every((l) => l.price);
    const pays = priced ? f.legs.reduce((a, l) => a * (fwState(f, l) === "void" ? 1 : l.price), 1) : null;
    const chance = f.legs.every((l) => l.chance) ? f.legs.reduce((a, l) => a * l.chance, 1) : null;
    const won = f.legs.filter((l) => fwState(f, l) === "won").length;
    const from = f.source === "model" ? "Model slips" : "Picks";
    return `<article class="fw-card" data-ticket data-id="${esc(f.id)}"><div class="fw-top"><div><h3>${esc(f.title)}</h3>
      <div class="muted small fw-meta">From ${from} · followed ${esc(shortDay(f.followedAt))} ${esc(clock(f.followedAt))}</div></div>
      <span class="badge ${tone}" data-ticket-out>${esc(label)}</span></div>
      <div class="fw-nums">${pays ? `<span>Pays <b>${esc(times(pays))}</b></span>` : ""}${chance ? `<span>Chance all win <b>${esc(exact(chance))}</b></span>` : ""}<span>Legs won <b>${won} of ${f.legs.length}</b></span></div>
      <ul class="fw-legs">${f.legs.map((l) => fwLeg(f, l)).join("")}</ul>
      <button type="button" class="fw-stop" data-id="${esc(f.id)}">Stop following</button></article>`;
  }
  function drawFollows() {
    const box = $("follow-list"); if (!box) return;
    if (!D.follows) { box.innerHTML = `<p class="empty">Following works on the live site, where followed slips are kept.</p>`; return; }
    if (follows === null) return;
    const open = follows.filter((f) => !fwDone(f)), done = follows.filter(fwDone);
    const shown = fwShow === "open" ? open : fwShow === "done" ? done : follows;
    $("fw-filter").innerHTML = [["all", `All ${follows.length}`], ["open", `Open ${open.length}`], ["done", `Settled ${done.length}`]].map(([k, t]) => `<button type="button" class="bs-sport" data-f="${k}" aria-pressed="${k === fwShow}">${esc(t)}</button>`).join("");
    const wins = done.filter((f) => fwTicket(f)[1] === "✓ Won").length;
    $("fw-sum").textContent = done.length ? `${wins} of ${done.length} settled slips won.` : "";
    box.innerHTML = shown.length ? `<div class="fw-list">${shown.map(fwCard).join("")}</div>`
      : `<p class="empty">${follows.length ? "None here." : "You follow no slip yet. Press Follow this slip on Picks or Model slips."}</p>`;
    markFollowed();
    dispatchEvent(new Event("live-scores:check"));
  }
  /** Follow buttons for a slip already followed say so, and take you to the tab. */
  function markFollowed() {
    const have = new Set((follows || []).map(keysOf));
    for (const b of document.querySelectorAll(".slip-follow")) {
      let keys = []; try { keys = JSON.parse(b.dataset.keys); } catch {}
      const on = have.has(JSON.stringify([...keys].sort()));
      b.setAttribute("aria-pressed", String(on)); b.textContent = on ? "✓ Following: see the tab" : "Follow this slip";
    }
  }
  async function loadFollows() {
    if (!D.follows) { drawFollows(); return; }
    try {
      const r = await fetch(D.follows, { credentials: "same-origin", cache: "no-store" });
      if (r.status === 401) { const box = $("follow-list"); if (box) box.innerHTML = `<p class="empty">Sign in to see the slips you follow.</p>`; return; }
      if (!r.ok) throw new Error(String(r.status));
      follows = (await r.json()).follows || [];
    } catch { const box = $("follow-list"); if (box) box.innerHTML = `<p class="empty">The slips you follow could not be read just now. Reload to try again.</p>`; return; }
    drawFollows();
  }
  document.addEventListener("click", async (ev) => {
    const b = ev.target.closest?.(".slip-follow"); if (!b) return;
    if (b.getAttribute("aria-pressed") === "true") { document.querySelector('nav [data-panel="follow"]')?.click(); scrollTo(0, 0); return; }
    if (!D.follows) { b.textContent = "Following works on the live site"; b.disabled = true; return; }
    let keys = []; try { keys = JSON.parse(b.dataset.keys); } catch {}
    const legs = keys.map((k) => byKey.get(k)).filter(Boolean).map((x) => ({ k: x.key, sport: x.g.sport, competition: x.g.competition, kickoff: x.g.kickoff, home: x.g.home, away: x.g.away, t: x.l.t, price: x.l.p, chance: x.l.c }));
    if (!legs.length) { b.textContent = "Its games have left the board"; b.disabled = true; return; }
    b.disabled = true; b.textContent = "Following…";
    try {
      const r = await fetch(D.follows, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ source: b.dataset.source, title: b.dataset.title, legs }) });
      if (r.status === 401) { b.textContent = "Sign in to follow slips"; return; }
      if (!r.ok) throw new Error(String(r.status));
      const { follow } = await r.json();
      follows = [follow, ...(follows || []).filter((f) => f.id !== follow.id)];
      drawFollows();
      if (D.follows === "/api/intel/follows") {
        window.dispatchEvent(new Event("sv:slips-changed"));
        if (!b.parentElement?.querySelector(".saved-model-link")) b.insertAdjacentHTML("afterend", ' <a class="saved-model-link" href="/my-bets?source=model">View in My Slips →</a>');
      }
    } catch { b.textContent = "Not saved: try again"; }
    finally { b.disabled = false; }
  });
  document.addEventListener("click", async (ev) => {
    const f = ev.target.closest?.("#fw-filter .bs-sport"); if (f) { fwShow = f.dataset.f; drawFollows(); return; }
    const b = ev.target.closest?.(".fw-stop"); if (!b || !D.follows) return;
    if (!confirm("Stop following this slip? It leaves this tab.")) return;
    b.disabled = true;
    try {
      const r = await fetch(D.follows, { method: "DELETE", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ id: b.dataset.id }) });
      if (!r.ok && r.status !== 404) throw new Error(String(r.status));
      follows = follows.filter((x) => x.id !== b.dataset.id); drawFollows();
    } catch { b.disabled = false; b.textContent = "Not stopped: try again"; }
  });
  // A leg the live scores settle is written back once, so the slip stays settled after the look-back.
  if ($("follow-list")) new MutationObserver(() => {
    if (!follows || !D.follows) return;
    for (const card of document.querySelectorAll("#follow-list .fw-card")) {
      const f = follows.find((x) => x.id === card.dataset.id); if (!f) continue;
      const results = {};
      for (const el of card.querySelectorAll(".fw-leg[data-final]")) {
        const k = el.dataset.k, st = el.dataset.state, score = el.querySelector("[data-live-out] b")?.textContent || "";
        if (f.results?.[k] || !["won", "lost", "void"].includes(st) || !/^\d{1,3}-\d{1,3}$/.test(score)) continue;
        results[k] = { state: st, score };
      }
      if (!Object.keys(results).length) continue;
      f.results = { ...results, ...f.results };
      fetch(D.follows, { method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ id: f.id, results }) }).catch(() => {});
      const won = f.legs.filter((l) => fwState(f, l) === "won").length;
      const nums = card.querySelector(".fw-nums span:last-child b"); if (nums) nums.textContent = `${won} of ${f.legs.length}`;
    }
  }).observe($("follow-list"), { subtree: true, attributes: true, attributeFilter: ["data-final"] });
  loadFollows();

  // Refresh all copies together, including when returning from a sleeping tab.
  let kickoffTimer;
  function refreshAvailability() {
    clearTimeout(kickoffTimer);
    const time = now();
    syncPicks();
    document.dispatchEvent(new Event("si-kickoff-refresh"));
    let next = Infinity;
    for (const game of D.board.games) {
      const start = Date.parse(game.kickoff);
      if (start > time) next = Math.min(next, start);
    }
    if (Number.isFinite(next)) kickoffTimer = setTimeout(refreshAvailability, Math.min(2147483647, next - time + 10));
  }
  window.addEventListener("pageshow", refreshAvailability);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshAvailability(); });

  // Games kick off while the page is open: redraw the slip each minute so started legs show.
  setInterval(() => {
    syncPicks();
    if (slip.some((k) => started(byKey.get(k).g))) drawSlip();
  }, 60000);

  /**
   * The "Prices from" row under the tabs. From All, a click on one book shows only it; after that a
   * click adds or removes a book, and taking the last one away, or All, shows every book again.
   */
  function drawBooks() {
    const box = $("px-books"); if (!box) return;
    const all = allChosen();
    box.innerHTML = `<span class="muted small">Prices from</span><button type="button" class="px-book" data-b="" aria-pressed="${all}">All</button>${PRICE_BOOKS.map(([k, t]) => `<button type="button" class="px-book" data-b="${k}" aria-pressed="${!all && chosen.includes(k)}"${k === "pinnacle" ? ' data-tip="The sharpest book: to compare with, it takes no bets from the US"' : isExchange(k) ? ' data-tip="An exchange: its price is shown after the taker fee"' : ""}>${esc(t)}</button>`).join("")}${EU.length ? `<span class="px-sep" aria-hidden="true"></span><button type="button" class="px-book" data-eu="1" aria-pressed="${euOn}" data-tip="${esc(`Soccer only, added to the books above: ${EU.map(bookName).join(", ")}. Licensed in European countries, none in a US state.`)}">European books</button>` : ""}`;
  }
  function chooseBook(k) {
    const all = allChosen();
    chosen = !k ? PRICE_BOOKS.map(([b]) => b) : all ? [k] : chosen.includes(k) ? chosen.filter((b) => b !== k) : PRICE_BOOKS.map(([b]) => b).filter((b) => b === k || chosen.includes(b));
    if (!chosen.length) chosen = PRICE_BOOKS.map(([b]) => b);
    try { localStorage.setItem("px-books", JSON.stringify(chosen)); } catch {}
    redrawPrices();
  }
  function redrawPrices() { drawBooks(); drawList(); drawSlip(); drawFavs(); drawValue(); drawPicks(); }
  if ($("px-books")) $("px-books").addEventListener("click", (ev) => {
    const b = ev.target.closest(".px-book"); if (!b) return;
    if (b.dataset.eu) { euOn = !euOn; try { localStorage.setItem("px-eu", euOn ? "1" : "0"); } catch {} redrawPrices(); return; }
    chooseBook(b.dataset.b);
  });
  /**
   * The Picks tab's prices (weekly.ts marks each with its leg's key): the best among the chosen books,
   * and each slip's price and return at the best one sportsbook that prices all its legs. A leg not on
   * the board any more keeps the engine's price.
   */
  function drawPicks() {
    document.querySelectorAll(".px[data-k]").forEach((el) => {
      const x = byKey.get(el.dataset.k); if (!x) return;
      const q = bestQuote(x.l);
      el.textContent = q ? `${el.dataset.pre || ""}${quoteNum(q)}${chosen.length > 1 ? ` ${bookName(q.book)}` : ""}` : `${el.dataset.pre || ""}–`;
      el.title = q ? quoteText(q) : noneText();
    });
    document.querySelectorAll(".px-slip[data-ks]").forEach((el) => {
      let ks = [], cs = [];
      try { ks = JSON.parse(el.dataset.ks); cs = JSON.parse(el.dataset.cs); } catch { return; }
      const xs = ks.map((k) => byKey.get(k));
      const coverage = el.closest("article")?.querySelector("[data-book-check]");
      if (xs.some((x) => !x)) {
        if (coverage) coverage.textContent = "Single-book coverage unknown: missing quotes.";
        return;
      }
      const one = slipBook(xs.map((x) => x.l));
      if (coverage) coverage.textContent = one && !one.est
        ? bookName(one.book) + " lists each leg individually. Combined acceptance and payout limits unverified."
        : "No selected sportsbook has verified individual prices for every leg.";
      const target = Number(el.dataset.target);
      const below = one && one.price < target ? " (below target)" : "";
      el.innerHTML = one ? `Pays <b>${esc(times(one.price))}</b>${below}${chosen.length > 1 ? ` at ${esc(bookName(one.book))}` : ""} · returns ${(one.price * cs.reduce((a, c) => a * c, 1)).toFixed(2)} per 1 staked on average`
        : esc(chosen.length === 1 ? `${bookName(chosen[0])} does not price every leg` : "No one book you chose prices every leg");
    });
  }

  drawBooks(); drawPicks(); refreshAvailability();
  drawList(); drawSlip(); drawFavs(); drawValue(); setOpen(startOpen && slip.length > 0 && !phone());
  pull();
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pull(); });
})();

// My bets' bets saved from this browser since its build (builder.client.js keepSaved), shown before
// the next refresh reads them from the database and scores them. A build after a save drops it here.
if (typeof document === "object" && document.getElementById("mb-local")) (() => {
  const box = document.getElementById("mb-local");
  const built = Date.parse(box.dataset.built || "") || 0;
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (m) => `&#${m.charCodeAt(0)};`);
  const usd = (x) => `$${x >= 100 ? Math.round(x) : x.toFixed(2)}`;
  const when = (iso) => new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const card = (b) => {
    const head = b.exchange ? `${b.legs.length} trade${b.legs.length === 1 ? "" : "s"}`
      : `${b.legs.length}-leg slip · pays ${b.pays.toFixed(2)}${b.stake ? ` · ${usd(b.stake)} in · returns ${usd(b.stake * b.pays)} if it wins` : ""}`;
    const legs = b.legs.map((l) => `<li><span class="pick">${esc(l.pick)}</span> <span class="muted small">${esc(l.home)} v ${esc(l.away)} · ${esc(when(l.kickoff))} · at ${esc(l.shown)}</span></li>`).join("");
    return `<article class="card mb-bet"><div class="slip-head"><div><b>${esc(b.name)}</b> <span class="muted small">· ${head} · saved ${esc(when(b.at))}</span></div><span class="badge neutral">Saved</span></div><ul class="mb-local-legs">${legs}</ul></article>`;
  };
  const draw = () => {
    let list = [];
    try { list = JSON.parse(localStorage.getItem("mb-saved") || "[]"); } catch {}
    list = Array.isArray(list) ? list.filter((b) => b && Array.isArray(b.legs) && Date.parse(b.at) > built && Date.now() - Date.parse(b.at) < 4 * 864e5) : [];
    try { localStorage.setItem("mb-saved", JSON.stringify(list)); } catch {}
    box.innerHTML = list.length ? `<h3>Just saved</h3><p class="muted small">Saved from this browser since this page was built. The next refresh reads ${list.length === 1 ? "it" : "them"} from the database, then follows each leg to its result, with the closing price, below.</p><div class="mb-list">${list.map(card).join("")}</div>` : "";
  };
  draw();
  document.addEventListener("mb-saved", draw);
  window.addEventListener("storage", (ev) => { if (ev.key === "mb-saved") draw(); });
})();

// My bets' stake guide (mybets.ts stakeGuide): the bankroll typed there, kept in this browser only,
// fills in each slip size's stake and what its longest normal losing run would cost.
if (typeof document === "object" && document.getElementById("mb-bankroll")) (() => {
  const input = document.getElementById("mb-bankroll");
  const usd = (x) => `$${x >= 100 ? Math.round(x) : x.toFixed(2)}`;
  const draw = () => {
    const bank = Number(String(input.value).replace(/[$,\s]/g, ""));
    const ok = Number.isFinite(bank) && bank > 0;
    document.querySelectorAll("[data-stake]").forEach((td) => { td.textContent = ok ? usd(bank * Number(td.dataset.stake)) : "–"; });
    document.querySelectorAll("[data-run]").forEach((td) => {
      if (!ok) { td.textContent = "–"; return; }
      const cost = bank * Number(td.dataset.share) * Number(td.dataset.run);
      td.textContent = `${usd(cost)} (${Math.round((cost / bank) * 100)}%)`;
    });
  };
  try { input.value = localStorage.getItem("mb-bankroll") || ""; } catch {}
  input.addEventListener("input", () => { try { localStorage.setItem("mb-bankroll", input.value); } catch {} draw(); });
  draw();
})();
