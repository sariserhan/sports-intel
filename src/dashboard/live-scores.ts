/**
 * Live scores on the saved page. The page is built a few times a day, so a game that ends between
 * builds shows no result until the next one. While the page is open, this checks every 15 minutes,
 * every minute while one of its games is in play (and at once on opening) for each game on it that has kicked off and has no result yet: LeagueCred's
 * /admin/sports-intel/scores reads ESPN's public scoreboards, one per league and day, and the page
 * fills in the score and settles each open leg and slip by the same rules as the daily run.
 *
 * Nothing is stored: what it shows is marked "just in" until the next run records the result. Only
 * the elements the server marks with data-live are touched:
 *   data-live="sport|league|espn id|kickoff"   the game (an empty id matches by the teams in data-teams)
 *   data-kind="result"                          a Predictions Result cell, replaced with the score
 *   data-leg="market|side|line"                 an open leg, settled; [data-live-out] gets the score
 *   [data-leg-out]                              a leg's result badge, if it has one
 *   data-ticket / [data-ticket-out]             a slip and its badge, from its legs' data-state
 */

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

/** The frozen model's openfootball codes as ESPN's. */
export const ESPN_CODE: Record<string, string> = {
  "en.1": "eng.1", "es.1": "esp.1", "it.1": "ita.1", "de.1": "ger.1", "fr.1": "fra.1",
  "tr.1": "tur.1", "nl.1": "ned.1", "pt.1": "por.1", "gr.1": "gre.1", "sco.1": "sco.1",
};
/** ESPN's sport for an American league code. */
export const US_SPORT: Record<string, string> = {
  nba: "basketball", wnba: "basketball", "mens-college-basketball": "basketball", "womens-college-basketball": "basketball",
  nhl: "hockey", nfl: "football", "college-football": "football", cfl: "football", ufl: "football", mlb: "baseball",
};

/** A leg's market, side and line for settling, and its result so far. */
export const legAttrs = (m: string, s: string, l: number | null | undefined, result?: string | null) =>
  ` data-leg="${e(`${m}|${s}|${l ?? ""}`)}"${result ? ` data-state="${e(result)}"` : ""}`;

/** The data-live attributes for a game still waiting for its result; empty when there is nothing to look up. */
export function liveAttrs(sport: string, league: string, id: string | null, kickoff: Date | string | null | undefined, teams?: [string, string]) {
  if (!kickoff || !league || !sport) return "";
  const at = new Date(kickoff);
  if (Number.isNaN(at.getTime()) || (!id && !teams)) return "";
  return ` data-live="${e(`${sport}|${league}|${id ?? ""}|${at.toISOString()}`)}"${teams ? ` data-teams="${e(teams.join("|"))}"` : ""}`;
}

export const LIVE_SCORES_STYLE = `
.lv{font-size:11px;font-weight:700;padding:1px 6px;border-radius:999px;background:var(--surface2,#eef);color:var(--text2)}
.lv.on{background:var(--critical);color:#fff}.lv-new{font-size:11px;color:var(--text3)}
.lv-pop{display:inline-block;animation:lv-pop 1.2s ease-out 2}
.lv-drop{display:inline-block;animation:lv-drop 1.2s ease-out 2}
.lv-goal{display:inline-block;margin:0 6px;padding:2px 9px;border-radius:999px;background:var(--good,#1a7f37);color:#fff;font-size:12px;font-weight:800;letter-spacing:.04em;box-shadow:0 1px 6px rgba(0,0,0,.2);animation:lv-goal 8s ease forwards}
.lv-goal.off{background:var(--critical,#c62828);animation-name:lv-nogoal}
.lv-goal.off s{text-decoration-thickness:2px}
@keyframes lv-pop{0%{transform:scale(1)}20%{transform:scale(1.5);color:var(--good,#1a7f37)}100%{transform:scale(1)}}
@keyframes lv-drop{0%{transform:scale(1)}20%{transform:scale(1.4);color:var(--critical,#c62828)}100%{transform:scale(1)}}
@keyframes lv-goal{0%{opacity:0;transform:scale(.6)}5%{opacity:1;transform:scale(1.15)}9%{transform:scale(1)}20%,40%,60%{filter:brightness(1.35)}30%,50%,70%{filter:none}92%{opacity:1}100%{opacity:0}}
@keyframes lv-nogoal{0%{opacity:0;transform:scale(.6)}5%{opacity:1;transform:scale(1.1)}8%{transform:none}14%,18%,22%{transform:translateX(-4px)}16%,20%{transform:translateX(4px)}24%{transform:none}92%{opacity:1}100%{opacity:0}}
@media (prefers-reduced-motion:reduce){.lv-pop,.lv-drop,.lv-goal{animation:none}}
`;

