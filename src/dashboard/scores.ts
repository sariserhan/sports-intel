import { v4Details, v4Summary, type V4Data } from "./v4.js";
/**
 * The Scores tab: every game of a chosen day (US Eastern) in the competitions the page names, with
 * live scores, TV channels and goalscorers, and on opening a game its key moments, statistics,
 * line-ups or box score, commentary, form, injuries, officials and news. The page is a snapshot,
 * so all of it is read in the browser (scores.client.js) through LeagueCred's
 * /admin/sports-intel/matches and /admin/sports-intel/match, which read ESPN's public scoreboards
 * and summaries. Nothing is stored.
 */
import type { Broadcasters } from "./broadcasters.js";
import type { Coaches } from "./coaches.js";
import { readFileSync } from "node:fs";

import { flagOf } from "./flags.js";
import { US_SPORT } from "./live-scores.js";
import { COMPETITIONS } from "./weekly.js";

export const SCORES_SCRIPT = readFileSync(new URL("./scores.client.js", import.meta.url), "utf8");

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

/** The most followed first; the rest in the page's own order. */
const FIRST = ["eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.champions", "uefa.europa", "uefa.europa.conf", "nfl", "nba", "nhl", "college-football", "mens-college-basketball", "mlb", "usa.1"];

/** The tab's leagues, in the order shown: ESPN's sport and code, the name and the country flag. */
export function scoreLeagues() {
  const codes = Object.keys(COMPETITIONS).filter((code) => code.includes(".") || code in US_SPORT);
  const order = [...FIRST.filter((c) => codes.includes(c)), ...codes.filter((c) => !FIRST.includes(c))];
  return order.map((code) => ({ s: US_SPORT[code] ?? "soccer", l: code, n: COMPETITIONS[code]!, f: flagOf(code) }));
}

/**
 * The match page's free extras, embedded once: each league's broadcasters by country (Wikipedia)
 * and each club's coach (Wikidata), as compact as the page needs them.
 */
export function scoreExtras(broadcasters: Broadcasters | null, coaches: Coaches | null) {
  return {
    tv: Object.fromEntries(Object.entries(broadcasters?.leagues ?? {}).map(([code, c]) => [code, { page: c.page, countries: c.countries, home: c.home ?? null, from: c.from ?? null, byHome: c.byHome ?? null }])),
    tvAt: broadcasters?.fetched ?? null,
    coaches: (coaches?.clubs ?? []).map((c) => [c.names, c.coach] as const),
  };
}

export function renderScores(enabled: boolean, broadcasters: Broadcasters | null = null, coaches: Coaches | null = null, v4: V4Data | null = null) {
  if (!enabled) return `<p class="empty">The Matchday tab reads ESPN through LeagueCred, so it works on the admin page only.</p>`;
  // JSON in a script element: "<" is escaped so no name can close the element.
  const history = v4 && Object.fromEntries(v4.payload.games.map(g => [g.id, { kickoff: g.kickoff, html: v4Summary(g) + v4Details(g) }]));
  const extras = JSON.stringify({ ...scoreExtras(broadcasters, coaches), ...(history ? { v4: history } : {}) }).replace(/</g, "\\u003c");
  return `<div id="sc" data-leagues="${e(JSON.stringify(scoreLeagues()))}"><script type="application/json" id="sc-extras">${extras}</script>
    <p class="intro">Every game of the day in the competitions this page follows, from ESPN, with where to watch it. Scores update every minute while a game is in play; open a game for its key moments, statistics, line-ups or box score and commentary. Star a league (☆) to keep it at the top; the stars are saved in this browser. Times are US Eastern (ET).</p>
    <div class="sc-daybar">
      <button type="button" class="sc-step" data-shift="-1" aria-label="Previous day">‹</button>
      <div class="sc-days" id="sc-days" role="group" aria-label="Day"></div>
      <button type="button" class="sc-step" data-shift="1" aria-label="Next day">›</button>
      <input type="date" id="sc-date" aria-label="Pick a day">
      <button type="button" id="sc-today" class="sc-step">Today</button>
    </div>
    <div class="sc-bar"><span id="sc-day" class="sc-dayname"></span><div class="sc-filters" id="sc-sports" role="group" aria-label="Show"></div></div>
    <p class="muted small" id="sc-sum" role="status"></p>
    <div class="sc-layout">
      <div class="sc-main" id="sc-list"><p class="empty">Open this tab to read the day's games.</p></div>
      <aside class="sc-aside">
        <section class="sc-box-side"><h3>Latest news</h3><div id="sc-news"></div></section>
        <section class="sc-box-side"><h3>Competitions today</h3><div id="sc-comps"></div></section>
      </aside>
    </div>
  </div>`;
}

