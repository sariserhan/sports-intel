import { readFileSync } from "node:fs";
import { z } from "zod/v4";
import { privateCache } from "../db/transfer-cache.js";
import type { Dashboard } from "./data.js";
import type { V4Data } from "./v4.js";

const time = z.iso.datetime({offset:true});
const p = z.number().min(0).max(1);
const triple = z.tuple([p,p,p]).refine(a => Math.abs(a[0]+a[1]+a[2]-1)<.00001);
const game = z.object({key:z.string(), id:z.string(), league:z.string(), kickoff:time,
  issued:time, v4Issued:time, V5:triple, V6:triple});
type Game = z.infer<typeof game>;
const archive = () => privateCache<Game[]>("published-soccer-v6");

export function applyVersions(v4: V4Data, now: Date, previous: unknown, fresh: unknown) {
  const kept = new Map<string,Game>();
  for (const [raw,upcoming] of [[previous,false],[fresh,true]] as const) {
    const parsed = z.array(game).safeParse(raw);
    if (!parsed.success || new Set(parsed.data.map(g=>g.key)).size!==parsed.data.length) continue;
    for (const g of parsed.data) {
      const peer = v4.byKey.get(g.key);
      const issued = Date.parse(g.issued), kickoff = Date.parse(g.kickoff);
      if (!peer || peer.id!==g.id || peer.league!==g.league || Date.parse(peer.kickoff)!==kickoff ||
          peer.issuedAt!==g.v4Issued || issued<Date.parse(g.v4Issued) || issued>=kickoff || issued>+now ||
          (upcoming && kickoff<=+now) || (kickoff>+now && +now-issued>6*3600000)) continue;
      peer.probabilities.V6=g.V6;
      peer.probabilities.V5=g.V5;
      peer.versionIssuedAt=g.issued;
      kept.set(g.key,g);
    }
  }
  return [...kept.values()];
}

export function loadVersions(v4: V4Data | null, data: Dashboard) {
  if (!v4) return () => {};
  let raw: unknown=[];
  try { raw=JSON.parse(readFileSync("research/out/v6/ready.json","utf8")); }
  catch { console.warn("No fresh V6 file. Using named fallback forecasts."); }
  const old=archive().read() ?? [];
  const games=applyVersions(v4,data.loadedAt,old,raw);
  v4.payload.generatedAt=new Date(Math.max(Date.parse(v4.payload.generatedAt),...games.map(g=>Date.parse(g.issued)))).toISOString();
  v4.comparison = comparison(v4,data);
  return (publishedAt:string) => {
    const records=new Map(old.map(g=>[g.key,g]));
    for (const g of games) if (Date.parse(publishedAt)<Date.parse(g.kickoff)) records.set(g.key,g);
    archive().write([...records.values()].filter(g=>Date.parse(g.kickoff)>+data.loadedAt-120*86400000));
  };
}

const models = ["V6", "V5", "V4", "V3.1", "V3", "Bayesian", "CatBoost", "V4-LightGBM",
  "LightGBM", "Dixon-Coles", "Elo", "Analyst", "Market"] as const;

export function comparison(v4: V4Data, data: Pick<Dashboard, "predictions">) {
  const rows = data.predictions.flatMap(m => {
    const g = v4.byKey.get(m.key);
    if (!g || !m.outcome) return [];
    const y = ["home", "draw", "away"].indexOf(m.outcome);
    const elo = m.elo && triple.safeParse([m.elo.home, m.elo.draw, m.elo.away]);
    return y < 0 ? [] : [{ y, p: { ...g.probabilities, Elo: elo?.success ? elo.data : undefined } }];
  });
  const percent = (hits: number, n: number) => (100 * hits / n).toFixed(1) + "%";
  const body = models.map(name => {
    let n = 0, right = 0, loss = 0, brier = 0, shared = 0, paired = 0, main = 0;
    for (const {p, y} of rows) {
      const a = p[name];
      if (!a) continue;
      const hit = Number(a.indexOf(Math.max(...a)) === y);
      n++;
      right += hit;
      loss -= Math.log(Math.max(a[y]!, 1e-12));
      brier += a.reduce((sum, v, i) => sum + (v - Number(y === i)) ** 2, 0);
      if (p.V6) {
        shared++;
        paired += hit;
        main += Number(p.V6.indexOf(Math.max(...p.V6)) === y);
      }
    }
    const label = name === "V6" ? "V6 · Main" : name === "V5" ? "V5 core" : name === "Market" ? "Market benchmark" : name;
    const scores = n ? `<td>${percent(right,n)}</td><td>${(loss/n).toFixed(4)}</td><td>${(brier/n).toFixed(4)}</td>` :
      '<td colspan="3">Awaiting results</td>';
    const pair = name === "V6" ? '<td colspan="3">Reference</td>' : shared ?
      `<td>${shared}</td><td>${percent(paired,shared)}</td><td>${percent(main,shared)}</td>` :
      '<td colspan="3">No shared results</td>';
    return `<tr><th scope="row">${label}</th><td>${n}</td>${scores}${pair}</tr>`;
  }).join("");
  return `<section class="card"><h2>Soccer model comparison</h2>
    <p>V6 is our main forecast. V5 core excludes market prices. Each record covers completed games in the V4 archive where that source issued a forecast. Lower log loss and Brier scores are better.</p>
    <p>The last three columns compare each source with V6 on exactly the same matches.</p>
    <div class="scroll"><table><thead><tr><th>Model</th><th>Games</th><th>Accuracy</th><th>Log loss</th><th>Brier</th><th>Shared games</th><th>Model accuracy</th><th>V6 accuracy</th></tr></thead><tbody>${body}</tbody></table></div></section>`;
}