// Settlement mirrors settleLeg in bettors.ts (tested together in tests/unit/live-scores.test.ts).
export const LIVE_SCORES_SCRIPT = String.raw`
{const main=document.querySelector("main[data-scores]");const action=main&&main.dataset.scores;
if(action){
// Every 15 minutes, or every minute while a game on the page is in play (ESPN says so, or it kicked
// off in the last 3 hours with no result yet). Past 30 scoreboards the check rotates through them.
const EVERY=15*60e3,FAST=60e3,PLAYING=3*3600e3,MAX_BOARDS=30,LOOK_BACK=48*3600e3;let last=0,busy=false,inPlay=false,turn=0;
const ET=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"});
const etDay=(t)=>ET.format(new Date(t)).replace(/-/g,"");
const esc=(v)=>String(v??"").replace(/[&<>"']/g,(m)=>"&#"+m.charCodeAt(0)+";");
const SAME={saint:"st",state:"st",la:"los angeles",hamburger:"hamburg",koln:"cologne",internazionale:"inter",rennais:"rennes"};
const DROP=new Set(["fc","cf","afc","sc","the","of","university","u","club","de"]);
const tokens=(n)=>new Set(n.normalize("NFKD").replace(/[̀-ͯ]/g,"").toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9 ]+/g," ").split(/\s+/).filter(Boolean).flatMap((w)=>(SAME[w]??w).split(" ")).filter((w)=>!DROP.has(w)));
const same=(a,b)=>{const x=tokens(a),y=tokens(b);if(!x.size||!y.size)return 0;let n=0;for(const w of x)if(y.has(w))n++;return n/Math.min(x.size,y.size)};
/*settle*/function settleLeg(m,s,l,hs,as,finish,sport){const level90=finish==="AET"||finish==="FT-Pens";
  if(m==="winner"){if(s==="draw")return level90||hs===as?1:0;if(level90)return 0;if(hs===as)return sport==="football"?null:0;return (hs>as)===(s==="home")?1:0}
  if(m==="double_chance"){if(level90||hs===as)return 1;return (hs>as)===(s==="home")?1:0}
  if(m==="handicap"){const d=(s==="home"?hs-as:as-hs)+(l??0);return d===0?null:d>0?1:0}
  if(m==="total"){if(level90)return null;const d=hs+as-(l??0);return d===0?null:(d>0)===(s==="over")?1:0}
  if(m==="btts")return (hs>0&&as>0)===(s==="yes")?1:0;
  return void 0}/*end*/
const waiting=()=>[...document.querySelectorAll("[data-live]")].filter((el)=>!el.dataset.final).map((el)=>{const [sport,league,id,kick]=el.dataset.live.split("|");return {el,sport,league,id,at:Date.parse(kick),back:Number(el.dataset.back)*3600e3||LOOK_BACK}});
// A followed slip's leg (data-back, in hours) is looked up further back than the page's own games.
const started=(list)=>list.filter((g)=>g.at<=Date.now()+5*60e3&&g.at>=Date.now()-g.back);
const find=(g,events)=>{if(g.id)return events.find((x)=>x.id===g.id)||null;const t=(g.el.dataset.teams||"").split("|");if(t.length!==2)return null;
  const hits=events.filter((x)=>Math.abs(Date.parse(x.kickoff)-g.at)<=3*3600e3&&Math.min(same(t[0],x.home),same(t[1],x.away))>=0.6);return hits.length===1?hits[0]:null};
const BADGE={won:["good","✓ Won"],lost:["critical","✕ Lost"],void:["neutral","Void"],live:["warning","In play"]};
const NOTE="From ESPN just now: the next run records it.";
function show(g,ev){const score=ev.hs+"-"+ev.as,tag=ev.done?(ev.detail||"FT"):(ev.detail||"live"),el=g.el,before=el.dataset.score;el.dataset.score=score;
  if(el.dataset.kind==="result"){el.innerHTML="<b>"+esc(score)+"</b> <span class=\"lv"+(ev.done?"":" on")+"\">"+esc(tag)+"</span>"+(ev.done?" <span class=\"lv-new\" title=\""+NOTE+"\">just in</span>":"");scored(el,before,ev,g.sport);if(ev.done)el.dataset.final="1";return}
  const out=el.querySelector("[data-live-out]");if(out){out.innerHTML=" · <b>"+esc(score)+"</b> <span class=\"lv"+(ev.done?"":" on")+"\">"+esc(tag)+"</span>";scored(out,before,ev,g.sport)}
  let st="live";
  if(ev.done){const [m,s,l]=(el.dataset.leg||"").split("|");const r=settleLeg(m,s,l===""?null:Number(l),ev.hs,ev.as,ev.detail,g.sport);if(r===void 0)return;st=r===null?"void":r?"won":"lost";el.dataset.final="1"}
  el.dataset.state=st;
  if(el.classList.contains("bt-leg")&&st!=="live"){el.classList.remove("todo");el.classList.add(st);const mark=el.querySelector(".bt-mark");if(mark)mark.textContent=st==="won"?"✓":st==="lost"?"✕":"–"}
  const badge=el.querySelector("[data-leg-out]");if(badge){badge.className="badge "+BADGE[st][0];badge.textContent=BADGE[st][1];badge.title=st==="live"?"":NOTE}}
// A score that went up since the last check, while the page is open: the score pops and a banner
// (GOAL in football and hockey) shows for 8 seconds on the scorer's side of the score: before it for the
// home side, after it for the away side. A score that went down (VAR, offside, a correction) gets a red
// NO GOAL banner, GOAL struck through. Basketball scores move every minute, so they only pop.
/*scored*/function scored(box,before,ev,sport){if(!before)return;const [h,a]=before.split("-").map(Number);
  const up=ev.hs>h||ev.as>a,down=ev.hs<h||ev.as<a;if(!up&&!down)return;
  const b=box.querySelector("b"),pop=up?"lv-pop":"lv-drop";if(b)b.classList.add(pop);
  const done=[];if(sport!=="basketball"){
  const word=sport==="soccer"||sport==="hockey"?"GOAL":sport==="baseball"?"RUN":"SCORE";
  for(const [side,hit] of [["home",up?ev.hs>h:ev.hs<h],["away",up?ev.as>a:ev.as<a]]){if(!hit)continue;
    const flag=document.createElement("span");flag.className="lv-goal"+(up?"":" off");flag.setAttribute("role","status");
    const who=side==="home"?ev.home:ev.away;
    if(up)flag.textContent=word+"! "+who;else flag.innerHTML="NO <s>"+esc(word)+"</s> "+esc(who);
    if(b&&side==="home")b.before(flag);else (b||box).after(flag);done.push(flag)}}
  setTimeout(()=>{for(const f of done)f.remove();if(b)b.classList.remove(pop)},8000)}/*end*/
function tickets(){for(const t of document.querySelectorAll("[data-ticket]")){const legs=[...t.querySelectorAll("[data-leg]")];if(!legs.some((l)=>(l.dataset.final&&!l.dataset.kept)||l.dataset.state==="live"))continue;
  const states=legs.map((l)=>l.dataset.state||"");const out=t.querySelector("[data-ticket-out]");if(!out)continue;
  if(states.includes("lost")){out.className="badge critical";out.textContent="✕ Lost · just in";out.title=NOTE}
  else if(states.every((s)=>s==="won"||s==="void")){out.className="badge good";out.textContent="✓ Won · just in";out.title=NOTE}
  else if(states.includes("live")){out.className="badge warning";out.textContent="In play"}}}
async function check(){const list=started(waiting());if(!list.length||busy)return;busy=true;last=Date.now();
  const boards=new Map();for(const g of list){const date=etDay(g.at);boards.set(g.sport+"/"+g.league+"/"+date,{sport:g.sport,league:g.league,date})}
  const ask=rotate([...boards.values()]);let live=list.some((g)=>g.at>=Date.now()-PLAYING);
  try{const r=await fetch(action,{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",body:JSON.stringify({boards:ask})});
    if(!r.ok)return;const data=await r.json();
    for(const g of list){const events=data.boards&&data.boards[g.sport+"/"+g.league+"/"+etDay(g.at)];if(!events)continue;const ev=find(g,events);if(ev&&ev.state==="in")live=true;if(ev&&ev.hs!==null&&ev.state!=="pre")show(g,ev)}
    tickets()}catch{}finally{busy=false;inPlay=live&&started(waiting()).length>0}}
// The next 30 scoreboards from where the last check stopped, so none is left out when there are more.
/*rotate*/function rotate(all){if(all.length<=MAX_BOARDS){turn=0;return all}const start=turn%all.length;turn=start+MAX_BOARDS;return [...all,...all].slice(start,start+MAX_BOARDS)}/*end*/
setTimeout(check,1500);
// Drawn later (the Following tab): look its games up now rather than at the next quarter hour.
addEventListener("live-scores:check",()=>setTimeout(check,50));
const due=()=>Date.now()-last>=(inPlay?FAST:EVERY)-1e3;
setInterval(()=>{if(!document.hidden&&due())check()},FAST);
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&due())check()});}}
`;
