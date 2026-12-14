// The Leagues, Teams and Top 3 tabs, drawn in the browser from LeagueCred's admin routes (clubs.ts).
// CLUBS_LOGIC holds the parts with no page in them, so the unit tests can run them.
const CLUBS_LOGIC = (() => {
  const STAR_LEAGUES = "sports-intel:scores:starred";
  const STAR_TEAMS = "sports-intel:teams:starred";
  /** Starred clubs as saved: a list of { slug, name, logo, sport, espnId }; anything else is dropped. */
  const readTeams = (raw) => {
    try {
      const v = JSON.parse(raw ?? "[]");
      return Array.isArray(v) ? v.filter((t) => t && typeof t.slug === "string" && /^[a-z0-9-]{1,120}$/.test(t.slug) && typeof t.name === "string").slice(0, 60)
        .map((t) => ({ slug: t.slug, name: t.name.slice(0, 80), logo: typeof t.logo === "string" && /^https:\/\//.test(t.logo) ? t.logo : null, sport: typeof t.sport === "string" ? t.sport : null, espnId: typeof t.espnId === "string" && /^\d{1,12}$/.test(t.espnId) ? t.espnId : null })) : [];
    } catch { return []; }
  };
  /** The leagues with Matchday's starred ones first, each group in LeagueCred's order. */
  const orderLeagues = (leagues, starred) => [...leagues.filter((l) => starred.has(`${l.sport}/${l.code}`)), ...leagues.filter((l) => !starred.has(`${l.sport}/${l.code}`))];
  const ordinal = (n) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
  /** "W", "D" or "L" for a finished game, from the club's side; null before it is played. */
  const resultOf = (mine, theirs) => (mine == null || theirs == null ? null : mine > theirs ? "W" : mine < theirs ? "L" : "D");
  /** The US Eastern date of an instant, as YYYY-MM-DD: fixtures are grouped by it. */
  const etDay = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  /** Fixtures grouped by Eastern date, in the order given. */
  const byDay = (list) => { const out = []; for (const f of list) { const d = etDay(f.kickoff); const last = out.at(-1); if (last && last.day === d) last.items.push(f); else out.push({ day: d, items: [f] }); } return out; };
  /** Which side a fixture draws first: home in football, away (X @ Y) in the US sports. */
  const sides = (sport) => (sport === "soccer" ? ["home", "away"] : ["away", "home"]);
  /** Matchday rows to highlight: a starred club is matched on its sport and ESPN id, else on its name. */
  const mineOf = (game, teams) => teams.some((t) => (t.sport === null || t.sport === game.sport) && ["home", "away"].some((s) => (t.espnId && game[s]?.id === t.espnId) || (!t.espnId && game[s]?.name === t.name)));
  /** Top 3: a league's clubs by slug, each with its rank and table (conference or group). */
  const ranksOf = (top) => new Map(top.filter((t) => t.slug).map((t) => [t.slug, t]));
  /** Every league's games for the week in kickoff order, each carrying its league, for the By day view. */
  const weekGames = (leagues) => leagues.flatMap((w) => w.games.map((g) => ({ ...g, league: w.league, ranks: ranksOf(w.top) }))).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  /** True when both sides of a game are among the league's top three. */
  const clash = (game, ranks) => ranks.has(game.home.slug) && ranks.has(game.away.slug);
  return { STAR_LEAGUES, STAR_TEAMS, readTeams, orderLeagues, ordinal, resultOf, etDay, byDay, sides, mineOf, ranksOf, weekGames, clash };
})();

(() => {
  const lg = typeof document === "object" && document.getElementById("lg");
  const tm = typeof document === "object" && document.getElementById("tm");
  if (!lg || !tm) return;
  const C = CLUBS_LOGIC;
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (m) => `&#${m.charCodeAt(0)};`);
  const img = (src, alt = "") => (src && /^https:\/\//.test(src) ? `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy">` : `<span class="lg-noimg"></span>`);
  const sportName = (s, n) => (typeof SI_SPORT === "function" ? SI_SPORT(s, n) : n);
  const SPORT_LABEL = { soccer: "Football", basketball: "Basketball", football: "American football", hockey: "Hockey", baseball: "Baseball" };
  const when = (iso, withDay = true) => new Date(iso).toLocaleString("en-US", { ...(withDay ? { weekday: "short", month: "short", day: "numeric" } : {}), hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const dayHead = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  const post = async (url, body) => { const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) }); if (!r.ok) throw new Error(String(r.status)); return r.json(); };
  const storage = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* blocked: kept until the page closes */ } } };
  const leagueStars = () => { try { const v = JSON.parse(storage.get(C.STAR_LEAGUES) || "[]"); return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); } };
  let teamStars = C.readTeams(storage.get(C.STAR_TEAMS));
  const saveTeamStars = () => { storage.set(C.STAR_TEAMS, JSON.stringify(teamStars)); document.dispatchEvent(new CustomEvent("si-teams-starred")); };
  const LG_ACTION = lg.dataset.action, TM_ACTION = tm.dataset.action;
  const state = { leagues: null, league: null, view: null, section: "table", team: null, clubs: new Map() };
  const openTab = (id) => document.querySelector(`[role=tab][data-panel="${id}"]`)?.click();

  // ---- Leagues ----
  async function loadLeagues() {
    if (state.leagues) return state.leagues;
    try { state.leagues = (await post(LG_ACTION, {})).leagues || []; } catch { state.leagues = null; lg.querySelector("#lg-picker").innerHTML = `<p class="empty">Could not reach LeagueCred. Try again in a minute.</p>`; return null; }
    const sel = tm.querySelector("#tm-league");
    sel.innerHTML = `<option value="">Choose a league</option>` + C.orderLeagues(state.leagues, leagueStars()).map((l) => `<option value="${esc(l.slug)}">${esc(l.name)}</option>`).join("");
    return state.leagues;
  }
  function drawPicker() {
    const stars = leagueStars();
    const groups = new Map();
    for (const l of C.orderLeagues(state.leagues, stars)) { if (!groups.has(l.sport)) groups.set(l.sport, []); groups.get(l.sport).push(l); }
    lg.querySelector("#lg-picker").innerHTML = [...groups].map(([sport, list]) => `<div class="lg-sport"><b>${esc(sportName(sport, SPORT_LABEL[sport] || sport))}</b>${list.map((l) => `<button type="button" class="lg-chip" data-league="${esc(l.slug)}" aria-pressed="${l.slug === state.league}">${img(l.logo)}${esc(l.short || l.name)}${stars.has(`${l.sport}/${l.code}`) ? ' <span class="lg-star" title="Starred on Matchday">★</span>' : ""}</button>`).join("")}</div>`).join("");
  }
  async function openLeague(slug) {
    state.league = slug; state.view = null; storage.set("sports-intel:leagues:last", slug); drawPicker();
    const body = lg.querySelector("#lg-body");
    body.innerHTML = `<p class="muted">Reading the league…</p>`;
    try { state.view = await post(LG_ACTION, { league: slug }); } catch { body.innerHTML = `<p class="empty">Could not read this league. Try again in a minute.</p>`; return; }
    if (state.league !== slug) return;
    for (const c of state.view.clubs || []) state.clubs.set(c.slug, c);
    drawLeague();
  }
  const clubLink = (slug, name, logo) => (slug ? `<button type="button" class="lg-link" data-team="${esc(slug)}">${esc(name)}</button>` : esc(name));
  function tableHtml(t) {
    const keys = new Map();
    const rows = t.rows.map((r) => { if (r.note) keys.set(r.note.text, r.note.color); return `<tr><td class="lg-rank">${r.note ? `<i style="background:${esc(r.note.color)}" title="${esc(r.note.text)}"></i>` : ""}${esc(r.rank)}</td><td><span class="lg-team">${img(r.logo)}${clubLink(r.slug, r.team)}</span></td>${r.cells.map((c, i) => `<td class="n${i === r.cells.length - 1 && t.columns.at(-1) === "Pts" ? " pts" : ""}">${esc(c)}</td>`).join("")}</tr>`; }).join("");
    return `<div class="lg-card">${t.name ? `<h3>${esc(t.name)}</h3>` : ""}<div class="scroll"><table class="lg-table"><thead><tr><th>#</th><th>Team</th>${t.columns.map((c) => `<th class="n">${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>${keys.size ? `<div class="lg-keys">${[...keys].map(([k, c]) => `<span><i style="background:${esc(c)}"></i>${esc(k)}</span>`).join("")}</div>` : ""}</div>`;
  }
  function fixtureRow(f, sport) {
    const [l, r] = C.sides(sport);
    const played = f.home.score !== null && f.away.score !== null;
    const won = (s) => played && f[s].score > f[s === "home" ? "away" : "home"].score;
    return `<div class="lg-fx"><span class="lg-when">${esc(played ? f.status === "finished" ? "FT" : f.status : when(f.kickoff, false))}</span><span class="l lg-team${won(l) ? " w" : ""}">${clubLink(f[l].slug, f[l].name)}${img(f[l].logo)}</span><span class="s">${played ? `${esc(f[l].score)} - ${esc(f[r].score)}` : l === "away" ? "@" : "v"}</span><span class="lg-team${won(r) ? " w" : ""}">${img(f[r].logo)}${clubLink(f[r].slug, f[r].name)}</span></div>`;
  }
  const fixturesHtml = (list, sport, title, empty) => `<div class="lg-card"><h3>${esc(title)}</h3>${list.length ? C.byDay(list).map((g) => `<div class="lg-day">${esc(dayHead(g.day))}</div>${g.items.map((f) => fixtureRow(f, sport)).join("")}`).join("") : `<p class="muted small">${esc(empty)}</p>`}</div>`;
  function drawLeague() {
    const v = state.view, L = v.league, body = lg.querySelector("#lg-body");
    const SECTIONS = [["table", "Table"], ["fixtures", "Fixtures & results"], ["leaders", "Leaders"], ["news", "News"]];
    let html = "";
    if (state.section === "table") html = v.tables?.length ? v.tables.map(tableHtml).join("") : `<p class="empty">ESPN has no table for this competition right now.</p>`;
    else if (state.section === "fixtures") html = `<div class="lg-two">${fixturesHtml(v.fixtures.upcoming, L.sport, "Next games", "No game scheduled.")}${fixturesHtml(v.fixtures.recent, L.sport, "Results", "No result yet this season.")}</div><p class="muted small">Times are US Eastern (ET). From LeagueCred's fixtures.</p>`;
    else if (state.section === "leaders") html = v.leaders?.length ? `<div class="lg-two">${v.leaders.map((b) => `<div class="lg-card"><h3>${esc(b.title)}</h3>${b.leaders.map((x, i) => `<div class="lg-leader"><span class="muted">${i + 1}</span><span>${esc(x.name)} <span class="muted small">${esc([x.team, x.detail].filter(Boolean).join(" · "))}</span></span><span class="v">${esc(x.value)}</span></div>`).join("")}</div>`).join("")}</div><p class="muted small">From ESPN.</p>` : `<p class="empty">ESPN lists no leaders for this competition.</p>`;
    else html = v.news?.length ? `<div class="lg-card">${v.news.map((a) => `<div class="lg-news">${a.image ? `<img src="${esc(a.image)}" alt="" loading="lazy">` : "<span></span>"}<div>${a.link ? `<a href="${esc(a.link)}" target="_blank" rel="noopener noreferrer">${esc(a.headline)}</a>` : `<b>${esc(a.headline)}</b>`}<div class="muted small">${esc([a.byline, a.published ? when(a.published) : null].filter(Boolean).join(" · "))}</div>${a.summary ? `<div class="small">${esc(a.summary)}</div>` : ""}</div></div>`).join("")}</div>` : `<p class="empty">No news for this league right now.</p>`;
    body.innerHTML = `<div class="lg-head">${img(L.logo)}<div><h2>${esc(L.name)}</h2><span class="muted">${esc([L.country, sportName(L.sport, SPORT_LABEL[L.sport] || L.sport)].filter(Boolean).join(" · "))}</span></div></div>
      <div class="lg-tabs" role="tablist">${SECTIONS.map(([k, t]) => `<button type="button" role="tab" data-section="${k}" aria-selected="${k === state.section}">${t}</button>`).join("")}</div>${html}`;
  }
  lg.addEventListener("click", (event) => {
    const t = event.target.closest("button");
    if (!t || !lg.contains(t)) return;
    if (t.dataset.league) return openLeague(t.dataset.league);
    if (t.dataset.section) { state.section = t.dataset.section; return drawLeague(); }
    if (t.dataset.team) { openTab("teams"); return openTeam(t.dataset.team); }
  });

  // ---- Teams ----
  function drawStars() {
    tm.querySelector("#tm-stars").innerHTML = teamStars.map((t) => `<button type="button" class="lg-chip" data-team="${esc(t.slug)}" aria-pressed="${state.team?.team.slug === t.slug}">${img(t.logo)}${esc(t.name)} <span class="lg-star">★</span></button>`).join("");
  }
  async function openTeam(slug) {
    const body = tm.querySelector("#tm-body");
    body.innerHTML = `<p class="muted">Reading the club…</p>`;
    let view;
    try { view = await post(TM_ACTION, { team: slug }); } catch { body.innerHTML = `<p class="empty">Could not read this club. Try again in a minute.</p>`; return; }
    state.team = view; storage.set("sports-intel:teams:last", slug); drawStars(); drawTeam();
  }
  const split = (label, s) => `<tr><th>${esc(label)}</th><td class="n">${s.played}</td><td class="n">${s.won}</td><td class="n">${s.drawn}</td><td class="n">${s.lost}</td><td class="n">${s.scored}</td><td class="n">${s.conceded}</td></tr>`;
  function gameRow(f, sport) {
    const res = C.resultOf(f.teamScore, f.opponentScore);
    const us = sport && sport !== "soccer";
    const at = f.home ? (us ? "vs" : "H") : (us ? "@" : "A");
    return `<div class="tm-game"><span class="lg-when">${esc(when(f.kickoff))}</span>${img(f.opponentLogoUrl)}<span><span class="muted small">${esc(at)}</span> ${esc(f.opponent)} <span class="muted small">${esc(f.leagueName)}</span></span>${res ? `<span class="tm-res ${res}">${res} ${esc(f.teamScore)}-${esc(f.opponentScore)}</span>` : f.status !== "scheduled" ? `<span class="muted small">${esc(f.status)}</span>` : "<span></span>"}</div>`;
  }
  function drawTeam() {
    const v = state.team, T = v.team, s = v.stats, sport = v.league?.sport ?? null;
    const starred = teamStars.some((t) => t.slug === T.slug);
    const pos = v.position ? `${C.ordinal(v.position.rank)} of ${v.position.of}${v.position.table ? ` in the ${v.position.table}` : v.league ? ` in ${v.league.name}` : ""}` : null;
    const nums = [[s.all.played ? `${s.all.won}-${s.all.drawn}-${s.all.lost}` : "–", "won-drawn-lost"], [s.all.played ? `${s.all.scored}:${s.all.conceded}` : "–", "scored:conceded"], [String(s.cleanSheets), sport === "soccer" || !sport ? "clean sheets" : "shut-outs"], [String(s.failedToScore), "failed to score"]];
    if (s.biggestWin) nums.push([s.biggestWin, "biggest win"]);
    if (s.heaviestLoss) nums.push([s.heaviestLoss, "heaviest defeat"]);
    const form = s.form.length ? `<span class="tm-form" title="Newest first">${s.form.map((r) => `<i class="${r}">${r}</i>`).join("")}</span>` : "";
    const table = v.position ? `<div class="scroll"><table class="lg-table"><thead><tr>${v.position.columns.map((c) => `<th class="n">${esc(c)}</th>`).join("")}</tr></thead><tbody><tr>${v.position.cells.map((c) => `<td class="n">${esc(c)}</td>`).join("")}</tr></tbody></table></div>` : "";
    const squad = v.squad?.length ? v.squad.map((g) => `<h3>${esc(g.title)}</h3><div class="scroll"><table class="tm-squad"><thead><tr><th>#</th><th>Player</th><th>Pos</th><th class="n">Age</th><th>Nation</th>${sport === "soccer" ? "<th>Season</th>" : ""}</tr></thead><tbody>${g.players.map((p) => `<tr><td class="muted">${esc(p.jersey ?? "")}</td><td>${esc(p.name)}${p.injury ? `<span class="tm-inj">${esc(p.injury)}</span>` : ""}</td><td>${esc(p.pos ?? "")}</td><td class="n">${esc(p.age ?? "")}</td><td>${esc(p.nation ?? "")}</td>${sport === "soccer" ? `<td class="muted small">${esc(p.stats ?? "")}</td>` : ""}</tr>`).join("")}</tbody></table></div>`).join("") : `<p class="muted small">${T.espnId ? "ESPN lists no squad for this club." : "No ESPN id is stored for this club, so its squad cannot be read."}</p>`;
    tm.querySelector("#tm-body").innerHTML = `<div class="tm-head">${img(T.logo)}<div><h2>${esc(T.name)}</h2><div class="muted">${esc([pos, T.country].filter(Boolean).join(" · "))}</div>${s.streak ? `<div class="small">${esc(s.streak)}</div>` : ""}</div>
        <button type="button" class="tm-star" data-star-team aria-pressed="${starred}">${starred ? "★ Starred" : "☆ Star this club"}</button></div>
      <div class="lg-card"><h3>Season ${form}</h3><div class="tm-nums">${nums.map(([b, l]) => `<div class="tm-num"><b>${esc(b)}</b><span>${esc(l)}</span></div>`).join("")}</div>
        <div class="scroll"><table class="lg-table" style="margin-top:10px"><thead><tr><th></th><th class="n">P</th><th class="n">W</th><th class="n">D</th><th class="n">L</th><th class="n">For</th><th class="n">Against</th></tr></thead><tbody>${split("Home", s.home)}${split("Away", s.away)}${split("All", s.all)}</tbody></table></div>
        ${table ? `<h3 style="margin-top:12px">In the table</h3>${table}` : ""}<p class="muted small">${v.league ? `${esc(v.league.name)} games this season, from LeagueCred's fixtures.` : "From LeagueCred's fixtures."}</p></div>
      <div class="lg-two"><div class="lg-card"><h3>Next games</h3>${v.upcoming.length ? v.upcoming.map((f) => gameRow(f, sport)).join("") : `<p class="muted small">None scheduled.</p>`}</div>
        <div class="lg-card"><h3>Results</h3>${v.recent.length ? v.recent.map((f) => gameRow(f, sport)).join("") : `<p class="muted small">None yet.</p>`}</div></div>
      <div class="lg-card"><h3>Squad</h3>${squad}${v.squad?.length ? `<p class="muted small">From ESPN.</p>` : ""}</div>
      <p class="muted small">Times are US Eastern (ET).</p>`;
  }
  tm.addEventListener("click", (event) => {
    const t = event.target.closest("button");
    if (!t || !tm.contains(t)) return;
    if (t.dataset.team) return openTeam(t.dataset.team);
    if (t.hasAttribute("data-star-team") && state.team) {
      const T = state.team.team;
      if (teamStars.some((x) => x.slug === T.slug)) teamStars = teamStars.filter((x) => x.slug !== T.slug);
      else teamStars = [...teamStars, { slug: T.slug, name: T.name, logo: T.logo, sport: state.team.league?.sport ?? null, espnId: T.espnId }];
      saveTeamStars(); drawStars(); drawTeam();
    }
  });
  tm.querySelector("#tm-league").addEventListener("change", async (event) => {
    const slug = event.target.value, club = tm.querySelector("#tm-club");
    club.disabled = true; club.innerHTML = `<option value="">Choose a club</option>`;
    if (!slug) return;
    let view;
    try { view = await post(LG_ACTION, { league: slug }); } catch { return; }
    if (tm.querySelector("#tm-league").value !== slug) return;
    club.innerHTML = `<option value="">Choose a club</option>` + (view.clubs || []).map((c) => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join("");
    club.disabled = !(view.clubs || []).length;
  });
  tm.querySelector("#tm-club").addEventListener("change", (event) => { if (event.target.value) openTeam(event.target.value); });

  // Read the lists the first time either tab is shown, then open the last league or club seen.
  const panel = (el) => el.closest("[role=tabpanel]") || el;
  let listing = null, teamAsked = false;
  const show = async () => {
    if (panel(lg).hidden && panel(tm).hidden) return;
    drawStars();
    listing = listing || loadLeagues().then((l) => { if (!l) listing = null; return l; });
    if (!(await listing)) return;
    drawPicker();
    if (!panel(lg).hidden && !state.league) {
      const last = storage.get("sports-intel:leagues:last");
      const slug = state.leagues.some((l) => l.slug === last) ? last : C.orderLeagues(state.leagues, leagueStars())[0]?.slug;
      if (slug) openLeague(slug);
    }
    if (!panel(tm).hidden && !state.team && !teamAsked) {
      const last = storage.get("sports-intel:teams:last") || teamStars[0]?.slug;
      if (last) { teamAsked = true; openTeam(last); }
    }
  };
  for (const el of [lg, tm]) new MutationObserver(show).observe(panel(el), { attributes: true, attributeFilter: ["hidden"] });
  show();

  // ---- Top 3 ----
  const tp = document.getElementById("tp");
  if (!tp) return;
  const top = { view: null, mode: storage.get("sports-intel:top:mode") === "day" ? "day" : "league", asked: null };
  const rankTag = (side, ranks) => { const r = ranks.get(side.slug); return r ? `<span class="tp-rank" title="${esc(r.table ? `${C.ordinal(r.rank)} in the ${r.table}` : `${C.ordinal(r.rank)} in the table`)}">${esc(r.rank)}</span>` : ""; };
  function topRow(f, sport, ranks, league) {
    const [l, r] = C.sides(sport);
    const live = f.status === "live";
    const name = (s) => `<span class="${ranks.has(f[s].slug) ? "tp-top" : ""}">${clubLink(f[s].slug, f[s].name)}</span>`;
    return `<div class="lg-fx tp-fx${C.clash(f, ranks) ? " tp-clash" : ""}"><span class="lg-when">${live ? '<b class="tp-live">LIVE</b>' : esc(when(f.kickoff, false))}${league ? `<span class="tp-lg">${esc(league.short || league.name)}</span>` : ""}</span><span class="l lg-team">${rankTag(f[l], ranks)}${name(l)}${img(f[l].logo)}</span><span class="s">${live && f.home.score !== null ? `${esc(f[l].score)} - ${esc(f[r].score)}` : l === "away" ? "@" : "v"}</span><span class="lg-team">${img(f[r].logo)}${name(r)}${rankTag(f[r], ranks)}</span></div>`;
  }
  const days = (list, draw) => C.byDay(list).map((g) => `<div class="lg-day">${esc(dayHead(g.day))}</div>${g.items.map(draw).join("")}`).join("");
  function drawTop() {
    const v = top.view, body = tp.querySelector("#tp-body");
    if (!v) return;
    const stars = leagueStars();
    const leagues = C.orderLeagues(v.leagues.map((w) => ({ ...w, games: [...w.games].sort((a, b) => a.kickoff.localeCompare(b.kickoff)), sport: w.league.sport, code: w.league.code })), stars);
    const playing = leagues.filter((w) => w.games.length), idle = leagues.filter((w) => !w.games.length);
    const modes = `<div class="lg-tabs" role="tablist">${[["league", "By league"], ["day", "By day"]].map(([k, t]) => `<button type="button" role="tab" data-mode="${k}" aria-selected="${k === top.mode}">${t}</button>`).join("")}</div>`;
    let html;
    if (!playing.length) html = `<p class="empty">No top-three club has a league game in the next ${esc(v.days)} days.</p>`;
    else if (top.mode === "day") html = `<div class="lg-card">${days(C.weekGames(playing), (g) => topRow(g, g.league.sport, g.ranks, g.league))}</div>`;
    else html = playing.map((w) => {
      const ranks = C.ranksOf(w.top);
      const tables = [...new Set(w.top.map((t) => t.table))];
      const podium = tables.map((name) => `<div class="tp-podium">${name ? `<span class="muted small">${esc(name)}</span>` : ""}${w.top.filter((t) => t.table === name).map((t) => `<span class="tp-club"><span class="tp-rank">${esc(t.rank)}</span>${img(t.logo)}${clubLink(t.slug, t.team)}</span>`).join("")}</div>`).join("");
      return `<div class="lg-card"><div class="tp-head">${img(w.league.logo)}<h3>${esc(w.league.name)}${stars.has(`${w.league.sport}/${w.league.code}`) ? ' <span class="lg-star" title="Starred on Matchday">★</span>' : ""}</h3></div>${podium}${days(w.games, (g) => topRow(g, w.league.sport, ranks, null))}</div>`;
    }).join("");
    body.innerHTML = `${modes}${html}${idle.length ? `<p class="muted small">No league game this week for the top three of ${esc(idle.map((w) => w.league.name).join(", "))}.</p>` : ""}${v.noTable.length ? `<p class="muted small">No table to rank: ${esc(v.noTable.join(", "))}.</p>` : ""}<p class="muted small">The next ${esc(v.days)} days, times US Eastern (ET). Ranks from ESPN's tables (each conference or group apart); games from LeagueCred's fixtures. A game between two of the top three is marked.</p>`;
  }
  async function loadTop() {
    const body = tp.querySelector("#tp-body");
    if (top.asked && Date.now() - top.asked < 5 * 60 * 1000) return;
    top.asked = Date.now();
    if (!top.view) body.innerHTML = `<p class="muted">Reading every league's table…</p>`;
    try { top.view = await post(LG_ACTION, { top: true }); } catch { top.asked = null; if (!top.view) body.innerHTML = `<p class="empty">Could not reach LeagueCred. Try again in a minute.</p>`; return; }
    drawTop();
  }
  tp.addEventListener("click", (event) => {
    const t = event.target.closest("button");
    if (!t || !tp.contains(t)) return;
    if (t.dataset.mode) { top.mode = t.dataset.mode; storage.set("sports-intel:top:mode", top.mode); return drawTop(); }
    if (t.dataset.team) { openTab("teams"); return openTeam(t.dataset.team); }
  });
  const showTop = () => { if (!panel(tp).hidden) loadTop(); };
  new MutationObserver(showTop).observe(panel(tp), { attributes: true, attributeFilter: ["hidden"] });
  showTop();
})();
