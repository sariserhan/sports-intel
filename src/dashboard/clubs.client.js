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
  /** A club's name as words to compare: no accents, case or club-type words ("FC", "Club"). */
  const STOP = new Set(["fc", "cf", "afc", "sc", "ac", "club", "de", "the", "cd", "sd", "ud", "fk", "sk", "if", "bk"]);
  const words = (name) => String(name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w));
  /** How alike two names are: the words they share over the shorter name's words ("Brighton" and "Brighton & Hove Albion" are 1). */
  const alike = (a, b) => { const x = new Set(words(a)), y = words(b); return x.size && y.length ? y.filter((w) => x.has(w)).length / Math.min(x.size, y.length) : 0; };
  /**
   * The priced board's game for a Top 3 game, so its legs can go in the slip: the same ESPN event,
   * or else the same competition within 3 hours of kickoff with both teams alike. Null when the
   * board does not price it, or when more than one game could be it.
   */
  const boardGameOf = (f, code, games) => {
    if (!games?.length) return null;
    if (f.espnId) { const g = games.find((x) => x.id === f.espnId); if (g) return g; }
    const kick = Date.parse(f.kickoff);
    // Both teams alike, and more alike this way round than swapped (Manchester City v United).
    const hits = games.filter((g) => g.competition === code && Math.abs(Date.parse(g.kickoff) - kick) <= 3 * 3600e3
      && Math.min(alike(f.home.name, g.home), alike(f.away.name, g.away)) >= 0.5
      && Math.min(alike(f.home.name, g.home), alike(f.away.name, g.away)) > Math.min(alike(f.home.name, g.away), alike(f.away.name, g.home)));
    return hits.length === 1 ? hits[0] : null;
  };
  const MARKETS = [["winner", "Result"], ["double_chance", "Double chance"], ["total", "Total"], ["handicap", "Handicap"], ["btts", "Both teams to score"]];
  /** A board game's legs by market, in that order; a market the list does not name comes last. */
  const legGroups = (g) => {
    const known = MARKETS.map(([m, t]) => ({ m, title: t, legs: g.legs.filter((l) => l.m === m) }));
    const other = g.legs.filter((l) => !MARKETS.some(([m]) => m === l.m));
    return [...known, ...(other.length ? [{ m: "other", title: "Other", legs: other }] : [])].filter((x) => x.legs.length);
  };
  /** ESPN's meetings (home and away by name, hs and as as text) as a tally from one side's view. */
  const tally = (meetings, name) => meetings.reduce((t, m) => { const hs = Number(m.hs), as = Number(m.as); const mine = m.home === name ? hs : as, theirs = m.home === name ? as : hs; t[mine > theirs ? "won" : mine < theirs ? "lost" : "drawn"]++; return t; }, { won: 0, drawn: 0, lost: 0 });
  /** "2024-25 English Premier League" as "English Premier League": the date beside it says the season. */
  const compName = (c) => String(c ?? "").replace(/^\d{4}(-\d{2,4})?\s+/, "");
  return { STAR_LEAGUES, STAR_TEAMS, readTeams, orderLeagues, ordinal, resultOf, etDay, byDay, sides, mineOf, ranksOf, weekGames, clash, words, boardGameOf, legGroups, tally, compName };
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
  /** ESPN stories: picture, headline linking to ESPN, byline and time, short summary. */
  const newsHtml = (list) => list.map((a) => `<div class="lg-news">${a.image ? `<img src="${esc(a.image)}" alt="" loading="lazy">` : "<span></span>"}<div>${a.link ? `<a href="${esc(a.link)}" target="_blank" rel="noopener noreferrer">${esc(a.headline)}</a>` : `<b>${esc(a.headline)}</b>`}<div class="muted small">${esc([a.byline, a.published ? when(a.published) : null].filter(Boolean).join(" · "))}</div>${a.summary ? `<div class="small">${esc(a.summary)}</div>` : ""}</div></div>`).join("");
  function drawLeague() {
    const v = state.view, L = v.league, body = lg.querySelector("#lg-body");
    const SECTIONS = [["table", "Table"], ["fixtures", "Fixtures & results"], ["leaders", "Leaders"], ["news", "News"]];
    let html = "";
    if (state.section === "table") html = v.tables?.length ? v.tables.map(tableHtml).join("") : `<p class="empty">ESPN has no table for this competition right now.</p>`;
    else if (state.section === "fixtures") html = `<div class="lg-two">${fixturesHtml(v.fixtures.upcoming, L.sport, "Next games", "No game scheduled.")}${fixturesHtml(v.fixtures.recent, L.sport, "Results", "No result yet this season.")}</div><p class="muted small">Times are US Eastern (ET). From LeagueCred's fixtures.</p>`;
    else if (state.section === "leaders") html = v.leaders?.length ? `<div class="lg-two">${v.leaders.map((b) => `<div class="lg-card"><h3>${esc(b.title)}</h3>${b.leaders.map((x, i) => `<div class="lg-leader"><span class="muted">${i + 1}</span><span>${esc(x.name)} <span class="muted small">${esc([x.team, x.detail].filter(Boolean).join(" · "))}</span></span><span class="v">${esc(x.value)}</span></div>`).join("")}</div>`).join("")}</div><p class="muted small">From ESPN.</p>` : `<p class="empty">ESPN lists no leaders for this competition.</p>`;
    else html = v.news?.length ? `<div class="lg-card">${newsHtml(v.news)}</div>` : `<p class="empty">No news for this league right now.</p>`;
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
      <div class="lg-card"><h3>News</h3>${v.news?.length ? `${newsHtml(v.news)}<p class="muted small">Stories ESPN tags with ${esc(T.name)}.</p>` : `<p class="muted small">${T.espnId ? "ESPN has no recent stories about this club." : "No ESPN id is stored for this club, so its news cannot be read."}</p>`}</div>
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
  const top = { view: null, mode: storage.get("sports-intel:top:mode") === "day" ? "day" : "league", asked: null, open: new Set(), espn: new Map() };
  const MATCH_ACTION = document.querySelector("main")?.dataset.match || null;
  const SL = () => (typeof window.SI_SLIP === "object" ? window.SI_SLIP : null);
  const short = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
  const shortYear = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  const placeText = (r) => (r ? `${C.ordinal(r.rank)} of ${r.of}${r.table ? ` in the ${r.table}` : ""}` : "Not in the table");
  /** A side's place: blue for the league's top three, grey for anyone else. */
  const rankTag = (side, d, ranks) => (d?.rank ? `<span class="tp-rank${ranks.has(side.slug) ? "" : " opp"}" title="${esc(placeText(d.rank))}">${esc(d.rank.rank)}</span>` : "");
  const TEMP = { hot: ["🔥", "Hot"], cold: ["🧊", "Cold"] };
  const boardOf = (f, league) => C.boardGameOf(f, league.code, SL()?.games());
  const inSlip = (g) => !!g && g.legs.some((l) => SL().has(SL().key(g, l)));
  /** The game's ESPN event: LeagueCred's, else the priced board's, which is ESPN's too. */
  const eventOf = (f, g) => f.espnId || g?.id || null;
  /** ESPN's summary once read, else what LeagueCred said (the list reads no ESPN game until one is opened). */
  const espnOf = (f) => { const x = top.espn.get(f.id); return x?.state === "ok" ? x.data : null; };
  const moodOf = (f, s) => espnOf(f)?.momentum?.[s] || f.detail?.[s] || null;
  /**
   * A side's last five as on every other tab: the left side oldest first, the right newest first,
   * so both latest results sit by the "v", underlined. `form` comes newest first.
   */
  const fiveOf = (form, right) => {
    if (!form?.length) return "";
    const shown = right ? [...form] : [...form].reverse();
    const now = right ? 0 : shown.length - 1;
    return `<span class="wl f5" title="Last ${shown.length} games in any competition, ${right ? "newest first: the underlined letter on the left" : "oldest first: the underlined letter on the right"} is the latest.">${shown.map((x, i) => `<i class="r${esc(x)}${i === now ? " now" : ""}">${esc(x)}</i>`).join("")}</span>`;
  };
  const tempIcon = (m) => (m?.temp ? `<span class="tp-temp" title="${esc(`${TEMP[m.temp][1]}: ${m.label}`)}">${TEMP[m.temp][0]}</span>` : "");
  async function readEspn(f, league, g) {
    const id = eventOf(f, g);
    if (!MATCH_ACTION || !id || top.espn.get(f.id)?.state === "ok" || top.espn.get(f.id)?.state === "loading") return;
    top.espn.set(f.id, { state: "loading" });
    try { top.espn.set(f.id, { state: "ok", data: await post(MATCH_ACTION, { sport: league.sport, league: league.code, id }) }); }
    catch { top.espn.set(f.id, { state: "err" }); }
    if (top.open.has(f.id)) drawTop();
  }
  function topRow(f, sport, ranks, league, showLeague) {
    const [l, r] = C.sides(sport);
    const live = f.status === "live";
    const d = f.detail || {};
    const g = boardOf(f, league);
    const name = (s) => `<span class="${ranks.has(f[s].slug) ? "tp-top" : ""}">${clubLink(f[s].slug, f[s].name)}</span>`;
    const open = top.open.has(f.id);
    const quick = quickLeg(f, g, ranks);
    // g is null for a game not on the priced board: nothing below may read it then.
    const gone = !!g && !!SL()?.started(g);
    const slipTip = gone ? "This game has started, so the slip cannot change it here" : inSlip(g) ? "In your slip: click to take it out" : quick ? `Adds ${quick.t} to your slip to track it. It places no bet. Other bets are under Add to slip in the details.` : "Open the details to pick a leg";
    const slipBtn = g ? `<button type="button" class="tp-btn tp-slip" data-slip="${esc(f.id)}" aria-pressed="${inSlip(g)}" title="${esc(slipTip)}"${gone ? " disabled" : ""}>${inSlip(g) ? "✓ In slip" : "+ Slip"}</button>`
      : `<button type="button" class="tp-btn tp-slip" disabled title="Not on this week's priced board, so it cannot go in the slip">+ Slip</button>`;
    const fl = fiveOf(moodOf(f, l)?.form, false), fr = fiveOf(moodOf(f, r)?.form, true);
    const five = fl || fr ? `<span class="tp-f l">${fl}</span><span class="tp-f r">${fr}</span>` : "";
    return `<div class="tp-game${C.clash(f, ranks) ? " tp-clash" : ""}${open ? " open" : ""}"><div class="lg-fx tp-fx" data-row="${esc(f.id)}" title="${open ? "Close" : "Open"} the details"><span class="lg-when">${live ? '<b class="tp-live">LIVE</b>' : esc(when(f.kickoff, false))}${showLeague ? `<span class="tp-lg">${esc(league.short || league.name)}</span>` : ""}</span><span class="l lg-team">${rankTag(f[l], d[l], ranks)}${name(l)}${tempIcon(moodOf(f, l))}${img(f[l].logo)}</span><span class="s">${live && f.home.score !== null ? `${esc(f[l].score)} - ${esc(f[r].score)}` : l === "away" ? "@" : "v"}</span><span class="lg-team">${img(f[r].logo)}${tempIcon(moodOf(f, r))}${name(r)}${rankTag(f[r], d[r], ranks)}</span>${five}
      <span class="tp-acts"><button type="button" class="tp-btn" data-open="${esc(f.id)}" aria-expanded="${open}">Details ${open ? "▴" : "▾"}</button>${slipBtn}</span></div>${open ? detailHtml(f, sport, league, g) : ""}</div>`;
  }
  /**
   * The leg + Slip adds in one click: the top-three side to win (both in the top three: the one the
   * engine rates likelier). Null where the board has no winner leg for them.
   */
  function quickLeg(f, g, ranks) {
    if (!g) return null;
    const mine = ["home", "away"].filter((s) => ranks.has(f[s].slug));
    const legs = g.legs.filter((l) => l.m === "winner" && (mine.length ? mine : ["home", "away"]).includes(l.s));
    return legs.sort((a, b) => b.c - a.c)[0] || null;
  }
  /** One side's card: place and venue record from LeagueCred; last five, hot or cold and injuries from ESPN; rest, players out and hold-backs from the board. */
  function sideCard(f, s, g, E, sportKey) {
    const t = f[s], d = f.detail?.[s] || {};
    const m = moodOf(f, s);
    const temp = m?.temp ? `<span class="tp-chip ${m.temp}">${TEMP[m.temp][0]} ${TEMP[m.temp][1]} · ${esc(m.label)}</span>` : m?.label ? `<span class="tp-chip">${esc(m.label)}</span>` : m?.form?.length ? `<span class="tp-chip">No run to speak of</span>` : "";
    const form = m?.form?.length ? `<span class="tm-form" title="Newest first">${m.form.map((x) => `<i class="${x}">${x}</i>`).join("")}</span>` : "";
    const recent = E?.recent?.[s] || [];
    const last = E ? (recent.length ? `<div class="tp-last">${recent.map((x) => `<div><span class="muted">${esc(short(x.date))}</span><span class="muted">${x.home ? "H" : "A"}</span><span class="tp-opp">${img(x.opponentLogo)}<span>${esc(x.opponent)}</span> <span class="muted small">${esc(C.compName(x.comp))}</span></span><b>${esc(x.scored)}-${esc(x.conceded)}</b><span class="tm-form"><i class="${x.result}">${x.result}</i></span></div>`).join("")}</div>` : `<p class="muted small">ESPN lists no recent game.</p>`) : "";
    const avg = recent.length ? `<div class="small">Last ${recent.length}: scores <b>${(recent.reduce((n, x) => n + x.scored, 0) / recent.length).toFixed(1)}</b>, concedes <b>${(recent.reduce((n, x) => n + x.conceded, 0) / recent.length).toFixed(1)}</b> a game</div>` : "";
    const v = d.venue;
    const venue = v ? `<div class="small">${s === "home" ? "At home" : "Away"} in this league this season: <b>${v.won}-${v.drawn}-${v.lost}</b> (won-drawn-lost), ${sportKey === "soccer" ? "goals" : "points"} ${v.scored}:${v.conceded}</div>` : "";
    const inj = E?.injuries?.[s]?.length ? `<div class="small">Injuries: ${E.injuries[s].map(([n, st]) => `<b>${esc(n)}</b> <span class="muted">${esc(st)}</span>`).join(", ")}</div>` : "";
    const rest = g?.rest_days?.[s] != null ? `<div class="small">${esc(Math.round(g.rest_days[s]))} days' rest before this game</div>` : "";
    const out = g?.key_out?.[s]?.length ? `<div class="small">Key players out: <b>${esc(g.key_out[s].join(", "))}</b></div>` : "";
    const hold = g?.hold?.[s]?.length ? `<div class="small tp-hold">Left off slips: ${esc(g.hold[s].join("; "))}</div>` : "";
    return `<div class="tp-side"><div class="tp-sidehead">${img(t.logo)}<div><b>${clubLink(t.slug, t.name)}</b><div class="muted small">${esc(placeText(d.rank))}</div></div></div>
      <div class="tp-temprow">${temp}${form}</div>${last}${avg}${venue}${inj}${rest}${out}${hold}</div>`;
  }
  function betHtml(g) {
    const S = SL();
    if (!g) return `<p class="muted small">Not on this week's priced board, so it cannot go in the slip. The board prices the games the morning run found bookmaker prices for.</p>`;
    const gone = S.started(g);
    return `${C.legGroups(g).map((x) => `<div class="tp-market"><span class="muted small">${esc(x.title)}</span>${x.legs.map((leg) => { const k = S.key(g, leg), on = S.has(k), price = S.price(leg); return `<button type="button" class="tp-leg" data-key="${esc(k)}" aria-pressed="${on}"${gone ? " disabled" : ""}><span>${on ? "✓ " : ""}${esc(leg.t)}</span><span class="muted small">${esc(Math.round(leg.c * 100))}% chance${price ? ` · ${esc(price)}` : ""}</span></button>`; }).join("")}</div>`).join("")}
      <p class="muted small">${gone ? "This game has started, so its legs cannot be added." : "Adding a leg places no bet: the slip is only for building and tracking your picks; place a bet yourself at your bookmaker. One leg a game: picking another swaps it. The chance is ScoreVane's; the price is the best of your books on Build a slip. Check the slip there."}</p>${g.hold?.total?.length ? `<p class="small tp-hold">Totals held back: ${esc(g.hold.total.join("; "))}</p>` : ""}`;
  }
  function meetingsHtml(E, us) {
    const met = E.meetings || [];
    if (!met.length) return `<p class="muted small">${esc(E.h2h || "ESPN lists no meeting between them.")}</p>`;
    const home = E.match?.[us]?.name, other = E.match?.[us === "home" ? "away" : "home"]?.name;
    const t = C.tally(met, home);
    return `<div class="tp-tally"><b>${esc(home)}</b> ${t.won} win${t.won === 1 ? "" : "s"} · ${t.drawn} draw${t.drawn === 1 ? "" : "s"} · <b>${esc(other)}</b> ${t.lost} win${t.lost === 1 ? "" : "s"} <span class="muted small">in the last ${met.length}</span></div>
      <div class="mt tp-mt"><ul>${met.map((m) => {
        // As on Picks and Build a slip: the host on the left, the winner's score green and the loser's red.
        const hs = Number(m.hs), as = Number(m.as);
        const mark = (x, y) => (x > y ? "won" : x < y ? "lost" : ""), box = (x, y) => (x > y ? "win" : x < y ? "lose" : "");
        return `<li><span class="h ${mark(hs, as)}">${esc(m.home)}</span><span class="board"><span class="${box(hs, as)}">${esc(m.hs)}</span><span class="${box(as, hs)}">${esc(m.as)}</span></span><span class="w ${mark(as, hs)}">${esc(m.away)}</span><span class="when">${esc(shortYear(m.date))}${m.comp ? ` · ${esc(C.compName(m.comp))}` : ""}</span></li>`;
      }).join("")}</ul></div>`;
  }
  /** The Analyst tab's own card for a board game (football), or null: its badges and its body, without its meetings (Head to head has them). */
  function analystOf(g) {
    if (!g) return null;
    const card = [...document.querySelectorAll("#analyst .an-game[data-id]")].find((x) => x.dataset.id === String(g.id));
    if (!card) return null;
    const body = card.querySelector(".an-body")?.cloneNode(true);
    // Top 3 shows its own meetings and every source's chances, so the card's copies go.
    for (const x of body ? body.querySelectorAll(".an-hist, .an-probs") : []) x.remove();
    // The numbers line becomes tiles, as on the Teams tab.
    const st = body?.querySelector(".an-stats");
    if (st?.dataset.xg) {
      const tiles = [[st.dataset.xg, "expected goals"], [st.dataset.o25, "over 2.5 goals"], [st.dataset.btts, "both teams score"], [`${st.dataset.score} (${st.dataset.scorep})`, "likeliest score"]];
      st.outerHTML = `<div class="tm-nums tp-an-nums">${tiles.map(([b, t]) => `<div class="tm-num"><b>${esc(b)}</b><span>${esc(t)}</span></div>`).join("")}</div>`;
    }
    // How they play becomes Top 3's own section, after the Analyst's.
    const play = body?.querySelector(".an-play");
    const playHtml = play?.querySelector("table") ? play.querySelector(".scroll")?.outerHTML || "" : "";
    play?.remove();
    return { badges: [...card.querySelectorAll(".an-teams .badge")].map((b) => b.outerHTML).join(""), body: body ? body.innerHTML : "", play: playHtml };
  }
  /** One source's chances in the row's order (left side, draw where there is one, right side). */
  /** One source's chances as a bar in the page's home, draw and away colours, each share sized to its chance; the likeliest in bold. */
  const threeWay = (label, parts, note) => {
    const shown = parts.filter(([, , x]) => x != null && x > 0);
    const top = Math.max(...shown.map(([, , x]) => x));
    return `<div class="tp-prob"><span class="tp-src">${esc(label)}${note ? `<span class="muted small">${esc(note)}</span>` : ""}</span><div class="tp-pbar">${shown.map(([side, t, x]) => `<i class="${side}${x === top ? " top" : ""}" style="flex:${x.toFixed(4)}" title="${esc(`${t} ${Math.round(x * 100)}%`)}">${x >= 0.09 ? `${esc(Math.round(x * 100))}%` : ""}</i>`).join("")}</div></div>`;
  };
  /** Every chance the page has for the result: the Analyst, the bookmakers without their margin, the engine and ESPN. */
  function probHtml(f, g, E, l, r, soccer) {
    const rows = [];
    const order = (h, d, a) => { const by = { home: h, away: a }; return [[l, f[l].name, by[l]], ["draw", "Draw", d], [r, f[r].name, by[r]]]; };
    if (g?.an) rows.push(threeWay("Analyst", order(g.an.p[0], g.an.p[1], g.an.p[2]), g.an.c ? "line-ups confirmed" : "without the odds"));
    if (g?.ua) rows.push(threeWay("Analyst", order(g.ua.p, null, 1 - g.ua.p), "without the odds, from winning margins"));
    const win = (k, side) => g?.legs.find((x) => x.m === "winner" && x.s === side)?.[k] ?? null;
    // Football's board often has no draw leg: the draw is then what the two wins leave.
    const three = (k) => { const h = win(k, "home"), a = win(k, "away"); const d = win(k, "draw") ?? (soccer && h != null && a != null ? Math.max(0, 1 - h - a) : null); return order(h, d, a); };
    if (g && win("pf", "home") != null) rows.push(threeWay("Bookmakers", three("pf"), "Pinnacle, margin removed"));
    else if (!soccer && marketHome(g) != null) rows.push(threeWay("Bookmakers", order(marketHome(g), null, 1 - marketHome(g)), "DraftKings, margin removed"));
    if (g && win("c", "home") != null) rows.push(threeWay("Calibrated odds", three("c"), "bookmakers' price, adjusted by past results"));
    if (E?.winChance != null) rows.push(threeWay("ESPN", order(E.winChance / 100, null, 1 - E.winChance / 100), "win chance"));
    // The key once, above the bars: which colour is which side.
    const draws = soccer;
    const key = `<div class="tp-pkey"><span><i class="${l}"></i>${esc(f[l].name)}</span>${draws ? `<span><i class="draw"></i>Draw</span>` : ""}<span><i class="${r}"></i>${esc(f[r].name)}</span></div>`;
    return rows.length ? key + rows.join("") : `<p class="muted small">No chance to show: the game is not on this week's priced board${MATCH_ACTION ? " and ESPN gives none" : ""}.</p>`;
  }
  /** Hot or cold for each side, then the Analyst's badges (key players out, line-ups, where it parts from the bookmakers). */
  /** The bookmakers' home-win chance without margin (two-way games): Pinnacle's, else the board's price. */
  function marketHome(g) {
    const leg = (side) => g?.legs.find((x) => x.m === "winner" && x.s === side);
    const h = leg("home"), w = leg("away");
    if (!h || !w) return null;
    if (h.pf > 0 && w.pf > 0) return h.pf / (h.pf + w.pf);
    return h.p > 1 && w.p > 1 ? (1 / h.p) / (1 / h.p + 1 / w.p) : null;
  }
  function badgesHtml(f, g, A, l, r) {
    const out = [l, r].map((s) => { const m = moodOf(f, s); return m?.temp ? `<span class="tp-chip ${m.temp}">${TEMP[m.temp][0]} ${esc(f[s].name)} ${TEMP[m.temp][1].toLowerCase()} · ${esc(m.label)}</span>` : ""; });
    const m = g?.ua ? marketHome(g) : null;
    if (m != null) {
      const fav = (p) => (p >= 0.5 ? f.home.name : f.away.name);
      out.push(fav(g.ua.p) === fav(m) ? `<span class="badge good" title="Where the two agree the favourite has won far more often (NBA 71% against 52% where they differ)">Analyst and bookmakers: same favourite</span>`
        : `<span class="badge warning">Analyst picks ${esc(fav(g.ua.p))}, bookmakers ${esc(fav(m))}</span>`);
    }
    let rest = A?.badges || "";
    if (!rest && g?.key_out) rest = [l, r].filter((s) => g.key_out[s]?.length).map((s) => `<span class="badge critical out">Key player out: <span class="who">${esc(f[s].name)}</span> ${esc(g.key_out[s].join(", "))}</span>`).join("");
    const all = out.join("") + rest;
    return all ? `<div class="tp-badges">${all}</div>` : "";
  }
  function detailHtml(f, sportKey, league, g) {
    const [l, r] = C.sides(sportKey);
    const x = top.espn.get(f.id), E = espnOf(f);
    const espnNote = !MATCH_ACTION ? "ESPN's details are read through the admin page only."
      : !eventOf(f, g) ? "ESPN has no event for this game, so its last results and meetings cannot be read."
      : x?.state === "err" ? `Could not read ESPN's summary. <button type="button" class="lg-link" data-retry="${esc(f.id)}">Try again</button>`
      : !E ? "Reading ESPN's summary…" : "";
    const extra = E?.line ? `<p class="small">ESPN's line: <b>${esc(E.line)}</b></p>` : "";
    const A = analystOf(g);
    // Each part its own section, with a heading and a line above it, so it is clear where one ends.
    const sec = (title, html, cls = "", id = "") => `<section class="tp-sec${cls ? ` ${cls}` : ""}"${id ? ` id="${id}"` : ""}><h4>${title}</h4>${html}</section>`;
    return `<div class="tp-detail">${badgesHtml(f, g, A, l, r)}
      ${sec("How they come in", `<div class="tp-sides">${sideCard(f, l, g, E, sportKey)}${sideCard(f, r, g, E, sportKey)}</div>`)}
      ${sec("Head to head", `${E ? meetingsHtml(E, l) : `<p class="muted small">${espnNote}</p>`}${extra}${E && espnNote ? `<p class="muted small">${espnNote}</p>` : ""}`)}
      ${A?.body ? sec("Analyst", A.body, "tp-an") : ""}
      ${A?.play ? sec("How they play", A.play, "tp-an") : ""}
      ${sec("Probability", probHtml(f, g, E, l, r, sportKey === "soccer"))}
      ${sec("Add to slip", betHtml(g), "tp-bet", `tp-bet-${esc(f.id)}`)}
      <p class="muted small tp-foot">Last five in any competition and past meetings from ESPN${sportKey === "soccer" ? "" : " (in the US sports, this season's series only)"}; place and the venue record from ESPN's table and LeagueCred's results. Hot is four wins in the last five or three in a row; cold is three defeats in the last five, three in a row, or five games without a win.${g ? " Rest, players out and the reasons a side is left off slips are from this morning's list of priced games." : ""}</p></div>`;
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
    else if (top.mode === "day") html = `<div class="lg-card">${days(C.weekGames(playing), (g) => topRow(g, g.league.sport, g.ranks, g.league, true))}</div>`;
    else html = playing.map((w) => {
      const ranks = C.ranksOf(w.top);
      const tables = [...new Set(w.top.map((t) => t.table))];
      const podium = tables.map((name) => `<div class="tp-podium">${name ? `<span class="muted small">${esc(name)}</span>` : ""}${w.top.filter((t) => t.table === name).map((t) => `<span class="tp-club"><span class="tp-rank">${esc(t.rank)}</span>${img(t.logo)}${clubLink(t.slug, t.team)}</span>`).join("")}</div>`).join("");
      return `<div class="lg-card"><div class="tp-head">${img(w.league.logo)}<h3>${esc(w.league.name)}${stars.has(`${w.league.sport}/${w.league.code}`) ? ' <span class="lg-star" title="Starred on Matchday">★</span>' : ""}</h3></div>${podium}${days(w.games, (g) => topRow(g, w.league.sport, ranks, w.league, false))}</div>`;
    }).join("");
    body.innerHTML = `${modes}${html}${idle.length ? `<p class="muted small">No league game this week for the top three of ${esc(idle.map((w) => w.league.name).join(", "))}.</p>` : ""}${v.noTable.length ? `<p class="muted small">No table to rank: ${esc(v.noTable.join(", "))}.</p>` : ""}<p class="muted small">The next ${esc(v.days)} days, times US Eastern (ET). Ranks from ESPN's tables (each conference or group apart), blue for the top three and grey for their opponents; 🔥 hot and 🧊 cold from the last results; games from LeagueCred's fixtures. A game between two of the top three is marked.</p>`;
  }
  async function loadTop() {
    const body = tp.querySelector("#tp-body");
    if (top.asked && Date.now() - top.asked < 5 * 60 * 1000) return;
    top.asked = Date.now();
    if (!top.view) body.innerHTML = `<p class="muted">Reading every league's table…</p>`;
    try { top.view = await post(LG_ACTION, { top: true }); } catch { top.asked = null; if (!top.view) body.innerHTML = `<p class="empty">Could not reach LeagueCred. Try again in a minute.</p>`; return; }
    drawTop();
  }
  const toggle = (id) => { if (top.open.has(id)) top.open.delete(id); else { top.open.add(id); espnFor(id); } drawTop(); };
  tp.addEventListener("click", (event) => {
    // A click anywhere on a game's row opens or closes it, except on its links and buttons.
    const row = event.target.closest(".tp-fx[data-row]");
    if (row && !event.target.closest("a, button") && !getSelection()?.toString()) return toggle(row.dataset.row);
    const t = event.target.closest("button");
    if (!t || !tp.contains(t)) return;
    if (t.dataset.mode) { top.mode = t.dataset.mode; storage.set("sports-intel:top:mode", top.mode); return drawTop(); }
    if (t.dataset.open) return toggle(t.dataset.open);
    if (t.dataset.retry) { top.espn.delete(t.dataset.retry); espnFor(t.dataset.retry); return drawTop(); }
    if (t.dataset.slip) {
      // One click adds the top-three side to win (or takes the game's leg out); the slip is Build a slip's, on every tab.
      const S = SL(), found = gameOf(t.dataset.slip);
      if (S && found) {
        const g = boardOf(found.f, found.w.league);
        const held = g?.legs.find((l) => S.has(S.key(g, l)));
        if (held) return S.toggle(S.key(g, held));
        const leg = quickLeg(found.f, g, C.ranksOf(found.w.top));
        if (leg) return S.toggle(S.key(g, leg));
      }
      // No leg to add in one click: open the game's legs to pick from.
      top.open.add(t.dataset.slip); espnFor(t.dataset.slip); drawTop();
      const bet = document.getElementById(`tp-bet-${t.dataset.slip}`);
      bet?.scrollIntoView({ block: "nearest", behavior: "smooth" }); bet?.querySelector(".tp-leg:not([disabled])")?.focus({ preventScroll: true });
      return;
    }
    if (t.dataset.key && SL()) return SL().toggle(t.dataset.key);
    if (t.dataset.team) { openTab("teams"); return openTeam(t.dataset.team); }
  });
  /** A game of the list and its league, by LeagueCred's fixture id. */
  function gameOf(id) {
    for (const w of top.view?.leagues || []) { const f = w.games.find((x) => x.id === id); if (f) return { f, w }; }
    return null;
  }
  /** Starts reading ESPN's summary for a game of the list, by LeagueCred's fixture id. */
  function espnFor(id) {
    for (const w of top.view?.leagues || []) { const f = w.games.find((x) => x.id === id); if (f) { readEspn(f, w.league, boardOf(f, w.league)); return; } }
  }
  document.addEventListener("si-slip-changed", () => { if (top.view && !panel(tp).hidden) drawTop(); });
  const showTop = () => { if (!panel(tp).hidden) loadTop(); };
  new MutationObserver(showTop).observe(panel(tp), { attributes: true, attributeFilter: ["hidden"] });
  showTop();
})();