export const SCORES_STYLE = `
.sc-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin:4px 0 6px}
.sc-dates{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.sc-dates button,.sc-filters button{padding:6px 11px;border-radius:999px;border:1px solid var(--line2);background:var(--surface);color:var(--text);font-weight:600;cursor:pointer}
.sc-dates button:hover,.sc-filters button:hover{border-color:var(--accent)}
.sc-dates input{padding:5px 8px;border-radius:8px;border:1px solid var(--line2);background:var(--surface);color:var(--text);font:inherit}
.sc-dayname{font-weight:700;margin-left:4px}
.sc-filters{display:flex;flex-wrap:wrap;gap:6px}.sc-filters button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.sc-league{background:var(--surface);border:1px solid var(--line);border-radius:12px;margin:10px 0;overflow:hidden}
.sc-lhead{display:flex;width:100%;align-items:center;gap:8px;padding:9px 14px;background:var(--raised);border:0;border-bottom:1px solid var(--line);color:var(--text);cursor:pointer;text-align:left;font:inherit}
.sc-lhead[aria-expanded=false]{border-bottom:0}.sc-lname{font-weight:700}.sc-count{color:var(--text2);font-size:13px}.sc-livecount{color:var(--critical)}
.sc-lbar{display:flex;align-items:stretch;background:var(--raised)}.sc-lbar .sc-lhead{flex:1;padding-left:4px}
.sc-star{flex:none;width:38px;background:none;border:0;border-bottom:1px solid var(--line);color:var(--text3);cursor:pointer;font-size:18px;line-height:1}
.sc-star:hover,.sc-star:focus-visible{color:var(--accent)}.sc-star[aria-pressed=true]{color:#e0a800}
.sc-lbar:has(.sc-lhead[aria-expanded=false]) .sc-star{border-bottom:0}
.sc-league.sc-pinned{border-color:#e0a80066}.sc-pin{color:#e0a800;font-size:12px}
.sc-caret{margin-left:auto;transition:transform .15s}.sc-lhead[aria-expanded=false] .sc-caret{transform:rotate(-90deg)}
.sc-row{display:grid;grid-template-columns:64px minmax(0,1fr) 76px minmax(0,1fr) 190px;column-gap:10px;align-items:center;width:100%;padding:7px 12px;background:none;border:0;border-top:1px solid var(--line);color:var(--text);text-align:left;cursor:pointer;font:inherit;font-size:14px}
.sc-games .sc-row:first-child{border-top:0}.sc-games .sc-row:nth-child(even of .sc-row){background:var(--raised)}
.sc-row:hover,.sc-row[aria-expanded=true]{background:var(--neutral-bg)!important}
.sc-row.is-live{box-shadow:inset 3px 0 0 var(--critical)}
.sc-when{font-size:13px;font-variant-numeric:tabular-nums;display:flex;flex-direction:column;align-items:flex-start;gap:3px}
.sc-live{color:var(--critical);font-weight:700}.sc-live::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--critical);margin-right:5px;vertical-align:1px;animation:sc-blink 1.6s infinite}
@keyframes sc-blink{50%{opacity:.25}}@media (prefers-reduced-motion:reduce){.sc-live::before{animation:none}}
.sc-ft{color:var(--text2);font-weight:600}.sc-ko{color:var(--text2)}.sc-off{color:var(--warning);font-weight:600}
.sc-left,.sc-right{position:relative;display:flex;align-items:center;gap:7px;min-width:0}.sc-left{justify-content:flex-end;text-align:right}
.sc-left.won,.sc-right.won{font-weight:800}
/* GOAL over the scoring side's team for 8 s; NO GOAL (struck through, shaken, red) when a score is taken back. */
.sc-gbanner{position:absolute;inset:-5px 0;z-index:2;display:flex;align-items:center;justify-content:center;gap:8px;padding:0 8px;border-radius:8px;background:var(--good,#1a7f37);color:#fff;box-shadow:0 2px 10px rgba(0,0,0,.25);pointer-events:none;overflow:hidden;animation:sc-goal-in-l 8s ease forwards}
.sc-gbanner.from-r{animation-name:sc-goal-in-r}
.sc-gbanner b{flex:none;font-size:16px;font-weight:900;letter-spacing:.08em;line-height:1}
.sc-gbanner small{min-width:0;font-size:13px;font-weight:700;opacity:.95;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sc-gbanner::before{content:"";position:absolute;inset:0;background:linear-gradient(100deg,transparent 30%,rgba(255,255,255,.35) 50%,transparent 70%);transform:translateX(-100%);animation:sc-shine 1.6s .3s ease-in-out 3}
.sc-gbanner.off{background:var(--critical,#c62828);animation-name:sc-nogoal}
.sc-gbanner.off::before{display:none}
.sc-gbanner.off .no{display:inline-block;opacity:0;animation:sc-no-in .3s 1.1s ease-out forwards}
.sc-gbanner.off .w{position:relative;display:inline-block}
.sc-gbanner.off .w::after{content:"";position:absolute;left:-6%;right:-6%;top:52%;height:3px;border-radius:2px;background:currentColor;transform:scaleX(0);transform-origin:left;animation:sc-strike .45s .6s ease-out forwards}
@keyframes sc-goal-in-l{0%{opacity:0;transform:translateX(-40%) scale(.9)}5%{opacity:1;transform:translateX(0) scale(1.06)}9%{transform:scale(1)}20%,40%,60%{filter:brightness(1.2)}30%,50%,70%{filter:none}92%{opacity:1}100%{opacity:0}}
@keyframes sc-goal-in-r{0%{opacity:0;transform:translateX(40%) scale(.9)}5%{opacity:1;transform:translateX(0) scale(1.06)}9%{transform:scale(1)}20%,40%,60%{filter:brightness(1.2)}30%,50%,70%{filter:none}92%{opacity:1}100%{opacity:0}}
@keyframes sc-nogoal{0%{opacity:0;transform:scale(.85)}4%{opacity:1;transform:scale(1.05)}7%{transform:none}17%,21%,25%{transform:translateX(-5px)}19%,23%{transform:translateX(5px)}27%{transform:none}92%{opacity:1}100%{opacity:0}}
@keyframes sc-strike{to{transform:scaleX(1)}}
@keyframes sc-no-in{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
@keyframes sc-shine{to{transform:translateX(100%)}}
@media (prefers-reduced-motion:reduce){.sc-gbanner,.sc-gbanner::before,.sc-gbanner.off .w::after,.sc-gbanner.off .no{animation:none}.sc-gbanner.off .no{opacity:1}.sc-gbanner.off .w::after{transform:none}}
.sc-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sc-logo{width:18px;height:18px;object-fit:contain;display:inline-block;flex:none}
.sc-mid{display:flex;justify-content:center;align-items:center;gap:4px;font-variant-numeric:tabular-nums;background:var(--neutral-bg);border-radius:6px;padding:2px 0}
.sc-row.is-live .sc-mid{background:var(--critical-bg);color:var(--critical)}
.sc-score{display:inline-block;min-width:14px;text-align:center;font-size:15px}.sc-dash{color:var(--text3)}.sc-vs{color:var(--text3);font-size:12px}
.sc-tv{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px}
.sc-flagtv{font-size:13px}
.sc-chip{font-size:11px;padding:1px 7px;border-radius:999px;background:var(--neutral-bg);color:var(--text2);white-space:nowrap}.sc-chip.more{font-weight:700}
.sc-mk{font-size:12px;color:var(--text2);margin-top:2px}.sc-mk.h{grid-column:2;text-align:right}.sc-mk.a{grid-column:4}.sc-mk.n{grid-column:5;text-align:right;color:var(--text3)}
.sc-goal{margin-left:0}
.sc-daybar{display:flex;flex-wrap:wrap;align-items:stretch;gap:6px;margin:6px 0 10px}
.sc-days{display:flex;flex:1 1 auto;gap:4px;overflow-x:auto}
.sc-days button{flex:1 0 74px;display:flex;flex-direction:column;align-items:center;padding:6px 4px;border-radius:8px;border:1px solid var(--line);background:var(--surface);color:var(--text2);cursor:pointer;font:inherit;font-size:12px}
.sc-days button b{font-size:14px;color:var(--text)}.sc-days button:hover{border-color:var(--accent)}
.sc-days button[aria-current=date]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}.sc-days button[aria-current=date] b{color:#fff}
.sc-step{padding:6px 12px;border-radius:8px;border:1px solid var(--line2);background:var(--surface);color:var(--text);font-weight:700;cursor:pointer}
.sc-daybar input{padding:5px 8px;border-radius:8px;border:1px solid var(--line2);background:var(--surface);color:var(--text);font:inherit}
.sc-layout{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:16px;align-items:start}
.sc-aside{position:sticky;top:8px;display:grid;gap:12px;max-height:calc(100vh - 16px);overflow:auto}
.sc-box-side{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 12px}.sc-box-side h3{margin:0 0 8px;font-size:15px}
.sc-news{list-style:none;margin:0;padding:0}.sc-news li{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px;padding:8px 0;border-top:1px solid var(--line)}.sc-news li:first-child{border-top:0;padding-top:0}
.sc-news img{width:96px;height:54px;object-fit:cover;border-radius:6px;background:var(--neutral-bg)}
.sc-nhead{font-weight:600;font-size:13px;line-height:1.3}.sc-nhead a{color:var(--text);text-decoration:none}.sc-nhead a:hover{text-decoration:underline}
.sc-nmeta{font-size:11px;color:var(--text3);margin-top:2px}.sc-nsum{margin:3px 0 0;font-size:12px;color:var(--text2);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.sc-comps{list-style:none;margin:0;padding:0}.sc-comps button{display:flex;width:100%;gap:6px;align-items:center;padding:5px 2px;background:none;border:0;border-top:1px solid var(--line);color:var(--text);cursor:pointer;font:inherit;font-size:13px;text-align:left}
.sc-comps li:first-child button{border-top:0}.sc-comps button:hover{color:var(--accent)}.sc-ccount{margin-left:auto;color:var(--text3);font-variant-numeric:tabular-nums}
.sc-watch{width:auto;border-collapse:collapse;margin:4px 0}.sc-watch th,.sc-watch td{padding:4px 12px 4px 0;border-bottom:1px solid var(--line);text-align:left}.sc-watch tbody th{text-transform:none;letter-spacing:0;font-size:14px;color:var(--text)}
@media (max-width:1000px){.sc-layout{grid-template-columns:minmax(0,1fr)}.sc-aside{position:static;max-height:none}}
@media (max-width:640px){.sc-row{grid-template-columns:52px minmax(0,1fr) 66px minmax(0,1fr);font-size:13px}.sc-tv{grid-column:2/-1;justify-content:flex-start;margin-top:4px}.sc-mk.n{grid-column:2/-1;text-align:left}.sc-name{white-space:normal}}
.sc-hero{display:grid;grid-template-columns:1fr auto 1fr;gap:6px 16px;align-items:center;justify-items:center;text-align:center;padding:16px 4px 10px}
.sc-hteam{display:flex;flex-direction:column;align-items:center;gap:6px}.sc-hteam img,.sc-hlogo{width:64px;height:64px;object-fit:contain}.sc-hteam b{font-size:18px}
.sc-hbig{font-size:38px;font-weight:800;font-variant-numeric:tabular-nums;line-height:1}.sc-hero.is-live .sc-hbig,.sc-hero.is-live .sc-hclock{color:var(--critical)}
.sc-hclock{margin-top:4px;font-weight:700;color:var(--text2)}
.sc-hgoals{grid-column:1/-1;display:grid;grid-template-columns:1fr 30px 1fr;width:100%;max-width:560px;font-size:13px;color:var(--text2)}.sc-hgoals .h{text-align:right}.sc-hgoals .a{text-align:left}
.sc-hmeta{grid-column:1/-1;font-size:13px;color:var(--text2)}
.sc-events{list-style:none;margin:0;padding:0}
.sc-events li{display:grid;grid-template-columns:minmax(0,1fr) 28px 46px 28px minmax(0,1fr);align-items:center;gap:6px;padding:6px 0;border-bottom:1px solid var(--line)}
.sc-etext.h{text-align:right}.sc-eclock{text-align:center;font-variant-numeric:tabular-nums;font-weight:600}.sc-eico{text-align:center}
.sc-esub{font-size:12px;color:var(--text3)}.sc-in{color:var(--good);font-weight:600}.sc-out{color:var(--critical)}
.sc-card{border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:10px 0;background:var(--surface)}.sc-card h4{margin:0 0 6px}
.sc-poss{display:flex;justify-content:space-between;font-size:14px;margin-bottom:6px}.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin:0 6px}.dot.h{background:var(--home)}.dot.a{background:var(--loss)}
.sc-possbar{display:flex;gap:4px}.sc-possbar i{font-style:normal;color:#fff;font-weight:800;padding:8px 12px;border-radius:6px;flex-basis:0}.sc-possbar i.h{background:var(--home)}.sc-possbar i.a{background:var(--loss);text-align:right}
.sc-dual{margin:10px 0}.sc-dnums{display:flex;justify-content:space-between;align-items:baseline}.sc-dnums b{font-size:18px;font-variant-numeric:tabular-nums}.sc-dnums span{color:var(--text2);font-size:13px}
.sc-dbars{display:flex;gap:4px;margin-top:4px}.sc-dbars i{height:7px;border-radius:4px;flex-basis:0;min-width:3px}.sc-dbars i.h{background:var(--home)}.sc-dbars i.a{background:var(--loss)}.sc-dbars.none i{background:var(--line2)}
.sc-dsubs{display:flex;justify-content:space-between;font-size:12px;color:var(--text3);margin-top:2px}
.sc-lhead2{display:flex;justify-content:space-between;margin:8px 0}.sc-coach{margin-top:-4px;color:var(--text2);font-size:13px;gap:16px}.sc-tvfind{margin:2px 0 6px;padding:5px 8px;border:1px solid var(--line);border-radius:6px;font:inherit;width:min(260px,100%);background:var(--surface);color:inherit}.sc-intl{max-width:720px}
.sc-pitch{display:grid;grid-template-columns:1fr 1fr;min-height:360px;border-radius:10px;background:#1f7a3f;background-image:linear-gradient(90deg,transparent calc(50% - 1px),rgba(255,255,255,.35) calc(50% - 1px),rgba(255,255,255,.35) calc(50% + 1px),transparent calc(50% + 1px));padding:10px 4px;overflow-x:auto}
.sc-half{display:flex;justify-content:space-around}.sc-half.a{flex-direction:row-reverse}
.sc-col{display:flex;flex-direction:column;justify-content:space-around;align-items:center;gap:6px;min-width:58px}
.sc-pl{display:flex;flex-direction:column;align-items:center;gap:3px;color:#fff;font-size:12px;text-align:center;max-width:78px}
.sc-shirt{position:relative;display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:50%;background:#fff;color:#123;font-weight:800;border:2px solid rgba(0,0,0,.25)}
.sc-half.a .sc-shirt{background:#fbe3e3}
.sc-plname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:78px;text-shadow:0 1px 2px rgba(0,0,0,.5)}
.sc-card-yellow,.sc-card-red{position:absolute;right:-6px;bottom:-2px;width:8px;height:11px;border-radius:2px;background:#f5c518}.sc-card-red{background:#d22}
.sc-subbed{position:absolute;right:-9px;top:-4px;color:#ff6b6b;font-style:normal;font-size:13px}
.sc-scored{position:absolute;left:-9px;bottom:-4px;font-style:normal;font-size:11px}
.sc-subs{width:100%;border-collapse:collapse}.sc-subs td{padding:4px 6px;border-bottom:1px solid var(--line)}
.sc-table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}.sc-table th,.sc-table td{padding:5px 6px;text-align:center;border-bottom:1px solid var(--line)}.sc-table .t{text-align:left}
.sc-table td.t img{vertical-align:-3px;margin-right:6px}.sc-table tr.mine td{background:var(--neutral-bg);font-weight:700}.sc-table tr.mine td:first-child{box-shadow:inset 3px 0 0 var(--accent)}
.sc-h2h{display:grid;grid-template-columns:repeat(3,1fr);text-align:center;margin:10px 0}.sc-h2h div{display:flex;align-items:center;justify-content:center;gap:8px}.sc-h2h b{font-size:30px}.sc-h2h span{color:var(--text2)}
.sc-meet{border-collapse:collapse;width:100%}.sc-meet td{padding:5px 8px;border-bottom:1px solid var(--line)}.sc-meet .r{text-align:right}.sc-meet .c{text-align:center;font-variant-numeric:tabular-nums;white-space:nowrap}.sc-meet .w{font-weight:800}
@media (max-width:640px){.sc-hbig{font-size:30px}.sc-hteam img,.sc-hlogo{width:44px;height:44px}.sc-hteam b{font-size:15px}.sc-pitch{grid-template-columns:1fr;min-height:0;background-image:linear-gradient(180deg,transparent calc(50% - 1px),rgba(255,255,255,.35) calc(50% - 1px),rgba(255,255,255,.35) calc(50% + 1px),transparent calc(50% + 1px));padding:8px 2px}.sc-half{flex-direction:column;gap:12px;padding:8px 0}.sc-half.a{flex-direction:column-reverse}.sc-col{flex-direction:row;min-width:0;gap:2px}.sc-col .sc-pl{flex:1 1 0;min-width:0}.sc-coach{flex-direction:column;gap:2px}.sc-coach span:last-child{text-align:right}}
.sc-detail{padding:4px 14px 14px;border-top:1px dashed var(--line2);background:var(--page)}
.sc-dtabs{display:flex;flex-wrap:wrap;gap:2px;border-bottom:1px solid var(--line);margin-bottom:10px}
.sc-dtabs button{background:none;border:0;border-bottom:2px solid transparent;padding:8px 12px;font-weight:600;color:var(--text2);cursor:pointer}
.sc-dtabs button[aria-selected=true]{color:var(--text);border-bottom-color:var(--accent)}
.sc-sec h4,.sc-detail h4{margin:12px 0 6px;font-size:14px}
.sc-periods{width:auto;min-width:0;border-collapse:collapse;font-variant-numeric:tabular-nums;margin:6px 0}.sc-periods th,.sc-periods td{padding:3px 9px;text-align:center;border-bottom:1px solid var(--line)}.sc-periods tbody th{text-align:left}
.sc-moments,.sc-comm{list-style:none;margin:0;padding:0}
.sc-moments li,.sc-comm li{display:grid;grid-template-columns:auto 22px minmax(0,1fr);gap:8px;align-items:baseline;padding:5px 0;border-bottom:1px solid var(--line)}
.sc-comm li{grid-template-columns:auto minmax(0,1fr)}
.sc-moments li.away{background:linear-gradient(90deg,transparent 60%,var(--neutral-bg))}
.sc-clock{min-width:44px;color:var(--text2);font-variant-numeric:tabular-nums;font-size:13px}
.sc-comm{max-height:460px;overflow:auto}
.sc-info{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 14px;margin:12px 0}.sc-info dt{color:var(--text2)}.sc-info dd{margin:0}
.sc-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:8px 20px}
.sc-form{display:inline-block;width:20px;height:20px;line-height:20px;text-align:center;border-radius:4px;font-size:12px;font-weight:700;margin-left:2px;color:#fff;background:var(--drawn)}
.sc-form.w{background:var(--win)}.sc-form.l{background:var(--loss)}
.sc-people{margin:4px 0;padding-left:18px}.sc-people li{margin:2px 0}
.sc-stats{max-width:620px}.sc-shead{display:flex;justify-content:space-between;margin-bottom:4px}
.sc-stat{display:grid;grid-template-columns:70px minmax(0,1fr) 70px;align-items:center;padding:5px 0;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}
.sc-stat>span:nth-child(3){text-align:right}.sc-slabel{text-align:center;color:var(--text2);font-size:13px}
.sc-sbar{grid-column:1/-1;height:5px;border-radius:3px;background:var(--away);margin-top:4px;overflow:hidden;display:block}.sc-sbar i{display:block;height:100%;background:var(--home)}
.sc-xi{list-style:none;margin:0;padding:0}.sc-xi li{padding:3px 0;border-bottom:1px solid var(--line)}.sc-xi.subs li{color:var(--text2)}
.sc-no{display:inline-block;min-width:26px;color:var(--text3);font-variant-numeric:tabular-nums}
.sc-off-ico{color:var(--critical)}.sc-on-ico{color:var(--good)}
.sc-boxwrap{overflow-x:auto;margin-bottom:8px}.sc-box{border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap}
.sc-box th,.sc-box td{padding:3px 8px;border-bottom:1px solid var(--line);text-align:right}.sc-box th:first-child{text-align:left;position:sticky;left:0;background:var(--page)}
.sc-box tbody th{text-transform:none;letter-spacing:0;font-size:13px;color:var(--text)}.sc-box tr.starter th{font-weight:700}
`;
