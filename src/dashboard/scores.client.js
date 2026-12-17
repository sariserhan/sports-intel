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
  /** The side whose score went down since the last read (a goal taken back by VAR, offside or a correction), "both" or null. */
  const cancelled = (before, after) => {
    if (!before || before.home.score === null || after.home.score === null) return null;
    const h = after.home.score < before.home.score, a = after.away.score < before.away.score;
    return h && a ? "both" : h ? "home" : a ? "away" : null;
  };
  const WORD = { soccer: "GOAL!", hockey: "GOAL!", football: "SCORE!", baseball: "RUN!" };
  /** The banner for a score that went up (or, with off, was taken back), or null where scores move too often to flag (basketball). */
  const banner = (sport, side, g, off = false) => (!side || !WORD[sport] ? null : (off ? `NO ${WORD[sport].replace("!", "")}` : WORD[sport]) + (side === "both" ? "" : ` ${g[side].short || g[side].name}`));
  /** One league's games to show, all or only those in play: games in play first, then in kickoff order. */
  const visible = (games, liveOnly, now) => (games ?? [])
    .filter((g) => !liveOnly || playing(g, now))
    .sort((x, y) => Number(playing(y, now)) - Number(playing(x, now)) || Date.parse(x.kickoff) - Date.parse(y.kickoff) || x.home.name.localeCompare(y.home.name));
  /** How often to read the day again, in ms, or 0 for not at all: a day with a game in play every minute, today every 15 minutes. */
  const every = (day, leagues, now) => {
    const all = Object.values(leagues ?? {}).flat().filter(Boolean);
    if (all.some((g) => playing(g, now))) return 60e3;
    return day === etDay(now) ? 15 * 60e3 : 0;
  };
  /** A link the page may open: ESPN's own pages only. */
  const safeLink = (href) => (typeof href === "string" && /^https:\/\/([a-z0-9-]+\.)*espn\.com\//.test(href) ? href : null);
  /** "5 min ago", "3 h ago", "2 d ago" for a news story. */
  const ago = (iso, now) => {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return "";
    const m = Math.max(0, Math.round((now - t) / 60e3));
    return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };
  /** The seven days shown around the chosen one: three before, three after. */
  const week = (day) => [-3, -2, -1, 0, 1, 2, 3].map((n) => shiftDay(day, n));
  /** A club name reduced for matching ESPN's names to Wikidata's: no accents, dots or club-type words. */
  const STOP = new Set(["fc", "cf", "afc", "sc", "ssc", "ac", "as", "club", "de", "calcio", "futbol", "football", "cfc", "sk", "fk", "the"]);
  const clubKey = (name) => String(name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\./g, "").replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w && !STOP.has(w)).join(" ");
  const coachIndex = new WeakMap();
  /** The coach of the club ESPN names: an exact match on any of the club's names, else the one club whose name holds every word. */
  const coachFor = (name, clubs) => {
    if (!Array.isArray(clubs) || !clubs.length) return null;
    let idx = coachIndex.get(clubs);
    if (!idx) {
      idx = { exact: new Map(), all: [] };
      for (const [names, coach] of clubs) for (const n of names) { const k = clubKey(n); if (!k) continue; idx.all.push([k.split(" "), coach]); if (!idx.exact.has(k)) idx.exact.set(k, coach); else if (idx.exact.get(k) !== coach) idx.exact.set(k, null); }
      coachIndex.set(clubs, idx);
    }
    const k = clubKey(name);
    if (!k) return null;
    if (idx.exact.has(k)) return idx.exact.get(k);
    const words = k.split(" ");
    const found = new Set(idx.all.filter(([w]) => words.every((x) => w.includes(x))).map(([, c]) => c));
    return found.size === 1 ? [...found][0] : null;
  };
  /** Country names that the browser's region names spell differently. */
  const ALIAS = { "turkey": "TR", "united states": "US", "usa": "US", "south korea": "KR", "north korea": "KP", "ivory coast": "CI", "czech republic": "CZ", "russia": "RU", "republic of ireland": "IE", "palestine": "PS", "dr congo": "CD", "democratic republic of the congo": "CD", "republic of the congo": "CG", "congo": "CG", "cape verde": "CV", "east timor": "TL", "macau": "MO", "hong kong": "HK", "myanmar": "MM", "burma": "MM", "laos": "LA", "vietnam": "VN", "brunei": "BN", "syria": "SY", "iran": "IR", "moldova": "MD", "bolivia": "BO", "venezuela": "VE", "tanzania": "TZ", "eswatini": "SZ", "swaziland": "SZ", "kosovo": "XK", "vatican city": "VA", "micronesia": "FM", "the bahamas": "BS", "the gambia": "GM", "sao tome and principe": "ST", "saint kitts and nevis": "KN", "saint lucia": "LC", "saint vincent and the grenadines": "VC", "curacao": "CW", "north macedonia": "MK", "taiwan": "TW", "falkland islands": "FK" };
  const UK = { england: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}", scotland: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}", wales: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}" };
  const plainName = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, "and").replace(/\s*\((.*?)\)\s*/g, " ").replace(/ sar china$/, "").replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  // Retired codes that browsers still name after today's country ("YU" is "Serbia", "FX" is "France",
  // "UK" is "United Kingdom"): they have no flag, so a name must never resolve to one of them.
  const RETIRED = new Set(["AN", "BU", "CS", "DD", "DY", "FX", "HV", "NH", "RH", "SU", "TP", "UK", "VD", "YD", "YU", "ZR"]);
  let regions = null;
  /** A country's flag from its English name, or "" for a region such as "Sub-Saharan Africa". */
  const flagFor = (country) => {
    const k = plainName(country);
    if (UK[k]) return UK[k];
    if (!regions) {
      regions = new Map();
      try {
        const dn = new Intl.DisplayNames(["en"], { type: "region" });
        for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
          const code = String.fromCharCode(a, b);
          if (RETIRED.has(code)) continue;
          let label = null;
          try { label = dn.of(code); } catch { label = null; }
          if (label && label !== code) regions.set(plainName(label), code);
        }
      } catch { /* no region names in this browser: aliases only */ }
    }
    const code = ALIAS[k] || regions.get(k);
    return code && code !== "EU" && code !== "UN" && code !== "ZZ" ? String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "";
  };
  /**
   * Where a country's channel goes by the home club (Portugal: Benfica's home games on BTV, Moreirense's
   * on TVI, the rest on Sport TV), the channel for a game with this home side.
   */
  const homeChannel = (byHome, home) => {
    // Either name's words all in the other: "SL Benfica" is ESPN's "Benfica".
    const k = clubKey(home), mine = k.split(" ").filter(Boolean);
    const within = (a, b) => a.length > 0 && a.every((w) => b.includes(w));
    const hit = (byHome.clubs || []).find(([club]) => { const c = clubKey(club).split(" ").filter(Boolean); return within(c, mine) || within(mine, c); });
    return hit ? hit[1] : byHome.other;
  };
  /**
   * The US season rights for leagues whose games ESPN often lists with no channel, read from the holder's
   * or a trade outlet's report. Used only when ESPN lists none for the game.
   */
  const US_RIGHTS = {
    "por.1": { names: ["beIN SPORTS", "beIN SPORTS CONNECT"], source: "beIN SPORTS, Jul 2026", url: "https://www.beinsports.com/en-us/soccer/premier-league-portuguese/articles/how-and-where-to-watch-liga-portugal-on-bein-sports-2026-07-13" },
    "fra.1": { names: ["beIN SPORTS", "beIN SPORTS CONNECT"], source: "beIN MEDIA GROUP, Aug 2024", url: "https://www.beinsports.com/en-mena/football/ligue-1/articles/bein-media-group-extends-long-term-deal-for-ligue-1-ligue-2-2024-08-16" },
    "fra.2": { names: ["beIN SPORTS", "beIN SPORTS CONNECT"], source: "beIN MEDIA GROUP, Aug 2024", url: "https://www.beinsports.com/en-mena/football/ligue-1/articles/bein-media-group-extends-long-term-deal-for-ligue-1-ligue-2-2024-08-16" },
    "eng.2": { names: ["Paramount+"], part: true, source: "CBS Sports, EFL deal to 2027-28", url: "https://www.advanced-television.com/2024/07/22/cbs-sports-scores-efl-carabao-cup-rights-in-us/" },
    "eng.3": { names: ["Paramount+"], part: true, source: "CBS Sports, EFL deal to 2027-28", url: "https://www.advanced-television.com/2024/07/22/cbs-sports-scores-efl-carabao-cup-rights-in-us/" },
    "eng.4": { names: ["Paramount+"], part: true, source: "CBS Sports, EFL deal to 2027-28", url: "https://www.advanced-television.com/2024/07/22/cbs-sports-scores-efl-carabao-cup-rights-in-us/" },
    "eng.league_cup": { names: ["Paramount+"], part: true, source: "CBS Sports, EFL deal to 2027-28", url: "https://www.advanced-television.com/2024/07/22/cbs-sports-scores-efl-carabao-cup-rights-in-us/" },
    "tur.1": { names: ["beIN SPORTS", "beIN SPORTS CONNECT"], source: "Inside World Football, Aug 2024", url: "https://www.insideworldfootball.com/2024/08/05/old-fueds-now-history-digiturk-bein-renew-superlig-deal-three-seasons/" },
  };
  const usRights = (league) => US_RIGHTS[league] || null;
  /**
   * Streamers that carry every match of a competition in the US, added to ESPN's channels for each game.
   * Peacock carries the Premier League only in part (USA Network's games are not live there), so it is
   * left to ESPN's per-game listing, as are the NFL, NBA and college games streamed only in part.
   */
  const US_STREAMS = {
    "uefa.champions": { names: ["Paramount+"], source: "CBS Sports, UEFA deal to 2029-30", url: "https://www.cbssports.com/soccer/news/uefa-and-cbs-sportsparamount-reach-six-year-deal-to-air-champions-league-europa-and-conference-league/" },
    "uefa.europa": { names: ["Paramount+"], source: "CBS Sports, UEFA deal to 2029-30", url: "https://www.cbssports.com/soccer/news/uefa-and-cbs-sportsparamount-reach-six-year-deal-to-air-champions-league-europa-and-conference-league/" },
    "uefa.europa.conf": { names: ["Paramount+"], source: "CBS Sports, UEFA deal to 2029-30", url: "https://www.cbssports.com/soccer/news/uefa-and-cbs-sportsparamount-reach-six-year-deal-to-air-champions-league-europa-and-conference-league/" },
    "ita.1": { names: ["Paramount+", "Peacock (Spanish)"], source: "CBS to 2026-27; Telemundo from 2026-27", url: "https://cordcuttersnews.com/paramount-locks-in-italys-top-soccer-league-with-serie-a-rights-extension/" },
    "ger.1": { names: ["Peacock (Spanish)"], source: "Bundesliga, Jul 2026", url: "https://www.bundesliga.com/en/bundesliga/news/bundesliga-broadens-broadcast-accessibility-for-fans-in-us-with-new-deals-with-versants-usa-sports-nbcuniversals-telemundo-38268" },
  };
  /** The every-match streamers for this league that ESPN's listing for the game does not already name. */
  const usStreams = (league, listed) => {
    const r = US_STREAMS[league]; if (!r) return null;
    const have = String(listed || "").toLowerCase();
    const names = r.names.filter((n) => !have.includes(n.replace(/\s*\(.*\)$/, "").toLowerCase()));
    return names.length ? { ...r, names } : null;
  };
  /** A Wikipedia article's address from its title. */
  const wikiLink = (title) => `https://en.wikipedia.org/wiki/${encodeURIComponent(String(title).replace(/ /g, "_"))}`;
  /** The leagues with the starred ones first, each group in the page's own order. */
  const pinFirst = (leagues, starred) => [...leagues.filter((l) => starred.has(`${l.s}/${l.l}`)), ...leagues.filter((l) => !starred.has(`${l.s}/${l.l}`))];
  /** The starred leagues as saved in the browser: unreadable or foreign entries are dropped. */
  const readStars = (raw) => { try { const v = JSON.parse(raw ?? "[]"); return new Set(Array.isArray(v) ? v.filter((k) => typeof k === "string" && k.length < 80) : []); } catch { return new Set(); } };
  /** Which team is drawn on the left, then the right: home first in football, away first ("X @ Y") in the US sports. */
  const sides = (sport) => (sport === "soccer" ? ["home", "away"] : ["away", "home"]);
  return { sides, ago, week, etDay, shiftDay, toInput, fromInput, dayLabel, kickoff, playing, scored, cancelled, banner, visible, every, safeLink, clubKey, coachFor, flagFor, homeChannel, usRights, usStreams, wikiLink, pinFirst, readStars };
})();

