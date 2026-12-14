import { readFileSync } from "node:fs";

/**
 * The Leagues, Teams and Top 3 tabs. Everything comes from LeagueCred, which already keeps the
 * competitions, clubs, fixtures and team profiles; its admin routes add ESPN's grouped table, the
 * scoring leaders and a club's squad. So, like Matchday, the tabs are drawn in the browser
 * (clubs.client.js) and work on the admin page only.
 */
export const CLUBS_SCRIPT = readFileSync(new URL("./clubs.client.js", import.meta.url), "utf8");

const ADMIN_ONLY = (tab: string) => `<p class="empty">The ${tab} tab reads LeagueCred's leagues and clubs, so it works on the admin page only.</p>`;

export function renderLeagues(action: string | null) {
  if (!action) return ADMIN_ONLY("Leagues");
  return `<div id="lg" data-action="${action.replace(/"/g, "&quot;")}">
    <p class="intro">Every competition LeagueCred follows: the table (conferences and groups as the league has them), results and next games, the scoring leaders and the league's news. Pick a club to open it on the Teams tab. Leagues starred on Matchday come first.</p>
    <div class="lg-picker" id="lg-picker"><p class="muted">Loading the leagues…</p></div>
    <div id="lg-body"></div></div>`;
}

export function renderTeams(action: string | null, leaguesAction: string | null) {
  if (!action || !leaguesAction) return ADMIN_ONLY("Teams");
  return `<div id="tm" data-action="${action.replace(/"/g, "&quot;")}">
    <p class="intro">A club's season: its place in the table, home and away record, form, results and next games, its squad with injuries, and ESPN's news about it. Star a club (☆) to keep it here and to pin and highlight its games on Matchday; the stars are saved in this browser.</p>
    <div class="tm-bar"><div id="tm-stars" class="tm-stars"></div>
      <label class="tm-pick">League <select id="tm-league" aria-label="League"><option value="">Choose a league</option></select></label>
      <label class="tm-pick">Club <select id="tm-club" aria-label="Club" disabled><option value="">Choose a club</option></select></label></div>
    <div id="tm-body"><p class="empty">Choose a club, star one, or open one from the Leagues tab.</p></div></div>`;
}

export function renderTop(leaguesAction: string | null, teamAction: string | null) {
  if (!leaguesAction || !teamAction) return ADMIN_ONLY("Top 3");
  return `<div id="tp">
    <p class="intro">The top three of every league LeagueCred follows (of each conference or group, where the league has them) and their league games over the next seven days. Leagues starred on Matchday come first; pick a club to open it on the Teams tab. Click a game to open its details.</p>
    <div class="tp-key" aria-label="What the marks mean">
      <span><b>🔥 Hot</b> three wins in a row, or four in the last five</span>
      <span><b>🧊 Cold</b> three defeats in a row, three in the last five, or five games without a win</span>
      <span><span class="tp-rank">1</span> a top-three club's place in its table</span>
      <span><span class="tp-rank opp">14</span> the opponent's place</span>
      <span><span class="tp-key-clash">Shaded</span> two top-three clubs meet</span>
      <span><span class="wl f5"><i class="rW">W</i><i class="rD">D</i><i class="rL now">L</i></span> last five, won, drawn, lost; the underlined one is the latest, beside the "v"</span>
      <span><b class="tp-live">LIVE</b> in play now</span>
      <span><b class="lg-star">★</b> league starred on Matchday</span>
      <span><b>+ Slip</b> adds a game to your slip to build and track your picks; it places no bet</span>
    </div>
    <div id="tp-body"><p class="muted">Loading…</p></div></div>`;
}

