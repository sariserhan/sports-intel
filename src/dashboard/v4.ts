import { readFileSync } from "node:fs";
import { z } from "zod/v4";
import type { Dashboard } from "./data.js";

export const V4_KIND = "data:v4";
export const sources = {
  V6: "production", V5: "comparison", LightGBM: "production", Analyst: "production", "Dixon-Coles": "production", Market: "benchmark",
  V3: "experimental", "V3.1": "experimental", V4: "experimental", "V4-LightGBM": "experimental",
  CatBoost: "experimental", Bayesian: "experimental",
} as const;
const time = z.string().datetime({ offset: true });
const prob = z.number().min(0).max(1);
const chances = z.tuple([prob, prob, prob]).refine(p => Math.abs(p[0] + p[1] + p[2] - 1) < .002);
const both = <T extends z.ZodTypeAny>(side: T) => z.object({ home: side, away: side });
const changes = z.object({ in: z.array(z.string()), dropped: z.array(z.string()) }).nullable();
const impact = z.object({ name: z.string(), impact: z.number(), missing: z.boolean() });
const signals = z.object({ rest: z.number().nullable(), load14: z.number().nullable(), minutes14: z.number().nullable(),
  rotation: z.number().nullable(), tactics: z.number().nullable(), replacement: z.number().nullable(), chemistry: z.number().nullable() });
const point = z.object({ issuedAt: time, confirmed: z.boolean(), probabilities: chances, checkpoints: z.array(z.string()) });
const game = z.object({
  id: z.string().min(1), fixtureKey: z.string(), league: z.string(), kickoff: time, issuedAt: time,
  source: z.literal("V4"), status: z.literal("experimental"), confirmed: z.boolean(), heldBack: z.boolean(),
  teams: z.tuple([z.string(), z.string()]),
  versionIssuedAt: time.optional(),
  probabilities: z.object({ V6: chances.optional(), V5: chances.optional(), V4: chances, LightGBM: chances, Analyst: chances, Market: chances, "Dixon-Coles": chances.optional(),
    V3: chances, "V3.1": chances, "V4-LightGBM": chances, CatBoost: chances, Bayesian: chances }),
  confidence: prob, agreement: z.object({ matching: z.number().int().nonnegative(), total: z.number().int().positive() }),
  history: z.array(point), lineupChanges: both(changes).nullable(), playerImpact: both(z.array(impact)).nullable(),
  signals: both(signals).nullable(),
}).refine(g => g.agreement.matching <= g.agreement.total && g.confidence === Math.max(...g.probabilities.V4)
  && Date.parse(g.issuedAt) < Date.parse(g.kickoff) && g.history.every(h => Date.parse(h.issuedAt) <= Date.parse(g.issuedAt)));
const metric = z.object({ n: z.number().int().positive(), acc: prob, loss: z.number().nonnegative(), brier: z.number().nonnegative(),
  streak: z.string(), bins: z.array(z.tuple([prob, prob]).nullable()) });
const metrics = z.record(z.string(), metric);
const envelope = z.object({ version: z.literal(1), generatedAt: time, games: z.array(z.unknown()),
  performance: z.record(z.string(), z.object({ start: z.string(), end: z.string(), models: metrics, markets: metrics, timings: metrics, errors: metrics })),
  correlatedLeagues: z.array(z.tuple([z.string(), z.string()])) });

/** The contract for the standalone JSON part, including the no-forecast envelope. */
export const publishedSchema = envelope.extend({
  generatedAt: time.nullable(), builtAt: time, games: z.array(game),
  outcomes: z.tuple([z.literal("home"), z.literal("draw"), z.literal("away")]),
  sources: z.object(Object.fromEntries(Object.entries(sources).map(([key, status]) => [key, z.literal(status)]))),
});

export type V4Game = z.infer<typeof game>;
export type V4Data = { comparison?: string; byId: Map<string, V4Game>; byKey: Map<string, V4Game>; payload: Omit<z.infer<typeof envelope>, "games"> & { games: V4Game[] } };

export function prepareV4(raw: unknown, data: Pick<Dashboard, "predictions" | "loadedAt">): V4Data | null {
  const parsed = envelope.safeParse(raw);
  if (!parsed.success) return null;
  const payload = parsed.data;
  const at = Date.parse(payload.generatedAt);
  if (at > +data.loadedAt || +data.loadedAt - at > 6 * 3600_000) return null;
  const matches = new Map(data.predictions.map(m => [m.key, m]));
  const byId = new Map<string, V4Game>(), byKey = new Map<string, V4Game>();
  for (const item of payload.games) {
    const found = game.safeParse(item);
    if (!found.success) continue;
    const g = found.data, match = matches.get(g.fixtureKey);
    if (match?.kickoff?.getTime() !== Date.parse(g.kickoff) || match.code !== g.league || Date.parse(g.issuedAt) > at) continue;
    if (match.kickoff > data.loadedAt && +data.loadedAt - Date.parse(g.issuedAt) > 6 * 3600_000) continue;
    if (byId.has(g.id) || byKey.has(g.fixtureKey)) return null;
    byId.set(g.id, g);
    byKey.set(g.fixtureKey, g);
  }
  return { byId, byKey, payload: { ...payload, games: [...byId.values()] } };
}

export function loadV4(data: Dashboard): V4Data | null {
  try {
    return prepareV4(JSON.parse(readFileSync("research/out/v4-site.json", "utf8")), data);
  } catch { return null; }
}

