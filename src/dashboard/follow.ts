/**
 * The Following tab: slips the owner chose to follow from Picks or Model slips, kept per admin on
 * LeagueCred (/admin/sports-intel/follows) and tracked leg by leg until each settles. The page draws
 * it (builder.client.js drawFollows) from the follows the site returns, settles legs with the live
 * scores (live-scores.ts) and writes each result back, so a slip stays settled after its games leave
 * the board. Nothing is staked: it is a watch list, not a bet; a placed bet goes on Build a slip.
 */
export function renderFollowing() {
  return `<p class="intro">Slips you follow from Picks or Model slips, tracked until every leg settles: each leg turns to in play, won or lost from ESPN's scores while the page is open, and the result is kept. Nothing is staked here: to record a bet you placed, use Save on Build a slip.</p>
    <div class="fw-head"><div class="bs-sports" id="fw-filter" role="group" aria-label="Show"></div><p class="muted small" id="fw-sum" role="status"></p></div>
    <div id="follow-list"><p class="empty">Loading the slips you follow…</p></div>`;
}

export const FOLLOW_STYLE = `
.slip-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.slip-actions .slip-load{margin-top:0;flex:1 1 220px;width:auto}
.slip-follow{flex:1 1 160px;padding:8px;border-radius:8px;border:1px solid var(--line);background:var(--surface);color:var(--text);font-weight:600;cursor:pointer}.slip-follow:hover{border-color:var(--accent);color:var(--accent)}
.slip-follow[aria-pressed="true"]{border-color:var(--good);color:var(--good)}.slip-follow:disabled{opacity:.6;cursor:default}
.fw-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin:4px 0 10px}.fw-head .bs-sports{margin:0}
.fw-list{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(min(100%,460px),1fr));align-items:start}
.fw-card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.fw-top{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}.fw-top h3{margin:0;font-size:16px}.fw-meta{margin-top:2px}
.fw-nums{display:flex;flex-wrap:wrap;gap:4px 14px;margin:8px 0 4px;font-size:14px}.fw-nums b{font-variant-numeric:tabular-nums}
.fw-legs{list-style:none;margin:6px 0 0;padding:0}.fw-leg{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;align-items:center;padding:7px 0;border-top:1px solid var(--line)}
.fw-leg .pick{font-weight:600}.fw-leg .badge{justify-self:end}.fw-leg .fw-px{font-variant-numeric:tabular-nums}
.fw-stop{margin-top:10px;background:none;border:0;padding:0;color:var(--text2);text-decoration:underline;cursor:pointer;font-size:13px}.fw-stop:hover{color:var(--critical)}
`;