export const CLUBS_STYLE = `
.lg-picker{display:flex;flex-direction:column;gap:8px;margin:6px 0 14px}.lg-sport{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.lg-sport>b{font-size:12px;color:var(--text3);text-transform:uppercase;letter-spacing:.04em;min-width:92px}
.lg-chip{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:999px;padding:4px 11px 4px 6px;font:inherit;font-size:13px;cursor:pointer}
.lg-chip img,.lg-chip .lg-noimg{width:18px;height:18px;object-fit:contain;display:inline-block}.lg-chip[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.lg-chip .lg-star{color:#e0a800}
.lg-head{display:flex;align-items:center;gap:12px;margin:6px 0 10px}.lg-head img{width:44px;height:44px;object-fit:contain}.lg-head h2{margin:0}.lg-head .muted{font-size:13px}
.lg-tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin:0 0 12px}.lg-tabs button{background:none;border:0;border-bottom:2px solid transparent;padding:8px 12px;font:inherit;font-weight:600;color:var(--text2);cursor:pointer}
.lg-tabs button[aria-selected=true]{color:var(--text);border-bottom-color:var(--accent)}
.lg-card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:0 0 12px}.lg-card h3{margin:0 0 8px;font-size:15px}
.lg-table{width:100%;border-collapse:collapse;font-size:13px}.lg-table th,.lg-table td{padding:6px 8px;border-top:1px solid var(--line);white-space:nowrap}.lg-table thead th{border-top:0}
.lg-table .n{text-align:right;font-variant-numeric:tabular-nums}.lg-table .pts{font-weight:800}.lg-rank{position:relative;width:34px;text-align:center}
.lg-rank i{position:absolute;left:0;top:4px;bottom:4px;width:3px;border-radius:2px}.lg-team{display:flex;align-items:center;gap:8px;min-width:0}
.lg-team img,.lg-team .lg-noimg{width:20px;height:20px;object-fit:contain;flex:none}
.lg-link{background:none;border:0;padding:0;font:inherit;color:var(--text);cursor:pointer;text-align:left}.lg-link:hover{color:var(--accent);text-decoration:underline}
.lg-keys{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;color:var(--text2);margin-top:8px}.lg-keys i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
.lg-fx{display:grid;grid-template-columns:88px minmax(0,1fr) 64px minmax(0,1fr);gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--line);font-size:14px}
.lg-fx:first-of-type{border-top:0}.lg-fx .l{justify-content:flex-end;text-align:right}.lg-fx .s{text-align:center;font-weight:800;font-variant-numeric:tabular-nums;background:var(--raised);border-radius:6px;padding:2px 0}
.lg-fx .w{font-weight:800}.lg-when{color:var(--text2);font-size:12px}.lg-day{margin:12px 0 2px;font-size:12px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:.04em}
.lg-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
.lg-leader{display:grid;grid-template-columns:22px minmax(0,1fr) auto;gap:8px;padding:5px 0;border-top:1px solid var(--line);font-size:14px}.lg-leader:first-of-type{border-top:0}
.lg-leader .v{font-weight:800;font-variant-numeric:tabular-nums}.lg-news{display:grid;grid-template-columns:96px 1fr;gap:10px;padding:8px 0;border-top:1px solid var(--line)}.lg-news:first-of-type{border-top:0}
.lg-news img{width:96px;height:54px;object-fit:cover;border-radius:6px}.lg-news a{font-weight:700;color:var(--text)}
.tm-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:6px 0 14px}.tm-stars{display:flex;flex-wrap:wrap;gap:6px;flex-basis:100%}.tm-stars:empty{display:none}
.tm-pick{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--text2)}.tm-pick select{padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--text);font:inherit;max-width:260px}
.tm-head{display:flex;align-items:center;gap:14px;margin:4px 0 12px}.tm-head img{width:64px;height:64px;object-fit:contain}.tm-head h2{margin:0}
.tm-star{background:none;border:1px solid var(--line);border-radius:999px;padding:4px 12px;font:inherit;cursor:pointer;color:var(--text2)}.tm-star[aria-pressed=true]{color:#b58900;border-color:#e0a800;background:#e0a80018}
.tm-nums{display:flex;flex-wrap:wrap;gap:10px}.tm-num{background:var(--raised);border-radius:10px;padding:8px 12px;min-width:92px}.tm-num b{display:block;font-size:20px}.tm-num span{font-size:12px;color:var(--text2)}
.tm-form{display:inline-flex;gap:3px}.tm-form i{font-style:normal;width:20px;height:20px;border-radius:4px;display:inline-grid;place-items:center;font-size:11px;font-weight:800;color:#fff}
.tm-form .W{background:var(--win,#1a7f37)}.tm-form .D{background:var(--drawn,#8c959f)}.tm-form .L{background:var(--loss,#cf222e)}
.tm-game{display:grid;grid-template-columns:96px 24px minmax(0,1fr) auto;gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--line);font-size:14px}.tm-game:first-of-type{border-top:0}
.tm-game img,.tm-game .lg-noimg{width:20px;height:20px;object-fit:contain}.tm-res{font-weight:800;font-variant-numeric:tabular-nums}.tm-res.W{color:var(--win,#1a7f37)}.tm-res.L{color:var(--loss,#cf222e)}
.tm-squad{width:100%;border-collapse:collapse;font-size:13px}.tm-squad td,.tm-squad th{padding:5px 8px;border-top:1px solid var(--line)}.tm-squad thead th{border-top:0}
.tm-inj{font-size:11px;font-weight:700;color:#fff;background:var(--critical);border-radius:999px;padding:1px 7px;margin-left:6px}
.sc-row.sc-mine{background:#e0a80014;box-shadow:inset 3px 0 0 #e0a800}
.tp-head{display:flex;align-items:center;gap:10px;margin-bottom:6px}.tp-head img{width:28px;height:28px;object-fit:contain}.tp-head h3{margin:0}
.tp-podium{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin:0 0 6px;font-size:13px}.tp-club{display:inline-flex;align-items:center;gap:6px}.tp-club img{width:18px;height:18px;object-fit:contain}
.tp-rank{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 3px;border-radius:5px;background:var(--accent);color:var(--on-accent);font-size:11px;font-weight:800;flex:none}.tp-rank.opp{background:var(--raised);color:var(--text2);border:1px solid var(--line)}
.tp-game{border-top:1px solid var(--line)}.lg-day+.tp-game{border-top:0}.tp-game .lg-fx{border-top:0}
.tp-fx{grid-template-columns:88px minmax(0,1fr) 64px minmax(0,1fr) auto}.tp-fx .lg-team>span:not(.tp-rank){min-width:0;overflow-wrap:break-word}.tp-top{font-weight:700}.tp-temp{flex:none;font-size:13px}
.tp-clash>.tp-fx{background:#e0a80014;border-radius:8px}.tp-clash .s{background:#e0a80040}.tp-lg{display:block;font-size:11px;color:var(--text3)}.tp-live{color:var(--critical,#cf222e);font-size:12px}
.tp-acts{display:flex;gap:6px;justify-content:flex-end;grid-column:5;grid-row:1/span 2}.tp-fx[data-row]{cursor:pointer;row-gap:2px}.tp-fx[data-row]:hover{background:var(--raised);border-radius:8px}.tp-f{font-size:12px;line-height:1.2}.tp-mt{max-width:560px;margin:6px auto 0}.tp-tally{text-align:center}.tp-key{display:flex;flex-wrap:wrap;gap:6px 18px;margin:0 0 12px;padding:8px 12px;background:var(--raised);border-radius:10px;font-size:12.5px;color:var(--text2)}.tp-key>span{display:inline-block;line-height:1.6}.tp-key>span>:first-child{white-space:nowrap;margin-right:5px}.tp-key b{color:var(--text)}.tp-key b.tp-live{color:var(--critical,#cf222e)}.tp-key b.lg-star{color:#e0a800}.tp-key .wl i{margin-right:1px}.tp-key-clash{background:#e0a80014;border:1px solid #e0a80055;border-radius:6px;padding:0 6px;color:var(--text)}.tp-badges{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}.tp-badges .badge{margin:0}.tp-prob{display:grid;grid-template-columns:170px minmax(0,1fr);gap:12px;align-items:center;padding:6px 0}.tp-src{font-weight:700;font-size:13px;display:flex;flex-direction:column;line-height:1.25}.tp-src .muted{font-weight:400}.tp-pbar{display:flex;gap:3px;height:26px}.tp-pbar i{font-style:normal;display:flex;align-items:center;justify-content:center;min-width:4px;border-radius:6px;color:#fff;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden}.tp-pbar i.top{font-weight:800;font-size:14px}.tp-pbar i.draw{color:var(--text)}.tp-pbar .home,.tp-pkey .home{background:var(--home)}.tp-pbar .draw,.tp-pkey .draw{background:var(--draw)}.tp-pbar .away,.tp-pkey .away{background:var(--away)}.tp-pkey{display:flex;flex-wrap:wrap;gap:4px 16px;margin:2px 0 6px 182px;font-size:12.5px;color:var(--text2)}.tp-pkey span{display:inline-flex;align-items:center;gap:6px}.tp-pkey i{width:10px;height:10px;border-radius:3px;display:inline-block}.tp-an .an-body{border-top:0;padding-top:0}.tp-an-nums{margin:4px 0 12px}.tp-an .an-xis{gap:12px}.tp-an .an-xi{display:flex;flex-direction:column;gap:6px;border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:var(--surface)}.tp-an .an-xi-head{order:-1;margin:0;font-size:15px}.tp-an .an-xi p{margin:0}.tp-an .an-why{font-size:12px;line-height:1.35}.tp-an .an-key>.muted{display:none}.tp-an .an-keys{display:flex;flex-wrap:wrap;gap:5px;margin-top:4px;font-size:0}.tp-an .an-kp{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;padding:2px 9px;border-radius:999px;background:var(--raised);border:1px solid var(--line)}.tp-an .an-kp .an-imp{color:var(--good);font-weight:700;font-variant-numeric:tabular-nums}.tp-an .an-kp.miss{background:var(--critical-bg);border-color:transparent;color:var(--critical)}.tp-an .an-kp.doubt{background:var(--warning-bg,#fff4d6);border-color:transparent}.tp-an .an-kp .badge{display:none}.tp-an .an-ol{columns:2;column-gap:14px;padding-left:22px}.tp-an .an-ol li{break-inside:avoid}.tp-an h4{margin:12px 0 6px}.tp-an .an-style th,.tp-an .an-style td{padding:5px 8px}.tp-f.l{grid-column:2;justify-self:end}.tp-f.r{grid-column:4;justify-self:start}.tp-f .wl i{margin-right:2px}.tp-btn{border:1px solid var(--line);background:var(--surface);color:var(--text2);border-radius:999px;padding:3px 10px;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.tp-btn:hover:not([disabled]){border-color:var(--accent);color:var(--accent)}.tp-btn[disabled]{opacity:.45;cursor:not-allowed}.tp-slip{border-color:var(--accent);color:var(--accent);font-weight:700}.tp-slip[aria-pressed=true]{background:var(--accent);color:var(--on-accent)}
.tp-detail{background:var(--raised);border-radius:10px;padding:14px 16px;margin:2px 0 10px;display:grid;gap:12px}.tp-detail h4{margin:0 0 6px;font-size:13px}.tp-detail .tp-sec{border-top:2px solid var(--line);padding:16px 0 2px;margin-top:6px}.tp-detail .tp-sec:first-child{border-top:0;padding-top:0;margin-top:0}.tp-detail .tp-sec>h4{display:flex;align-items:center;gap:10px;margin:0 0 12px;font-size:17px;font-weight:800;color:var(--text);letter-spacing:-.01em}.tp-detail .tp-sec>h4::before{content:"";flex:0 0 5px;height:20px;border-radius:3px;background:var(--accent)}.tp-detail .tp-foot{border-top:1px solid var(--line);padding-top:10px;margin:14px 0 0}
.tp-market{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 6px}.tp-market>.muted{min-width:110px}
.tp-leg{display:inline-flex;flex-direction:column;align-items:flex-start;gap:1px;border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:8px;padding:5px 10px;font:inherit;font-size:13px;cursor:pointer;text-align:left}
.tp-leg:hover:not([disabled]){border-color:var(--accent)}.tp-leg[aria-pressed=true]{border-color:var(--accent);background:var(--accent);color:var(--on-accent)}.tp-leg[aria-pressed=true] .muted{color:color-mix(in srgb,var(--on-accent) 80%,transparent)}.tp-leg[disabled]{opacity:.5;cursor:not-allowed}
.tp-sides{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px}.tp-side{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:grid;gap:6px;align-content:start}
.tp-sidehead{display:flex;align-items:center;gap:10px}.tp-sidehead img{width:32px;height:32px;object-fit:contain}.tp-temprow{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.tp-chip{display:inline-block;border-radius:999px;padding:2px 9px;font-size:12px;font-weight:700;background:var(--raised);color:var(--text2)}.tp-chip.hot{background:var(--critical-bg);color:var(--critical)}.tp-chip.cold{background:color-mix(in srgb,var(--accent) 16%,transparent);color:var(--accent)}
.tp-last>div{display:grid;grid-template-columns:52px 16px minmax(0,1fr) 40px 22px;gap:6px;align-items:center;padding:3px 0;border-top:1px solid var(--line);font-size:13px}.tp-last>div:first-child{border-top:0}
.tp-opp{display:flex;align-items:center;gap:6px;min-width:0}.tp-opp img,.tp-opp .lg-noimg{width:16px;height:16px;object-fit:contain;flex:none}.tp-hold{color:var(--warning-text,#9a6700)}
.tp-tally{font-size:13px;margin-bottom:4px}.tp-meet{display:grid;grid-template-columns:200px minmax(0,1fr) 44px minmax(0,1fr);gap:8px;align-items:center;padding:3px 0;border-top:1px solid var(--line);font-size:13px}.tp-meet>:nth-child(2){text-align:right}.tp-meet>b{text-align:center}.tp-meet .w{font-weight:700}
.tp-detail>.tp-sec,.tp-detail>.tp-sec:first-child{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin:0;min-width:0}.tp-detail>.tp-sec>h4{font-size:16px;margin-bottom:10px}.tp-detail>.tp-badges,.tp-detail>.tp-foot{grid-column:1/-1;margin:0}.tp-detail>.tp-foot{border-top:0;padding-top:0}.tp-sec .tp-prob{grid-template-columns:130px minmax(0,1fr)}.tp-sec .tp-pkey{margin-left:142px}.tp-sec .tp-mt{max-width:none}@media(min-width:1000px){.tp-detail{grid-template-columns:repeat(2,minmax(0,1fr));align-items:stretch}.tp-an .an-ol{columns:1}.tp-detail .tp-opp .small{display:none}.tp-detail .tp-last>div{grid-template-columns:54px 14px minmax(0,1fr) 36px 20px}.tp-detail .tp-last>div>:first-child{white-space:nowrap}}
@media(max-width:640px){.lg-fx.tp-fx{grid-template-columns:minmax(0,1fr) 40px minmax(0,1fr);gap:6px;font-size:13px}.tp-fx .lg-when{grid-column:1/-1}.tp-fx .lg-when .tp-lg{display:inline;margin-left:6px}.tp-acts{grid-column:1/-1;grid-row:auto}.tp-an .an-ol{columns:1}.tp-prob{grid-template-columns:1fr;gap:4px}.tp-src{flex-direction:row;gap:6px;align-items:baseline}.tp-pkey{margin-left:0}.tp-f.l{grid-column:1}.tp-f.r{grid-column:3}.tp-fx .lg-team{gap:5px}.tp-fx .lg-team img{width:16px;height:16px}.tp-meet{grid-template-columns:84px minmax(0,1fr) 40px minmax(0,1fr)}.tp-market>.muted{min-width:100%}.tp-opp .small{display:none}.tp-last>div{grid-template-columns:46px 14px minmax(0,1fr) 34px 20px}.tp-podium>.muted{flex-basis:100%}.lg-sport>b{flex-basis:100%}.lg-fx{grid-template-columns:52px minmax(0,1fr) 54px minmax(0,1fr);font-size:13px}.tm-game{grid-template-columns:74px 20px minmax(0,1fr) auto;font-size:13px}.lg-news{grid-template-columns:72px 1fr}.lg-news img{width:72px;height:40px}}
`;