export function v4For(v4: V4Data | null, id: string, kickoff: string) {
  const g = v4?.byId.get(id);
  return g && Date.parse(g.kickoff) === Date.parse(kickoff) ? g : undefined;
}

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const pct = (n: number) => (100*n).toFixed(1) + "%";
const choice = (g: V4Game) => ["Home", "Draw", "Away"][g.probabilities.V4.indexOf(g.confidence)];

export function v4Summary(g?: V4Game) {
  if(g?.probabilities.V6 && g.probabilities.V5) {
    return (["V6","V5","V4"] as const).map(k=>{
      const p=g.probabilities[k]!, best=Math.max(...p);
      return `<div class="small v4-summary" data-source="${k}" data-game-id="${esc(g.id)}"><b>${k==="V6"?"V6 · Main":k==="V5"?"V5 core":k}</b> · ${["Home","Draw","Away"][p.indexOf(best)]} ${pct(best)}</div>`;
    }).join("");
  }
  return g ? `<div class="small v4-summary" data-source="V4" data-game-id="${esc(g.id)}"><b>V4</b> · ${choice(g)} ${pct(g.confidence)} · ${g.agreement.matching}/${g.agreement.total} models agree</div>` : "";
}

export function v4Details(g?: V4Game, inline = false) {
  if (!g) return "";
  const rows = g.history.map(h => `<li>${new Date(h.issuedAt).toISOString().slice(0,16).replace("T"," ")} UTC · ${h.confirmed ? "Confirmed" : "Expected"} · ${h.probabilities.map(pct).join(" / ")}</li>`).join("");
  const body = `<p class="small">Home / draw / away</p><ol class="small">${rows}</ol>
    ${(["home","away"] as const).map(side => {
      const xi = g.lineupChanges?.[side];
      if (!xi) return "";
      return `<p class="small">${side === "home" ? "Home" : "Away"} · In ${esc(xi.in.join(", ") || "—")} · Out ${esc(xi.dropped.join(", ") || "—")}</p>`;
    }).join("")}`;
  return inline ? `<h4>V4 forecast history</h4>${body}` : `<details class="v4-history"><summary>V4 forecast history</summary>${body}</details>`;
}

export function v4Analyst(g?: V4Game) {
  if (!g) return "";
  return `<div class="card">${v4Summary(g)}${(["home","away"] as const).map(side => {
    const x = g.signals?.[side];
    const facts = [x?.rest != null && `${x.rest.toFixed(1)} days’ rest`, x?.load14 != null && `${x.load14} games in 14 days`,
      x?.minutes14 != null && `${Math.round(x.minutes14)} minutes per starter in 14 days`,
      x?.rotation != null && `${x.rotation} changes from last XI`, x?.tactics != null && `${pct(x.tactics)} of recent formations differed from the last`,
      x?.replacement != null && `replacement rating change ${x.replacement.toFixed(2)}`].filter(Boolean);
    const players = g.playerImpact?.[side].map(p => `${esc(p.name)} ${p.impact.toFixed(2)}${p.missing ? " (missing)" : ""}`);
    return `<p class="small"><b>${side === "home" ? "Home" : "Away"}</b> · ${facts.join(" · ") || "No workload data"}${players?.length ? `<br>Player impact (goals per game) · ${players.join(", ")}` : ""}</p>`;
  }).join("")}${v4Details(g, true)}</div>`;
}

export function renderPerformance(v4: V4Data | null) {
  const entries = Object.entries(v4?.payload.performance ?? {});
  if (!entries.length) return v4?.comparison ?? '<p class="empty">Waiting for verified model results.</p>';
  const table = (label: string, results: z.infer<typeof metrics>, tag?: string) => !Object.keys(results).length ? "" :
    `<h3>${label}</h3><div class="scroll"><table><thead><tr><th>Source or group</th><th>Games</th><th>Accuracy</th><th>Log loss</th><th>Brier</th><th>Streak</th></tr></thead><tbody>${Object.entries(results).sort((a,b) => a[1].loss-b[1].loss).map(([key,r]) =>
      `<tr><td>${esc(key)} · ${tag ?? (key==="V4"?"comparison":sources[key as keyof typeof sources] ?? "comparison")}</td><td>${r.n}</td><td>${pct(r.acc)}</td><td>${r.loss.toFixed(4)}</td><td>${r.brier.toFixed(4)}</td><td>${esc(r.streak)}</td></tr>`).join("")}</tbody></table></div>`;
  return (v4?.comparison ?? "") + `<p class="intro">Forward results on settled games with V4 coverage. Lower log loss and Brier scores are better. W and L count consecutive hits and misses. These longer records include games from before V6 launched.</p>` +
    entries.map(([name, group]) => `<details class="card"${name === "All leagues" ? " open" : ""}><summary>${esc(name)} · ${esc(group.start)} – ${esc(group.end)}</summary>
      ${table("Model comparison",group.models)}
      ${group.models.V4 ? `<h3>V4 calibration</h3><p class="small">Predicted → observed win rate</p><p>${group.models.V4.bins.map(b => b ? `${pct(b[0])} → ${pct(b[1])}` : "").filter(Boolean).join(" · ")}</p>` : ""}
      ${table("Forecast timing",group.timings,"V4")}${table("Goal markets",group.markets,"V3.1 experimental")}${table("Selection checks",group.errors,"V4")}</details>`).join("");
}