(() => {
  const root = typeof document === "object" && document.getElementById("sc");
  const main = root && document.querySelector("main[data-matches]");
  if (!root || !main) return;
  const L = SCORES_LOGIC;
  const DAY_ACTION = main.dataset.matches, GAME_ACTION = main.dataset.match, NEWS_ACTION = main.dataset.news || null;
  const LEAGUES = JSON.parse(root.dataset.leagues || "[]");
  let EXTRAS = { tv: {}, tvAt: null, coaches: [] };
  try { EXTRAS = { ...EXTRAS, ...JSON.parse(document.getElementById("sc-extras")?.textContent || "{}") }; } catch { /* the page still works without them */ }
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (m) => `&#${m.charCodeAt(0)};`);
  const $ = (sel) => root.querySelector(sel);
  const state = { day: L.etDay(Date.now()), sport: "all", liveOnly: false, data: null, scores: new Map(), open: null, detail: null, closed: new Set(), loading: false, timer: 0, wanted: 0 };
  const SPORTS = [["all", "All", "🏟️"], ["soccer", "Football", "⚽"], ["basketball", "Basketball", "🏀"], ["football", "American football", "🏈"], ["hockey", "Hockey", "🏒"], ["baseball", "Baseball", "⚾"]];
  const BIG = 16; // a league with more games than this starts folded (college basketball has 100 on a Saturday)

  const status = (g) => {
    if (g.state === "in") return `<span class="sc-live" title="In play">${esc(g.detail || "Live")}</span>`;
    if (g.state === "post") return `<span class="sc-ft">${esc(g.detail || "FT")}</span>`;
    if (/postponed|canceled|cancelled|suspended|delayed/i.test(g.detail || "")) return `<span class="sc-off">${esc(g.detail)}</span>`;
    return `<span class="sc-ko">${esc(L.kickoff(g.kickoff))}</span>`;
  };
  const crest = (side) => (side.logo && /^https:\/\//.test(side.logo) ? `<img class="sc-logo" src="${esc(side.logo)}" alt="" loading="lazy" width="18" height="18">` : `<span class="sc-logo"></span>`);
  const marks = (g, side) => (g.marks || []).filter((m) => m.side === side)
    .map((m) => `${m.kind === "red" ? "🟥 " : ""}${esc(m.who)} ${esc(m.clock)}${m.kind === "pen" ? " (pen)" : m.kind === "og" ? " (og)" : ""}`).join(", ");
  const won = (g, side) => {
    const s = g[side], o = g[side === "home" ? "away" : "home"];
    return g.state === "post" && (s.winner || (s.score !== null && o.score !== null && s.score > o.score));
  };
  const rowKey = (g) => `${g.sport}|${g.league}|${g.id}`;
  const TV_SHOWN = 2;
  const tvChips = (tv) => (tv.length ? `<span class="sc-flagtv" title="United States" aria-label="United States">🇺🇸</span>${tv.slice(0, TV_SHOWN).map((t) => `<span class="sc-chip">${esc(t)}</span>`).join("")}${tv.length > TV_SHOWN ? `<span class="sc-chip more" title="${esc(tv.slice(TV_SHOWN).join(", "))}">+${tv.length - TV_SHOWN}</span>` : ""}` : `<span class="muted small">—</span>`);
  const row = (g) => {
    const started = g.home.score !== null && g.away.score !== null;
    const [l, r] = L.sides(g.sport);
    const ml = marks(g, l), mr = marks(g, r);
    const cup = g.note && !/league|liga|serie|bundesliga|ligue|premier|eredivisie|primeira|super lig|championship/i.test(g.note) ? `<span class="sc-note">${esc(g.note)}</span>` : "";
    return `<button type="button" class="sc-row${g.state === "in" ? " is-live" : ""}${mine(g) ? " sc-mine" : ""}" data-key="${esc(rowKey(g))}" aria-expanded="${state.open === rowKey(g)}">
      <span class="sc-when">${status(g)}</span>
      <span class="sc-left${won(g, l) ? " won" : ""}" data-team="${l}"><span class="sc-name">${esc(g[l].name)}</span>${crest(g[l])}</span>
      <span class="sc-mid">${started ? `<b class="sc-score" data-side="${l}">${esc(g[l].score)}</b><span class="sc-dash">-</span><b class="sc-score" data-side="${r}">${esc(g[r].score)}</b>` : `<span class="sc-vs">${l === "away" ? "@" : "vs"}</span>`}</span>
      <span class="sc-right${won(g, r) ? " won" : ""}" data-team="${r}">${crest(g[r])}<span class="sc-name">${esc(g[r].name)}</span></span>
      <span class="sc-tv">${tvChips(g.tv || [])}</span>
      ${ml || mr || cup ? `<span class="sc-mk h">${ml}</span><span class="sc-mk a">${mr}</span><span class="sc-mk n">${cup}</span>` : ""}
    </button>`;
  };
  const anchor = (key) => `sc-lg-${key.replace(/[^a-z0-9]+/gi, "-")}`;
  // Starred leagues sit on top; kept in this browser only.
  const STARS_KEY = "sports-intel:scores:starred";
  let stars = new Set();
  try { stars = L.readStars(localStorage.getItem(STARS_KEY)); } catch { /* storage blocked: stars last until the page closes */ }
  const saveStars = () => { try { localStorage.setItem(STARS_KEY, JSON.stringify([...stars])); } catch { /* as above */ } };
  // Clubs starred on the Teams tab (clubs.client.js): their games are highlighted and come first.
  let myTeams = [];
  const readMyTeams = () => { try { myTeams = typeof CLUBS_LOGIC === "object" ? CLUBS_LOGIC.readTeams(localStorage.getItem(CLUBS_LOGIC.STAR_TEAMS)) : []; } catch { myTeams = []; } };
  const mine = (g) => myTeams.length > 0 && typeof CLUBS_LOGIC === "object" && CLUBS_LOGIC.mineOf(g, myTeams);
  document.addEventListener("si-teams-starred", () => { readMyTeams(); if (state.data) drawDay(); });

  function drawDay() {
    const box = $("#sc-list");
    const now = Date.now();
    if (!state.data) { box.innerHTML = `<p class="empty">${state.loading ? "Reading the day's games from ESPN…" : "No games read yet."}</p>`; $("#sc-comps").innerHTML = ""; return; }
    let shown = 0, live = 0, failed = 0;
    const parts = [], comps = [];
    readMyTeams();
    // Starred leagues, then leagues where a starred club plays today, then the rest.
    const pinned = L.pinFirst(LEAGUES, stars);
    const hasMine = (lg) => (state.data.leagues[`${lg.s}/${lg.l}`] || []).some(mine);
    const order = [...pinned.filter((lg) => stars.has(`${lg.s}/${lg.l}`)), ...pinned.filter((lg) => !stars.has(`${lg.s}/${lg.l}`) && hasMine(lg)), ...pinned.filter((lg) => !stars.has(`${lg.s}/${lg.l}`) && !hasMine(lg))];
    for (const lg of order) {
      const key = `${lg.s}/${lg.l}`;
      const starred = stars.has(key);
      const games = state.data.leagues[key];
      if (games === null) failed++;
      if (state.sport !== "all" && lg.s !== state.sport) continue;
      const seen = L.visible(games, state.liveOnly, now);
      const list = [...seen].sort((x, y) => Number(L.playing(y, now)) - Number(L.playing(x, now)) || Number(mine(y)) - Number(mine(x)));
      if (!list.length) continue;
      const inPlay = list.filter((g) => L.playing(g, now)).length;
      live += inPlay; shown += list.length;
      const closed = state.closed.has(key) || (!state.closed.has(`open:${key}`) && list.length > BIG && !inPlay);
      comps.push(`<li${starred ? ` class="sc-pinned"` : ""}><button type="button" data-jump="${esc(key)}"><span aria-hidden="true">${esc(lg.f)}</span> ${esc(lg.n)}${starred ? `<span class="sc-pin" title="Starred">★</span>` : ""}<span class="sc-ccount">${inPlay ? `<b class="sc-livecount">${inPlay} live</b> · ` : ""}${list.length}</span></button></li>`);
      parts.push(`<section class="sc-league${starred ? " sc-pinned" : ""}" id="${anchor(key)}" data-league="${esc(key)}">
        <div class="sc-lbar"><button type="button" class="sc-star" data-star="${esc(key)}" aria-pressed="${starred}" title="${starred ? "Unpin" : "Pin to the top"}" aria-label="${starred ? `Unpin ${esc(lg.n)}` : `Pin ${esc(lg.n)} to the top`}">${starred ? "★" : "☆"}</button><button type="button" class="sc-lhead" aria-expanded="${!closed}"><span class="sc-flag" aria-hidden="true">${esc(lg.f)}</span><span class="sc-lname">${esc(lg.n)}</span><span class="sc-count">${list.length} game${list.length === 1 ? "" : "s"}${inPlay ? ` · <b class="sc-livecount">${inPlay} live</b>` : ""}</span><span class="sc-caret" aria-hidden="true">▾</span></button></div>
        <div class="sc-games"${closed ? " hidden" : ""}>${list.map(row).join("")}</div></section>`);
    }
    $("#sc-comps").innerHTML = comps.length ? `<ul class="sc-comps">${comps.join("")}</ul>` : `<p class="muted small">None on this day.</p>`;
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

  // A score that went up since the last read: the score pops and a GOAL banner covers the scoring side's
  // team for 8 seconds. A score that went down (VAR, offside, a correction) gets a NO GOAL banner instead:
  // GOAL struck through, shaken, in red.
  const SHOW = 8000;
  function flash(changes) {
    for (const [key, side, kind, g] of changes) {
      const r = root.querySelector(`.sc-row[data-key="${CSS.escape(key)}"]`);
      if (!r) continue;
      const off = kind === "off", pop = off ? "lv-drop" : "lv-pop";
      for (const s of side === "both" ? ["home", "away"] : [side]) {
        const b = r.querySelector(`.sc-score[data-side="${s}"]`);
        if (b) { b.classList.add(pop); setTimeout(() => b.classList.remove(pop), SHOW); }
        const word = L.banner(g.sport, s, g, off);
        const cell = r.querySelector(`[data-team="${s}"]`);
        if (!word || !cell) continue;
        const team = g[s].short || g[s].name, head = word.slice(0, word.length - team.length - 1);
        const flag = document.createElement("span");
        flag.className = `sc-gbanner ${cell.classList.contains("sc-left") ? "from-l" : "from-r"}${off ? " off" : ""}`;
        flag.setAttribute("role", "status");
        if (off) flag.title = "Taken back: VAR, offside or a correction";
        flag.innerHTML = off
          ? `<b><span class="no">NO</span> <span class="w">${esc(head.replace(/^NO /, ""))}</span></b><small>${esc(team)}</small>`
          : `<b>${esc(head)}</b><small>${esc(team)}</small>`;
        cell.append(flag);
        setTimeout(() => flag.remove(), SHOW);
      }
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
        const was = quiet ? state.scores.get(key) : null;
        const up = was && L.scored(was, g), down = was && L.cancelled(was, g);
        if (up) changes.push([key, up, "goal", g]);
        if (down) changes.push([key, down, "off", g]);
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
  const DEPTH = (pos) => {
    const p = String(pos || "").toUpperCase();
    if (p === "G" || p === "GK") return 0;
    if (/^AM/.test(p)) return 4;
    if (/^DM/.test(p)) return 2;
    if (/^(F|CF|ST|S|LW|RW|W)\b|^F-/.test(p)) return 5;
    if (/B$|^CD|^D\b|^D-|^SW/.test(p)) return 1;
    return 3;
  };
  const SIDE = (pos) => { const p = String(pos || "").toUpperCase(); return /-L$|^L[A-Z]/.test(p) ? 0 : /-R$|^R[A-Z]/.test(p) ? 2 : 1; };
  /** A team's starters as columns from its goal outwards, each listed left to right as the team attacks. */
  const shape = (starters) => {
    const cols = new Map();
    starters.forEach((p, i) => { const d = DEPTH(p.pos); if (!cols.has(d)) cols.set(d, []); cols.get(d).push([SIDE(p.pos), i, p]); });
    return [...cols.keys()].sort((x, y) => x - y).map((k) => cols.get(k).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map((x) => x[2]));
  };
  const lastName = (n) => { const parts = String(n).split(" "); return parts.length > 1 ? parts.slice(1).join(" ") : n; };
  const dateLine = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { weekday: "long", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET" : "");
  const dual = (label, h, a, subH = "", subA = "") => {
    const n = (v) => { const x = parseFloat(String(v).replace(/[^0-9.\-]/g, "")); return Number.isFinite(x) && x >= 0 ? x : 0; };
    const x = n(h), y = n(a), none = x + y === 0;
    return `<div class="sc-dual"><div class="sc-dnums"><b>${esc(h)}</b><span>${esc(label)}</span><b>${esc(a)}</b></div><div class="sc-dbars${none ? " none" : ""}"><i class="h" style="flex-grow:${none ? 1 : x}"></i><i class="a" style="flex-grow:${none ? 1 : y}"></i></div>${subH || subA ? `<div class="sc-dsubs"><span>${esc(subH)}</span><span>${esc(subA)}</span></div>` : ""}</div>`;
  };
  function drawGame(d) {
    const m = d.match, home = m.home.short || m.home.name, away = m.away.short || m.away.name, soccer = m.sport === "soccer";
    const [l, r] = L.sides(m.sport), flip = l === "away";
    // Stat bars take home then away; in the US sports the away team is drawn on the left.
    const two = (label, h, a, subH = "", subA = "") => (flip ? dual(label, a, h, subA, subH) : dual(label, h, a, subH, subA));
    const started = m.home.score !== null && m.away.score !== null;
    const big = (side) => `<div class="sc-hteam">${side.logo && /^https:\/\//.test(side.logo) ? `<img src="${esc(side.logo)}" alt="" width="64" height="64">` : '<span class="sc-hlogo"></span>'}<b>${esc(side.name)}</b>${side.record ? `<span class="muted small">${esc(side.record)}</span>` : ""}</div>`;
    const goals = (side) => d.moments.filter((x) => x.side === side && ["goal", "pen", "og"].includes(x.kind)).map((x) => `<div>${esc(x.text)} ${esc(x.clock)}${x.kind === "pen" ? " (pen)" : x.kind === "og" ? " (og)" : ""}</div>`).join("");
    const gh = goals("home"), ga = goals("away");
    const hero = `<div class="sc-hero${m.state === "in" ? " is-live" : ""}">${big(m[l])}<div class="sc-hscore"><div class="sc-hbig">${started ? `${esc(m[l].score)} - ${esc(m[r].score)}` : flip ? "@" : "vs"}</div><div class="sc-hclock">${esc(m.state === "pre" ? L.kickoff(m.kickoff) + " ET" : m.detail || "")}</div></div>${big(m[r])}
      ${soccer && (gh || ga) ? `<div class="sc-hgoals"><div class="h">${gh}</div><div class="ico" aria-hidden="true">⚽</div><div class="a">${ga}</div></div>` : ""}
      <div class="sc-hmeta">${esc([dateLine(m.kickoff), m.venue].filter(Boolean).join(" · "))}</div></div>`;
    const tabs = [];

    const usTv = d.tv.length ? d.tv.map((t) => esc(t.kind && !/^tv$/i.test(t.kind) ? `${t.name} (${t.kind.toLowerCase()})` : t.name)).join(", ") : "";
    const rights = EXTRAS.tv[m.league];
    const us = usTv ? null : L.usRights(m.league);
    const streams = L.usStreams(m.league, usTv);
    // The league's home country and a worldwide deal first, then the rest by name.
    const rank = ([c]) => (c === rights?.home ? 0 : c === "Worldwide" ? 1 : 2);
    const byHome = rights?.byHome;
    const abroad = byHome ? [[byHome.country, [L.homeChannel(byHome, m.home.name)].filter(Boolean)]] : rights ? rights.countries.filter(([c]) => !((usTv || us) && /^(united states|usa)$/i.test(c))).sort((a, b) => rank(a) - rank(b) || a[0].localeCompare(b[0])) : [];
    const row = (country, channels) => { const f = L.flagFor(country); return `<tr data-country="${esc(country.toLowerCase())}"><th><span aria-hidden="true">${f || "🌐"}</span> ${esc(country)}</th><td>${channels}</td></tr>`; };
    let watch = `<h4>Live broadcasts</h4><table class="sc-watch"><thead><tr><th>Country</th><th>Channels</th></tr></thead><tbody>${row("United States", [usTv || (us ? `${esc(us.names.join(", "))} <span class="muted small">(${us.part ? "US rights holder, selected matches" : "season rights"})</span>` : ""), streams ? `${esc(streams.names.join(", "))} <span class="muted small">(streams every match)</span>` : ""].filter(Boolean).join(", ") || '<span class="muted">None listed</span>')}</tbody></table><p class="muted small">${usTv || !us ? "The US channels are ESPN's listing for this game." : `ESPN lists no channel for this game; the US row is the league's season rights holder${us.part ? ", which shows only selected matches, so this one may not be on it" : ""} (<a href="${esc(us.url)}" target="_blank" rel="noopener">${esc(us.source)}</a>).`}${streams ? ` ${esc(streams.names.join(" and "))} ${streams.names.length > 1 ? "stream" : "streams"} every match of this competition in the US (<a href="${esc(streams.url)}" target="_blank" rel="noopener">${esc(streams.source)}</a>).` : ""}</p>`;
    if (abroad.length) {
      const read = EXTRAS.tvAt ? `, read ${new Date(EXTRAS.tvAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}` : "";
      const caveat = byHome ? `In ${byHome.country} the channel goes by the home club: ${[...byHome.clubs.map(([club, ch]) => `${club} home games on ${ch}`), byHome.other ? `the rest on ${byHome.other}` : ""].filter(Boolean).join(", ")}. Wikipedia lists no rights abroad for this league.`
        : rights.from ? `These are the rights from the ${rights.from} season; Wikipedia has no list for this season yet.`
        : `Who holds the competition in each country this season. A holder may not show every match${rights.home || m.league.startsWith("uefa.") || m.league === "usa.1" ? "" : "; the article lists rights abroad, not in the league's home country"}.`;
      watch += `<h4>International coverage${rights.from ? ` from ${esc(rights.from)}` : ""}</h4>${abroad.length > 8 ? '<input type="search" class="sc-tvfind" data-tvfind placeholder="Find a country" aria-label="Find a country">' : ""}<table class="sc-watch sc-intl"><thead><tr><th>Country</th><th>Rights holder</th></tr></thead><tbody>${abroad.map(([c, names]) => row(c, names.map(esc).join(", "))).join("")}</tbody></table>
        <p class="muted small">${esc(caveat)} From Wikipedia's <a href="${esc(L.wikiLink(rights.page))}" target="_blank" rel="noopener noreferrer">${esc(rights.page)}</a> (CC BY-SA 4.0)${esc(read)}.</p>`;
    } else if (soccer) watch += `<p class="muted small">Coverage abroad is listed for the Premier League, La Liga, Serie A, MLS and the UEFA club competitions; Portugal's channel for its own league.</p>`;
    tabs.push(["Watch", watch]);

    if (d.moments.length) {
      let sh = 0, sa = 0;
      const line = (x) => {
        let body = esc(x.text);
        if (x.kind === "sub" && / on for /.test(x.text)) { const [on, off] = x.text.split(" on for "); body = `<span class="sc-in">${esc(on)}</span> / <span class="sc-out">${esc(off)}</span>`; }
        if (["goal", "pen", "og"].includes(x.kind)) { if (x.side === "home") sh++; else if (x.side === "away") sa++; body += ` <span class="muted">(${sh} - ${sa})</span>${x.kind === "pen" ? " pen" : x.kind === "og" ? " own goal" : ""}`; }
        if (x.score) body += ` <span class="muted">${esc(x.score)}</span>`;
        const extra = x.assist ? `Assist: ${esc(x.assist)}` : x.reason ? esc(x.reason[0].toUpperCase() + x.reason.slice(1)) : "";
        return body + (extra ? `<div class="sc-esub">${extra}</div>` : "");
      };
      tabs.push(["Events", `<ol class="sc-events">${d.moments.map((x) => {
        const ico = `<span class="sc-eico ${esc(x.kind)}" aria-hidden="true">${MOMENT[x.kind] || "•"}</span>`;
        return x.side === r ? `<li><span></span><span></span><span class="sc-eclock">${esc(x.clock)}</span>${ico}<span class="sc-etext a">${line(x)}</span></li>`
          : `<li><span class="sc-etext h">${line(x)}</span>${ico}<span class="sc-eclock">${esc(x.clock)}</span><span></span><span></span></li>`;
      }).join("")}</ol>`]);
    }

    if (d.stats.length) {
      const by = new Map(d.stats.map((x) => [x.label.toLowerCase(), x]));
      const take = (label) => { const x = by.get(label); if (x) by.delete(label); return x; };
      const pct = (v) => (v ? `${v}% accurate` : "");
      let html = "";
      const poss = take("possession");
      if (poss) html += `<div class="sc-card"><div class="sc-poss"><span><i class="dot h"></i>${esc(home)}</span><span>Possession</span><span>${esc(away)}<i class="dot a"></i></span></div><div class="sc-possbar"><i class="h" style="flex-grow:${parseFloat(poss.home) || 1}">${esc(poss.home)}%</i><i class="a" style="flex-grow:${parseFloat(poss.away) || 1}">${esc(poss.away)}%</i></div></div>`;
      if (soccer) {
        const shots = take("shots"), onGoal = take("on goal"), passes = take("passes"), passPct = take("pass completion %"), crosses = take("crosses"), accCross = take("accurate crosses"), longs = take("long balls"), accLong = take("accurate long balls");
        take("on target %"); take("accurate passes"); take("cross %"); take("long balls %");
        let sp = "";
        if (shots) sp += dual("Shots", shots.home, shots.away, onGoal ? `${onGoal.home} on goal` : "", onGoal ? `${onGoal.away} on goal` : "");
        if (passes) sp += dual("Passes", passes.home, passes.away, pct(passPct?.home), pct(passPct?.away));
        if (crosses) sp += dual("Crosses", crosses.home, crosses.away, accCross ? `${accCross.home} accurate` : "", accCross ? `${accCross.away} accurate` : "");
        if (longs) sp += dual("Long balls", longs.home, longs.away, accLong ? `${accLong.home} accurate` : "", accLong ? `${accLong.away} accurate` : "");
        if (sp) html += `<div class="sc-card"><h4>Shots &amp; passes</h4>${sp}</div>`;
        const general = ["corner kicks", "fouls", "offsides", "saves", "yellow cards", "red cards"].map(take).filter(Boolean);
        if (general.length) html += `<div class="sc-card"><h4>General</h4>${general.map((x) => dual(x.label.replace(/ Kicks$/, "s"), x.home, x.away)).join("")}</div>`;
      }
      const rest = [...by.values()];
      if (rest.length) html += `<div class="sc-card"><h4>${soccer ? "More" : "Team stats"}</h4>${flip ? `<div class="sc-dnums sc-dteams"><b>${esc(away)}</b><span></span><b>${esc(home)}</b></div>` : ""}${rest.map((x) => two(x.label, x.home, x.away)).join("")}</div>`;
      tabs.push(["Stats", html]);
    }

    const coachH = soccer ? L.coachFor(m.home.name, EXTRAS.coaches) : null, coachA = soccer ? L.coachFor(m.away.name, EXTRAS.coaches) : null;
    if (d.lineups) {
      const chip = (p) => `<div class="sc-pl"><span class="sc-shirt">${esc(p.jersey ?? "")}${p.card ? `<i class="sc-card-${p.card}"></i>` : ""}${p.off ? '<i class="sc-subbed" title="Substituted' + (p.at ? " " + esc(p.at) : "") + '">▸</i>' : ""}${p.goals ? `<i class="sc-scored" title="${p.goals} goal${p.goals > 1 ? "s" : ""}">⚽</i>` : ""}</span><span class="sc-plname">${esc(lastName(p.name))}</span></div>`;
      const half = (t, side) => `<div class="sc-half ${side}">${shape(t.starters).map((col) => `<div class="sc-col">${(side === "a" ? [...col].reverse() : col).map(chip).join("")}</div>`).join("")}</div>`;
      const subs = (t) => `<table class="sc-subs"><tbody>${t.subs.map((p) => `<tr><td class="sc-no">${esc(p.jersey ?? "")}</td><td>${esc(p.name)}</td><td>${p.on ? `${esc(p.at || "")} <span class="sc-in">➜</span>` : ""}</td></tr>`).join("")}</tbody></table>`;
      tabs.push(["Line-ups", `<div class="sc-lhead2"><span><b>${esc(m.home.name)}</b> ${esc(d.lineups.home.formation || "")}</span><span>${esc(d.lineups.away.formation || "")} <b>${esc(m.away.name)}</b></span></div>
        ${coachH || coachA ? `<div class="sc-lhead2 sc-coach"><span>${coachH ? `Coach: ${esc(coachH)}` : ""}</span><span>${coachA ? `Coach: ${esc(coachA)}` : ""}</span></div>` : ""}
        <div class="sc-pitch">${half(d.lineups.home, "h")}${half(d.lineups.away, "a")}</div>
        <h4>Substitutes</h4><div class="sc-two">${subs(d.lineups.home)}${subs(d.lineups.away)}</div>`]);
    }
    if (d.box) {
      const table = (b, name) => (b.rows.length ? `<div class="sc-boxwrap"><h4>${esc(name)}</h4><table class="sc-box"><thead><tr><th>Player</th>${b.labels.map((l) => `<th>${esc(l)}</th>`).join("")}</tr></thead><tbody>${b.rows.map((r) => `<tr${r.starter ? ' class="starter"' : ""}><th>${esc(r.name)}</th>${r.stats.map((x) => `<td>${esc(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : "");
      const body = table(d.box[l], m[l].name) + table(d.box[r], m[r].name);
      if (body) tabs.push(["Box score", body]);
    }
    if (d.table?.rows?.length) {
      tabs.push(["Table", `${d.table.name ? `<p class="muted small">${esc(d.table.name)}</p>` : ""}<table class="sc-table"><thead><tr><th>#</th><th class="t">Team</th><th>MP</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>P</th></tr></thead><tbody>${d.table.rows.map((r) => `<tr${r.mine ? ' class="mine"' : ""}><td>${r.rank}</td><td class="t">${r.logo ? `<img src="${esc(r.logo)}" alt="" width="16" height="16" loading="lazy">` : ""}${esc(r.team)}${r.mine && m.state === "in" && started ? ` <span class="sc-chip">${esc(m.home.score)}-${esc(m.away.score)}</span>` : ""}</td><td>${esc(r.played)}</td><td>${esc(r.won)}</td><td>${esc(r.drawn)}</td><td>${esc(r.lost)}</td><td>${esc(r.diff)}</td><td><b>${esc(r.points)}</b></td></tr>`).join("")}</tbody></table>`]);
    }
    if (d.meetings?.length || d.h2h) {
      const games = d.meetings || [];
      let hw = 0, aw = 0, dr = 0;
      for (const g of games) { const x = +g.hs, y = +g.as; const winner = x > y ? g.home : y > x ? g.away : null; if (!winner) dr++; else if (winner === m.home.name) hw++; else if (winner === m.away.name) aw++; }
      tabs.push(["H2H", `${games.length ? `<div class="sc-h2h"><div>${m.home.logo ? `<img src="${esc(m.home.logo)}" alt="" width="40" height="40">` : ""}<b>${hw}</b><span>Wins</span></div><div><b>${dr}</b><span>Draws</span></div><div><b>${aw}</b><span>Wins</span>${m.away.logo ? `<img src="${esc(m.away.logo)}" alt="" width="40" height="40">` : ""}</div></div><p class="muted small">Last ${games.length} meeting${games.length === 1 ? "" : "s"}${d.h2h ? ` · ${esc(d.h2h)}` : ""}</p>` : `<p>${esc(d.h2h)}</p>`}
        ${games.length ? `<table class="sc-meet"><tbody>${games.map((g) => { const x = +g.hs, y = +g.as; return `<tr><td>${esc(new Date(g.date).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "America/New_York" }))}</td><td class="r${x > y ? " w" : ""}">${esc(g.home)}</td><td class="c">${esc(g.hs)} - ${esc(g.as)}</td><td class="${y > x ? "w" : ""}">${esc(g.away)}</td><td class="muted">${esc(g.comp || "")}</td></tr>`; }).join("")}</tbody></table>` : ""}`]);
    }
    if (d.commentary.length) tabs.push(["Commentary", `<ol class="sc-comm">${d.commentary.map((c) => `<li><span class="sc-clock">${esc(c.clock)}</span><span>${esc(c.text)}${c.score ? ` <span class="muted small">${esc(c.score)}</span>` : ""}</span></li>`).join("")}</ol>`]);

    const short = { home, away };
    const periods = d.periods && d.periods.home.length > 1 ? `<table class="sc-periods"><thead><tr><th></th>${d.periods.home.map((_, i) => `<th>${i + 1}</th>`).join("")}<th>T</th></tr></thead><tbody>
      ${[l, r].map((s) => `<tr><th>${esc(short[s])}</th>${d.periods[s].map((x) => `<td>${esc(x)}</td>`).join("")}<td><b>${esc(m[s].score ?? "")}</b></td></tr>`).join("")}</tbody></table>` : "";
    const info = [...d.info];
    if (d.winChance !== null && m.state === "in") info.push(["Win chance", `${home} ${Math.round(d.winChance * 100)}% (ESPN)`]);
    if (d.line) info.push(["Line", d.line]);
    if (coachH || coachA) info.push(["Coaches", [coachH && `${home}: ${coachH}`, coachA && `${away}: ${coachA}`].filter(Boolean).join(" · ") + " (Wikidata)"]);
    const infoHtml = info.length ? `<dl class="sc-info">${info.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : "";
    const formOf = (list) => list.map((r) => `<span class="sc-form ${r === "W" ? "w" : r === "L" ? "l" : "d"}">${esc(r)}</span>`).join("");
    // Two columns, one per team, in the order the sport draws them.
    const pair = (each) => `<div class="sc-two">${[l, r].map((s) => `<div><b>${esc(short[s])}</b>${each(s)}</div>`).join("")}</div>`;
    const form = d.form && (d.form.home.length || d.form.away.length) ? pair((s) => ` ${formOf(d.form[s])}`) : "";
    const people = (list, fmt) => (list.length ? `<ul class="sc-people">${list.map(fmt).join("")}</ul>` : `<p class="muted small">None listed.</p>`);
    const leaders = d.leaders ? pair((s) => people(d.leaders[s], ([c, n, v]) => `<li>${esc(c)}: ${esc(n)} <b>${esc(v)}</b></li>`)) : "";
    const injuries = d.injuries ? pair((s) => people(d.injuries[s], ([n, st]) => `<li>${esc(n)} <span class="muted">${esc(st)}</span></li>`)) : "";
    const news = d.news.length ? `<ul class="sc-people">${d.news.map((a) => { const href = L.safeLink(a.link); return `<li>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(a.headline)}</a>` : esc(a.headline)}</li>`; }).join("")}</ul>` : "";
    const espn = L.safeLink(d.link);
    tabs.push(["Info", periods + infoHtml + section("Form, last five", form) + section("Leaders", leaders) + section("Injuries", injuries) + section("League news", news) + (espn ? `<p class="small"><a href="${esc(espn)}" target="_blank" rel="noopener noreferrer">Open on ESPN ↗</a></p>` : "")]);

    const forecast = soccer && EXTRAS.v4?.[m.id];
    if (forecast && Date.parse(forecast.kickoff) === Date.parse(m.kickoff)) tabs.push(["Forecast history", forecast.html]);
    const want = state.detail?.dataset.tab || (started && d.moments.length ? "Events" : "Watch");
    const chosen = Math.max(0, tabs.findIndex(([t]) => t === want));
    return `${hero}<div class="sc-dtabs" role="tablist">${tabs.map(([t], i) => `<button type="button" role="tab" aria-selected="${i === chosen}" data-tab="${esc(t)}">${esc(t)}</button>`).join("")}</div>
      ${tabs.map(([t, body], i) => `<div class="sc-dbody" data-body="${esc(t)}"${i === chosen ? "" : " hidden"}>${body || '<p class="muted">Nothing from ESPN yet.</p>'}</div>`).join("")}`;
  }

  async function loadGame(key, quiet = false) {
    const [sport, league, id] = key.split("|");
    let box = state.detail;
    if (!box || box.dataset.key !== key) {
      box = document.createElement("div");
      box.className = "sc-detail"; box.dataset.key = key;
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

  function drawDays() {
    const today = L.etDay(Date.now());
    $("#sc-days").innerHTML = L.week(state.day).map((d) => {
      const at = new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), 12));
      const top = d === today ? "Today" : at.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
      return `<button type="button" data-day="${d}"${d === state.day ? ' aria-current="date"' : ""}><span>${top}</span><b>${at.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}</b></button>`;
    }).join("");
  }

  // Latest news: ESPN's feeds for the leagues of the sport shown, newest first.
  const NEWS = {
    all: [["soccer", "eng.1"], ["soccer", "esp.1"], ["soccer", "ita.1"], ["soccer", "ger.1"], ["soccer", "uefa.champions"], ["football", "nfl"], ["basketball", "nba"], ["hockey", "nhl"], ["football", "college-football"], ["basketball", "mens-college-basketball"]],
    soccer: [["soccer", "eng.1"], ["soccer", "esp.1"], ["soccer", "ita.1"], ["soccer", "ger.1"], ["soccer", "fra.1"], ["soccer", "uefa.champions"], ["soccer", "uefa.europa"], ["soccer", "usa.1"], ["soccer", "por.1"], ["soccer", "ned.1"], ["soccer", "tur.1"]],
    basketball: [["basketball", "nba"], ["basketball", "mens-college-basketball"], ["basketball", "wnba"]],
    football: [["football", "nfl"], ["football", "college-football"]],
    hockey: [["hockey", "nhl"]],
    baseball: [["baseball", "mlb"]],
  };
  const LEAGUE_NAME = Object.fromEntries(LEAGUES.map((l) => [l.l, l.n]));
  let newsFor = "", newsAt = 0;
  async function loadNews(force = false) {
    const box = $("#sc-news");
    if (!NEWS_ACTION || !box) return;
    const sport = NEWS[state.sport] ? state.sport : "all";
    if (!force && sport === newsFor && Date.now() - newsAt < 10 * 60e3) return;
    newsFor = sport; newsAt = Date.now();
    if (!box.children.length || force) box.innerHTML = `<p class="muted small">Reading the latest news…</p>`;
    try {
      const r = await fetch(NEWS_ACTION, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ leagues: NEWS[sport].map(([s, l]) => ({ sport: s, league: l })) }) });
      const d = await r.json().catch(() => null);
      if (sport !== newsFor) return;
      if (!r.ok || !d?.articles) { box.innerHTML = `<p class="muted small">No news: ${esc(d?.error || `the site answered ${r.status}`)}.</p>`; return; }
      const now = Date.now();
      box.innerHTML = d.articles.length ? `<ol class="sc-news">${d.articles.map((a) => {
        const href = L.safeLink(a.link), img = a.image && /^https:\/\/([a-z0-9-]+\.)*espncdn\.com\//.test(a.image) ? a.image : null;
        const title = href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(a.headline)}</a>` : esc(a.headline);
        return `<li>${img ? `<img src="${esc(img)}" alt="" loading="lazy" width="96" height="54">` : ""}<div><div class="sc-nhead">${title}</div><div class="sc-nmeta">${esc(LEAGUE_NAME[a.league] || a.league)}${a.published ? ` · ${esc(L.ago(a.published, now))}` : ""}</div>${a.summary ? `<p class="sc-nsum">${esc(a.summary)}</p>` : ""}</div></li>`;
      }).join("")}</ol>` : `<p class="muted small">No news right now.</p>`;
    } catch {
      box.innerHTML = `<p class="muted small">Could not reach the site for the news.</p>`;
    }
  }

  function setDay(day) {
    state.day = day; state.open = null; state.detail = null; state.scores.clear();
    drawDays();
    $("#sc-date").value = L.toInput(day);
    $("#sc-day").textContent = L.dayLabel(day) + (day === L.etDay(Date.now()) ? " · today" : "");
    loadDay();
  }

  root.addEventListener("input", (event) => {
    const box = event.target.closest?.("[data-tvfind]");
    if (!box) return;
    const want = box.value.trim().toLowerCase();
    for (const tr of box.nextElementSibling?.querySelectorAll("tbody tr") ?? []) tr.hidden = !!want && !tr.dataset.country.includes(want);
  });
  root.addEventListener("click", (event) => {
    const t = event.target.closest("button,a");
    if (!t || !root.contains(t)) return;
    if (t.dataset.shift) return setDay(L.shiftDay(state.day, +t.dataset.shift));
    if (t.dataset.day) return setDay(t.dataset.day);
    if (t.dataset.jump) {
      const sec = document.getElementById(anchor(t.dataset.jump));
      if (sec) { const games = sec.querySelector(".sc-games"); if (games?.hidden) sec.querySelector(".sc-lhead").click(); sec.scrollIntoView({ behavior: "smooth", block: "start" }); }
      return;
    }
    if (t.dataset.star) {
      const key = t.dataset.star;
      if (stars.has(key)) stars.delete(key); else stars.add(key);
      saveStars(); drawDay();
      root.querySelector(`[data-star="${CSS.escape(key)}"]`)?.focus();
      return;
    }
    if (t.id === "sc-today") return setDay(L.etDay(Date.now()));
    if (t.dataset.sport) { state.sport = t.dataset.sport; for (const b of root.querySelectorAll("[data-sport]")) b.setAttribute("aria-pressed", b === t); loadNews(); return drawDay(); }
    if (t.id === "sc-liveonly") { state.liveOnly = !state.liveOnly; t.setAttribute("aria-pressed", state.liveOnly); return drawDay(); }
    if (t.classList.contains("sc-lhead")) {
      const key = t.closest(".sc-league").dataset.league, games = t.closest(".sc-league").querySelector(".sc-games"), open = games.hidden;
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

  $("#sc-sports").innerHTML = SPORTS.filter(([s]) => s === "all" || LEAGUES.some((l) => l.s === s)).map(([s, label, icon]) => `<button type="button" data-sport="${s}" aria-pressed="${s === state.sport}"><span aria-hidden="true">${icon}</span> ${typeof SI_SPORT === "function" ? SI_SPORT(s, label) : label}</button>`).join("") + `<button type="button" id="sc-liveonly" aria-pressed="false"><span aria-hidden="true">🔴</span> In play only</button>`;

  // Read the day the first time the tab is shown, and again on coming back to it once a read is due.
  let started = false;
  const panel = root.closest("[role=tabpanel]") || root;
  const shown = () => !panel.hidden && !document.hidden;
  const wake = () => {
    if (!shown()) return;
    if (!started) { started = true; setDay(state.day); loadNews(); return; }
    loadNews();
    if (state.data && L.every(state.day, state.data.leagues, Date.now()) && Date.now() - Date.parse(state.data.checkedAt) > 60e3) loadDay(true);
  };
  new MutationObserver(wake).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("visibilitychange", wake);
  wake();
})();
