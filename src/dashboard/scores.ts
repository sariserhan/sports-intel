/**
 * The Scores tab: every game of a chosen day (US Eastern) in the competitions the page names, with
 * live scores, TV channels and goalscorers, and on opening a game its key moments, statistics,
 * line-ups or box score, commentary, form, injuries, officials and news. The page is a snapshot,
 * so all of it is read in the browser (scores.client.js) through LeagueCred's
 * /admin/sports-intel/matches and /admin/sports-intel/match, which read ESPN's public scoreboards
 * and summaries. Nothing is stored.
 */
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

export function renderScores(enabled: boolean) {
  if (!enabled) return `<p class="empty">The Scores tab reads ESPN through LeagueCred, so it works on the admin page only.</p>`;
  return `<div id="sc" data-leagues="${e(JSON.stringify(scoreLeagues()))}">
    <p class="intro">Every game of the day in the competitions this page follows, from ESPN. Scores update every minute while a game is in play. Open a game for its key moments, statistics, line-ups or box score, commentary, TV channels and more. Times are US Eastern (ET).</p>
    <div class="sc-bar">
      <div class="sc-dates" role="group" aria-label="Day">
        <button type="button" data-shift="-1" aria-label="Previous day">◀</button>
        <input type="date" id="sc-date" aria-label="Pick a day">
        <button type="button" data-shift="1" aria-label="Next day">▶</button>
        <button type="button" id="sc-today">Today</button>
        <span id="sc-day" class="sc-dayname"></span>
      </div>
      <div class="sc-filters" id="sc-sports" role="group" aria-label="Show"></div>
    </div>
    <p class="muted small" id="sc-sum" role="status"></p>
    <div id="sc-list"><p class="empty">Open this tab to read the day's games.</p></div>
  </div>`;
}

export const SCORES_STYLE = `
.sc-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin:4px 0 6px}
.sc-dates{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.sc-dates button,.sc-filters button{padding:6px 11px;border-radius:999px;border:1px solid var(--line2);background:var(--surface);color:var(--text);font-weight:600;cursor:pointer}
.sc-dates button:hover,.sc-filters button:hover{border-color:var(--accent)}
.sc-dates input{padding:5px 8px;border-radius:8px;border:1px solid var(--line2);background:var(--surface);color:var(--text);font:inherit}
.sc-dayname{font-weight:700;margin-left:4px}
.sc-filters{display:flex;flex-wrap:wrap;gap:6px}.sc-filters button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:#fff}
.sc-league{background:var(--surface);border:1px solid var(--line);border-radius:12px;margin:10px 0;overflow:hidden}
.sc-lhead{display:flex;width:100%;align-items:center;gap:8px;padding:9px 14px;background:var(--raised);border:0;border-bottom:1px solid var(--line);color:var(--text);cursor:pointer;text-align:left;font:inherit}
.sc-lhead[aria-expanded=false]{border-bottom:0}.sc-lname{font-weight:700}.sc-count{color:var(--text2);font-size:13px}.sc-livecount{color:var(--critical)}
.sc-caret{margin-left:auto;transition:transform .15s}.sc-lhead[aria-expanded=false] .sc-caret{transform:rotate(-90deg)}
.sc-row{display:grid;grid-template-columns:76px minmax(0,1fr) 200px;gap:4px 12px;align-items:center;width:100%;padding:8px 14px;background:none;border:0;border-top:1px solid var(--line);color:var(--text);text-align:left;cursor:pointer;font:inherit}
.sc-games .sc-row:first-child{border-top:0}.sc-row:hover,.sc-row[aria-expanded=true]{background:var(--neutral-bg)}
.sc-row.is-live{box-shadow:inset 3px 0 0 var(--critical)}
.sc-when{font-size:13px;font-variant-numeric:tabular-nums;display:flex;flex-direction:column;align-items:flex-start;gap:4px}
.sc-live{color:var(--critical);font-weight:700}.sc-live::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--critical);margin-right:5px;vertical-align:1px;animation:sc-blink 1.6s infinite}
@keyframes sc-blink{50%{opacity:.25}}@media (prefers-reduced-motion:reduce){.sc-live::before{animation:none}}
.sc-ft{color:var(--text2);font-weight:600}.sc-ko{color:var(--text2)}.sc-off{color:var(--warning);font-weight:600}
.sc-goal{margin-left:0}
.sc-teams{display:grid;gap:3px;min-width:0}
.sc-team{display:grid;grid-template-columns:20px minmax(0,1fr) auto;gap:8px;align-items:center}
.sc-logo{width:20px;height:20px;object-fit:contain;display:inline-block}
.sc-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.sc-team.won .sc-name,.sc-team.won .sc-score{font-weight:800}
.sc-rec{color:var(--text3);font-size:12px}
.sc-score{display:inline-block;min-width:22px;text-align:right;font-variant-numeric:tabular-nums;font-size:15px}
.sc-marks{margin:-1px 0 2px 28px;font-size:12px;color:var(--text2)}
.sc-tv{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px;max-width:200px}
.sc-chip{font-size:11px;padding:1px 7px;border-radius:999px;background:var(--neutral-bg);color:var(--text2);white-space:nowrap}
.sc-note{font-size:11px;color:var(--text3);text-align:right;width:100%}
@media (max-width:620px){.sc-row{grid-template-columns:58px minmax(0,1fr)}.sc-tv{grid-column:2;justify-content:flex-start;max-width:none}}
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
