// The Scores tab, run in the reader's browser: every game of a chosen day in the page's leagues,
// from LeagueCred's /admin/sports-intel/matches (ESPN's scoreboards), and one game's details from
// /admin/sports-intel/match (ESPN's summary) when it is opened. While a game of the day is in play
// the day is read again every minute (else every 15 minutes for today), and a score that went up
// pops with a GOAL banner, as on the rest of the page. Nothing is stored.
//
// SCORES_LOGIC is pure and is unit-tested (tests/unit/scores-tab.test.ts); the block after it draws the
// tab and only runs in a browser that has the tab on the page.

const SCORES_LOGIC = (() => {
  const ZONE = "America/New_York";
  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
  /** The US Eastern day of a moment, as ESPN files scoreboards: YYYYMMDD. */
  const etDay = (at) => dayFmt.format(new Date(at)).replace(/-/g, "");
  /** A YYYYMMDD day moved by n days. */
  const shiftDay = (day, n) => {
    const d = new Date(Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8) + n));
    return d.toISOString().slice(0, 10).replace(/-/g, "");
  };
  const toInput = (day) => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
  const fromInput = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value.replace(/-/g, "") : null);
  const dayLabel = (day) => new Date(Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8), 12)).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  const kickoff = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: ZONE });
  /** Whether a game counts as being played now: ESPN says in play, or it kicked off within 4 hours with no result. */
  const playing = (g, now) => g.state === "in" || (g.state === "pre" && Date.parse(g.kickoff) <= now && Date.parse(g.kickoff) >= now - 4 * 3600e3);
  /** Which side's score went up since the last read: "home", "away", "both" or null. */
  const scored = (before, after) => {
    if (!before || before.home.score === null || after.home.score === null) return null;
    const h = after.home.score > before.home.score, a = after.away.score > before.away.score;
    return h && a ? "both" : h ? "home" : a ? "away" : null;
  };
  const WORD = { soccer: "GOAL!", hockey: "GOAL!", football: "SCORE!", baseball: "RUN!" };
  /** The banner for a score that went up, or null where scores move too often to flag (basketball). */
  const banner = (sport, side, g) => (!side || !WORD[sport] ? null : WORD[sport] + (side === "both" ? "" : ` ${g[side].short || g[side].name}`));
  /** One league's games to show, all or only those in play, in kickoff order. */
  const visible = (games, liveOnly, now) => (games ?? [])
    .filter((g) => !liveOnly || playing(g, now))
    .sort((x, y) => Date.parse(x.kickoff) - Date.parse(y.kickoff) || x.home.name.localeCompare(y.home.name));
  /** How often to read the day again, in ms, or 0 for not at all: a day with a game in play every minute, today every 15 minutes. */
  const every = (day, leagues, now) => {
    const all = Object.values(leagues ?? {}).flat().filter(Boolean);
    if (all.some((g) => playing(g, now))) return 60e3;
    return day === etDay(now) ? 15 * 60e3 : 0;
  };
  /** A link the page may open: ESPN's own pages only. */
  const safeLink = (href) => (typeof href === "string" && /^https:\/\/([a-z0-9-]+\.)*espn\.com\//.test(href) ? href : null);
  return { etDay, shiftDay, toInput, fromInput, dayLabel, kickoff, playing, scored, banner, visible, every, safeLink };
})();

(() => {
  const root = typeof document === "object" && document.getElementById("sc");
  const main = root && document.querySelector("main[data-matches]");
  if (!root || !main) return;
  const L = SCORES_LOGIC;
  const DAY_ACTION = main.dataset.matches, GAME_ACTION = main.dataset.match;
  const LEAGUES = JSON.parse(root.dataset.leagues || "[]");
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (m) => `&#${m.charCodeAt(0)};`);
  const $ = (sel) => root.querySelector(sel);
  const state = { day: L.etDay(Date.now()), sport: "all", liveOnly: false, data: null, scores: new Map(), open: null, detail: null, closed: new Set(), loading: false, timer: 0, wanted: 0 };
  const SPORTS = [["all", "All"], ["soccer", "Football"], ["basketball", "Basketball"], ["football", "American football"], ["hockey", "Hockey"], ["baseball", "Baseball"]];
  const BIG = 16; // a league with more games than this starts folded (college basketball has 100 on a Saturday)

  const status = (g) => {
    if (g.state === "in") return `<span class="sc-live" title="In play">${esc(g.detail || "Live")}</span>`;
    if (g.state === "post") return `<span class="sc-ft">${esc(g.detail || "FT")}</span>`;
    if (/postponed|canceled|cancelled|suspended|delayed/i.test(g.detail || "")) return `<span class="sc-off">${esc(g.detail)}</span>`;
    return `<span class="sc-ko">${esc(L.kickoff(g.kickoff))}</span>`;
  };
  const crest = (side) => (side.logo && /^https:\/\//.test(side.logo) ? `<img class="sc-logo" src="${esc(side.logo)}" alt="" loading="lazy" width="20" height="20">` : `<span class="sc-logo"></span>`);
  const marks = (g, side) => {
    const list = (g.marks || []).filter((m) => m.side === side);
    if (!list.length) return "";
    return `<div class="sc-marks">${list.map((m) => `<span>${m.kind === "red" ? "🟥 " : ""}${esc(m.who)} ${esc(m.clock)}${m.kind === "pen" ? " (pen)" : m.kind === "og" ? " (og)" : ""}</span>`).join(", ")}</div>`;
  };
  const team = (g, side) => {
    const s = g[side], other = g[side === "home" ? "away" : "home"];
    const won = g.state === "post" && (s.winner || (s.score !== null && other.score !== null && s.score > other.score));
    return `<div class="sc-team${won ? " won" : ""}">${crest(s)}<span class="sc-name">${esc(s.name)}${s.record ? ` <span class="sc-rec">${esc(s.record)}</span>` : ""}</span><b class="sc-score" data-side="${side}">${s.score === null ? "" : esc(s.score)}</b></div>${marks(g, side)}`;
  };
  const rowKey = (g) => `${g.sport}|${g.league}|${g.id}`;
  const row = (g) => `<button type="button" class="sc-row${g.state === "in" ? " is-live" : ""}" data-key="${esc(rowKey(g))}" aria-expanded="${state.open === rowKey(g)}">
      <span class="sc-when">${status(g)}</span>
      <span class="sc-teams">${team(g, "home")}${team(g, "away")}</span>
      <span class="sc-tv">${(g.tv || []).slice(0, 3).map((t) => `<span class="sc-chip">${esc(t)}</span>`).join("")}${g.note && !/league|liga|serie|bundesliga|ligue|premier/i.test(g.note) ? `<span class="sc-note">${esc(g.note)}</span>` : ""}</span>
    </button>`;

  function drawDay() {
    const box = $("#sc-list");
    const now = Date.now();
    if (!state.data) { box.innerHTML = `<p class="empty">${state.loading ? "Reading the day's games from ESPN…" : "No games read yet."}</p>`; return; }
    let shown = 0, live = 0, failed = 0;
    const parts = [];
    for (const lg of LEAGUES) {
      const key = `${lg.s}/${lg.l}`;
      const games = state.data.leagues[key];
      if (games === null) failed++;
      if (state.sport !== "all" && lg.s !== state.sport) continue;
      const list = L.visible(games, state.liveOnly, now);
      if (!list.length) continue;
      const inPlay = list.filter((g) => L.playing(g, now)).length;
      live += inPlay; shown += list.length;
      const closed = state.closed.has(key) || (!state.closed.has(`open:${key}`) && list.length > BIG && !inPlay);
      parts.push(`<section class="sc-league" data-league="${esc(key)}">
        <button type="button" class="sc-lhead" aria-expanded="${!closed}"><span class="sc-flag" aria-hidden="true">${esc(lg.f)}</span><span class="sc-lname">${esc(lg.n)}</span><span class="sc-count">${list.length} game${list.length === 1 ? "" : "s"}${inPlay ? ` · <b class="sc-livecount">${inPlay} live</b>` : ""}</span><span class="sc-caret" aria-hidden="true">▾</span></button>
        <div class="sc-games"${closed ? " hidden" : ""}>${list.map(row).join("")}</div></section>`);
    }
    box.innerHTML = parts.join("") || `<p class="empty">${state.liveOnly ? "No game in play right now." : "No games on this day in these leagues."}</p>`;
    const sum = [`${shown} game${shown === 1 ? "" : "s"}`];
    if (live) sum.push(`${live} in play`);
    if (failed) sum.push(`${failed} league${failed === 1 ? "" : "s"} ESPN did not answer`);
    sum.push(`read ${new Date(state.data.checkedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET`);
    $("#sc-sum").textContent = sum.join(" · ");
    if (state.open) {
      const openRow = box.querySelector(`.sc-row[data-key="${CSS.escape(state.open)}"]`);
      if (openRow && state.detail) openRow.after(state.detail);
    }
  }

  // A score that went up since the last read: the score pops and a banner shows for 5 seconds.
  function flash(changes) {
    for (const [key, side, word] of changes) {
      const r = root.querySelector(`.sc-row[data-key="${CSS.escape(key)}"]`);
      if (!r) continue;
      for (const s of side === "both" ? ["home", "away"] : [side]) {
        const b = r.querySelector(`.sc-score[data-side="${s}"]`);
        if (b) { b.classList.add("lv-pop"); setTimeout(() => b.classList.remove("lv-pop"), 5000); }
      }
      if (!word) continue;
      const flag = document.createElement("span");
      flag.className = "lv-goal sc-goal"; flag.textContent = word; flag.setAttribute("role", "status");
      r.querySelector(".sc-when").append(flag);
      setTimeout(() => flag.remove(), 5000);
    }
  }

  async function loadDay(quiet = false) {
    if (state.loading) return;
    const day = state.day;
    state.loading = true;
    if (!quiet) { state.data = null; drawDay(); }
    try {
      const r = await fetch(DAY_ACTION, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ date: day, leagues: LEAGUES.map((l) => ({ sport: l.s, league: l.l })) }) });
      const data = await r.json().catch(() => null);
      if (day !== state.day) return;
      if (!r.ok || !data?.leagues) { if (!quiet) $("#sc-list").innerHTML = `<p class="empty">Could not read the games: ${esc(data?.error || `the site answered ${r.status}`)}.</p>`; return; }
      const changes = [];
      for (const games of Object.values(data.leagues)) for (const g of games || []) {
        const key = rowKey(g);
        const side = quiet ? L.scored(state.scores.get(key), g) : null;
        if (side) changes.push([key, side, L.banner(g.sport, side, g)]);
        state.scores.set(key, g);
      }
      state.data = data;
      drawDay();
      flash(changes);
      if (quiet && state.open) { const g = state.scores.get(state.open); if (g && L.playing(g, Date.now())) loadGame(state.open, true); }
    } catch {
      if (!quiet) $("#sc-list").innerHTML = `<p class="empty">Could not reach the site. Try again in a minute.</p>`;
    } finally {
      state.loading = false;
      schedule();
    }
  }

  function schedule() {
    clearTimeout(state.timer);
    const wait = state.data ? L.every(state.day, state.data.leagues, Date.now()) : 0;
    if (wait) state.timer = setTimeout(() => { if (!document.hidden && !root.closest("[hidden]")) loadDay(true); else schedule(); }, wait);
  }

  // One game's details, drawn under its row.
  const section = (title, body) => (body ? `<section class="sc-sec"><h4>${title}</h4>${body}</section>` : "");
  const MOMENT = { goal: "⚽", pen: "⚽", og: "⚽", miss: "✕", red: "🟥", yellow: "🟨", sub: "⇄", score: "●" };
  const MOMENT_NOTE = { pen: " (pen)", og: " (own goal)", miss: " (penalty missed)" };
  function drawGame(d) {
    const m = d.match, home = m.home.short || m.home.name, away = m.away.short || m.away.name;
    const tabs = [];
    const periods = d.periods && d.periods.home.length > 1 ? `<table class="sc-periods"><thead><tr><th></th>${d.periods.home.map((_, i) => `<th>${i + 1}</th>`).join("")}<th>T</th></tr></thead><tbody>
      <tr><th>${esc(home)}</th>${d.periods.home.map((x) => `<td>${esc(x)}</td>`).join("")}<td><b>${esc(m.home.score ?? "")}</b></td></tr>
      <tr><th>${esc(away)}</th>${d.periods.away.map((x) => `<td>${esc(x)}</td>`).join("")}<td><b>${esc(m.away.score ?? "")}</b></td></tr></tbody></table>` : "";
    const moments = d.moments.length ? `<ol class="sc-moments">${d.moments.map((x) => `<li class="${x.side || ""}"><span class="sc-clock">${esc(x.clock)}</span><span class="sc-ico" aria-hidden="true">${MOMENT[x.kind] || "•"}</span><span>${esc(x.text)}${MOMENT_NOTE[x.kind] || ""}${x.side ? ` <span class="muted small">${esc(x.side === "home" ? home : away)}</span>` : ""}${x.score ? ` <span class="muted small">${esc(x.score)}</span>` : ""}</span></li>`).join("")}</ol>` : "";
    const info = [...d.info];
    if (d.tv.length) info.push(["Watch", d.tv.map((t) => (t.kind && !/^tv$/i.test(t.kind) ? `${t.name} (${t.kind.toLowerCase()})` : t.name)).join(", ")]);
    if (d.winChance !== null && m.state === "in") info.push(["Win chance", `${esc(home)} ${Math.round(d.winChance * 100)}% (ESPN)`]);
    if (d.h2h) info.push(["Head to head", d.h2h]);
    if (d.line) info.push(["Line", d.line]);
    const infoHtml = info.length ? `<dl class="sc-info">${info.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : "";
    const formOf = (list) => list.map((r) => `<span class="sc-form ${r === "W" ? "w" : r === "L" ? "l" : "d"}">${esc(r)}</span>`).join("");
    const form = d.form && (d.form.home.length || d.form.away.length) ? `<div class="sc-two"><div><b>${esc(home)}</b> ${formOf(d.form.home)}</div><div><b>${esc(away)}</b> ${formOf(d.form.away)}</div></div>` : "";
    const people = (list, fmt) => (list.length ? `<ul class="sc-people">${list.map(fmt).join("")}</ul>` : `<p class="muted small">None listed.</p>`);
    const leaders = d.leaders ? `<div class="sc-two"><div><b>${esc(home)}</b>${people(d.leaders.home, ([c, n, v]) => `<li>${esc(c)}: ${esc(n)} <b>${esc(v)}</b></li>`)}</div><div><b>${esc(away)}</b>${people(d.leaders.away, ([c, n, v]) => `<li>${esc(c)}: ${esc(n)} <b>${esc(v)}</b></li>`)}</div></div>` : "";
    const injuries = d.injuries ? `<div class="sc-two"><div><b>${esc(home)}</b>${people(d.injuries.home, ([n, s]) => `<li>${esc(n)} <span class="muted">${esc(s)}</span></li>`)}</div><div><b>${esc(away)}</b>${people(d.injuries.away, ([n, s]) => `<li>${esc(n)} <span class="muted">${esc(s)}</span></li>`)}</div></div>` : "";
    const news = d.news.length ? `<ul class="sc-people">${d.news.map((a) => { const href = L.safeLink(a.link); return `<li>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(a.headline)}</a>` : esc(a.headline)}</li>`; }).join("")}</ul>` : "";
    const espn = L.safeLink(d.link);
    tabs.push(["Summary", periods + section("Key moments", moments) + infoHtml + section("Form, last five", form) + section("Leaders", leaders) + section("Injuries", injuries) + section("League news", news) + (espn ? `<p class="small"><a href="${esc(espn)}" target="_blank" rel="noopener noreferrer">Open on ESPN ↗</a></p>` : "")]);
    if (d.stats.length) {
      const n = (v) => { const x = parseFloat(String(v).replace(/[^0-9.\-]/g, "")); return Number.isFinite(x) ? x : null; };
      tabs.push(["Stats", `<div class="sc-stats"><div class="sc-shead"><b>${esc(home)}</b><b>${esc(away)}</b></div>${d.stats.map((s) => {
        const a = n(s.home), b = n(s.away), plain = /-/.test(s.home) || a === null || b === null || a + b <= 0;
        const share = plain ? 50 : (a / (a + b)) * 100;
        return `<div class="sc-stat"><span>${esc(s.home)}</span><span class="sc-slabel">${esc(s.label)}</span><span>${esc(s.away)}</span>${plain ? "" : `<span class="sc-sbar"><i style="width:${share.toFixed(1)}%"></i></span>`}</div>`;
      }).join("")}</div>`]);
    }
    if (d.lineups) {
      const side = (t, name) => `<div><h4>${esc(name)}${t.formation ? ` <span class="muted small">${esc(t.formation)}</span>` : ""}</h4><ul class="sc-xi">${t.starters.map((p) => `<li><span class="sc-no">${esc(p.jersey ?? "")}</span>${esc(p.name)}${p.pos ? ` <span class="muted small">${esc(p.pos)}</span>` : ""}${p.off ? ' <span class="sc-off-ico" title="Substituted off">↓</span>' : ""}</li>`).join("")}</ul>${t.subs.length ? `<p class="muted small">Substitutes</p><ul class="sc-xi subs">${t.subs.map((p) => `<li><span class="sc-no">${esc(p.jersey ?? "")}</span>${esc(p.name)}${p.on ? ' <span class="sc-on-ico" title="Came on">↑</span>' : ""}</li>`).join("")}</ul>` : ""}</div>`;
      tabs.push(["Line-ups", `<div class="sc-two">${side(d.lineups.home, m.home.name)}${side(d.lineups.away, m.away.name)}</div>`]);
    }
    if (d.box) {
      const table = (b, name) => (b.rows.length ? `<div class="sc-boxwrap"><h4>${esc(name)}</h4><table class="sc-box"><thead><tr><th>Player</th>${b.labels.map((l) => `<th>${esc(l)}</th>`).join("")}</tr></thead><tbody>${b.rows.map((r) => `<tr${r.starter ? ' class="starter"' : ""}><th>${esc(r.name)}</th>${r.stats.map((x) => `<td>${esc(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : "");
      const body = table(d.box.home, m.home.name) + table(d.box.away, m.away.name);
      if (body) tabs.push(["Box score", body]);
    }
    if (d.commentary.length) tabs.push(["Commentary", `<ol class="sc-comm">${d.commentary.map((c) => `<li><span class="sc-clock">${esc(c.clock)}</span><span>${esc(c.text)}${c.score ? ` <span class="muted small">${esc(c.score)}</span>` : ""}</span></li>`).join("")}</ol>`]);
    const chosen = Math.max(0, tabs.findIndex(([t]) => t === (state.detail?.dataset.tab || "Summary")));
    return `<div class="sc-dtabs" role="tablist">${tabs.map(([t], i) => `<button type="button" role="tab" aria-selected="${i === chosen}" data-tab="${esc(t)}">${esc(t)}</button>`).join("")}</div>
      ${tabs.map(([t, body], i) => `<div class="sc-dbody" data-body="${esc(t)}"${i === chosen ? "" : " hidden"}>${body || '<p class="muted">Nothing from ESPN yet.</p>'}</div>`).join("")}`;
  }

  async function loadGame(key, quiet = false) {
    const [sport, league, id] = key.split("|");
    let box = state.detail;
    if (!box || box.dataset.key !== key) {
      box = document.createElement("div");
      box.className = "sc-detail"; box.dataset.key = key; box.dataset.tab = "Summary";
      state.detail = box;
    }
    if (!quiet) box.innerHTML = `<p class="muted">Reading the game from ESPN…</p>`;
    const openRow = root.querySelector(`.sc-row[data-key="${CSS.escape(key)}"]`);
    if (openRow && box.previousElementSibling !== openRow) openRow.after(box);
    try {
      const r = await fetch(GAME_ACTION, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ sport, league, id }) });
      const d = await r.json().catch(() => null);
      if (state.open !== key) return;
      if (!r.ok || !d?.match) { if (!quiet) box.innerHTML = `<p class="muted">${esc(d?.error || "ESPN did not answer; try again in a minute.")}</p>`; return; }
      box.innerHTML = drawGame(d);
    } catch {
      if (!quiet) box.innerHTML = `<p class="muted">Could not reach the site. Try again in a minute.</p>`;
    }
  }

  function setDay(day) {
    state.day = day; state.open = null; state.detail = null; state.scores.clear();
    $("#sc-date").value = L.toInput(day);
    $("#sc-day").textContent = L.dayLabel(day) + (day === L.etDay(Date.now()) ? " · today" : "");
    loadDay();
  }

  root.addEventListener("click", (event) => {
    const t = event.target.closest("button,a");
    if (!t || !root.contains(t)) return;
    if (t.dataset.shift) return setDay(L.shiftDay(state.day, +t.dataset.shift));
    if (t.id === "sc-today") return setDay(L.etDay(Date.now()));
    if (t.dataset.sport) { state.sport = t.dataset.sport; for (const b of root.querySelectorAll("[data-sport]")) b.setAttribute("aria-pressed", b === t); return drawDay(); }
    if (t.id === "sc-liveonly") { state.liveOnly = !state.liveOnly; t.setAttribute("aria-pressed", state.liveOnly); return drawDay(); }
    if (t.classList.contains("sc-lhead")) {
      const key = t.closest(".sc-league").dataset.league, games = t.nextElementSibling, open = games.hidden;
      games.hidden = !open; t.setAttribute("aria-expanded", open);
      state.closed.delete(key); state.closed.delete(`open:${key}`); state.closed.add(open ? `open:${key}` : key);
      return;
    }
    if (t.classList.contains("sc-row")) {
      const key = t.dataset.key;
      for (const r of root.querySelectorAll(".sc-row[aria-expanded=true]")) r.setAttribute("aria-expanded", "false");
      if (state.open === key) { state.open = null; state.detail?.remove(); state.detail = null; return; }
      state.open = key; t.setAttribute("aria-expanded", "true"); state.detail?.remove(); state.detail = null;
      return loadGame(key);
    }
    if (t.dataset.tab && t.closest(".sc-detail")) {
      const box = t.closest(".sc-detail");
      box.dataset.tab = t.dataset.tab;
      for (const b of box.querySelectorAll("[data-tab]")) b.setAttribute("aria-selected", b === t);
      for (const b of box.querySelectorAll("[data-body]")) b.hidden = b.dataset.body !== t.dataset.tab;
    }
  });
  $("#sc-date").addEventListener("change", (event) => { const day = L.fromInput(event.target.value); if (day) setDay(day); });

  $("#sc-sports").innerHTML = SPORTS.filter(([s]) => s === "all" || LEAGUES.some((l) => l.s === s)).map(([s, label]) => `<button type="button" data-sport="${s}" aria-pressed="${s === state.sport}">${label}</button>`).join("") + `<button type="button" id="sc-liveonly" aria-pressed="false">In play only</button>`;

  // Read the day the first time the tab is shown, and again on coming back to it once a read is due.
  let started = false;
  const panel = root.closest("[role=tabpanel]") || root;
  const shown = () => !panel.hidden && !document.hidden;
  const wake = () => {
    if (!shown()) return;
    if (!started) { started = true; setDay(state.day); return; }
    if (state.data && L.every(state.day, state.data.leagues, Date.now()) && Date.now() - Date.parse(state.data.checkedAt) > 60e3) loadDay(true);
  };
  new MutationObserver(wake).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("visibilitychange", wake);
  wake();
})();
