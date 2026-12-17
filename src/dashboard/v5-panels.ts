import type { V5Data } from "./v5.js";
import type { V4Data } from "./v4.js";

const esc = (s: unknown) =>
  String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const pct = (x: number) => (100 * x).toFixed(1) + "%";
const card = (title: string, body: string) =>
  `<div class="card v5"><span class="badge">V5 · experimental</span><h3>${esc(title)}</h3>${body}</div>`;
type Metrics = NonNullable<V5Data["payload"]["performance"]["forward"]["models"]>;
function table(title: string, rows?: Metrics) {
  if (!rows || !Object.keys(rows).length) return "";
  return `<details><summary>${esc(title)}</summary><div class="scroll"><table><thead><tr><th>Group</th><th>Games</th><th>Accuracy</th><th>Log loss</th><th>Brier</th><th>Calibration error</th></tr></thead><tbody>${Object.entries(
    rows,
  )
    .map(
      ([k, r]) =>
        `<tr><td>${esc(k)}</td><td>${r.n}</td><td>${pct(r.accuracy)}</td><td>${r.logLoss.toFixed(4)}</td><td>${r.brier.toFixed(4)}</td><td>${pct(r.ece)}</td></tr>`,
    )
    .join("")}</tbody></table></div></details>`;
}
function performance(v: V5Data) {
  const { forward, replay } = v.payload.performance;
  return card(
    "V5 evidence",
    `<p>${Object.entries(v.payload.coverage)
      .map(([k, n]) => esc(k) + " " + n)
      .join(" · ")}</p>` +
      [forward, replay]
        .map((r, i) => {
          const m = r.models?.V5;
          return (
            `<h4>${i ? "Historical replay · price-free" : "Published and settled"}</h4>` +
            (!m
              ? "<p>No matched outcomes yet.</p>"
              : table("Models", r.models) +
                table("Archived components", r.comparison) +
                Object.entries(r.paired ?? {})
                  .map(([k, t]) => table("Matched against " + k, t))
                  .join("") +
                table("League breakdown", r.leagues) +
                table("Monthly trend", r.trend) +
                table("Reliability bands", r.bands) +
                `<p>Home / draw / away recall · ${m.recall.map((x) => (x === null ? "—" : pct(x))).join(" / ")} · Draw selections ${m.drawPicks ?? "—"}</p><h4>Calibration · expected vs observed</h4>${m.curve.map((c) => `<p><meter min="0" max="1" value="${c.actual}"></meter> ${pct(c.expected)} → ${pct(c.actual)} · ${c.n} games</p>`).join("")}` +
                Object.entries(r.models ?? {})
                  .filter(([k]) => k.startsWith("without_"))
                  .map(
                    ([k, x]) => `<p>Remove ${esc(k.slice(8))} · log loss change ${(x.logLoss - m.logLoss).toFixed(5)}</p>`,
                  )
                  .join(""))
          );
        })
        .join(""),
  );
}

export function panelsV5(v: V5Data, peer?: V4Data | null): Record<string, string> {
  const { games } = v.payload;
  const title = (g: (typeof games)[number]) => esc(g.home) + " – " + esc(g.away);
  const info = (g: (typeof games)[number]) =>
    `Confidence ${pct(g.confidence)} · ${g.reliability} · agreement ${pct(g.agreement)} · spread ${pct(g.uncertainty)} · ${esc(g.warnings.join(", "))}`;
  const predictions = games
    .map((g) => {
      const p = g.probabilities.V5,
        q = peer?.byKey.get(g.fixtureKey)?.probabilities.V4;
      return `<tr><td>${title(g)}<details><summary>Prediction history</summary>${g.history.map((h, i) => `<p>${esc(h.issuedAt)} · ${h.confirmed ? "Confirmed" : "Projected"} · ${h.probabilities.map(pct).join(" / ")} · ${esc(h.reasons.join(", "))} ${i ? " · home Δ " + pct(h.probabilities[0] - g.history[i - 1]!.probabilities[0]) : ""}</p>`).join("")}</details></td>${p.map((x) => `<td>${pct(x)}</td>`).join("")}<td>${q ? q.map(pct).join(" / ") + " · " + (q.indexOf(Math.max(...q)) === p.indexOf(Math.max(...p)) ? "agree" : "disagree") : "Unavailable"}</td></tr>`;
    })
    .join("");
  const picks = games
    .map(
      (g) =>
        `<p><b>${title(g)}</b> · ${g.abstain ? "Abstain" : ["Home", "Draw", "Away"][g.probabilities.V5.indexOf(Math.max(...g.probabilities.V5))]} · ${info(g)}</p>`,
    )
    .join("");
  const analyst = games
    .map((g) => {
      const d = v.details[g.id];
      return `<details><summary>${title(g)}</summary><p>${esc(g.factors.join(" · "))}</p><p>${info(g)}</p><p>${Object.entries(
        d?.signals ?? {},
      )
        .map(([k, x]) => esc(k.replaceAll("_", " ")) + " " + x.toFixed(2))
        .join(" · ")}</p>${Object.entries(d?.playerImpact ?? {})
        .map(
          ([s, ps]) =>
            `<p>${s} · ${ps.map((p) => esc(p.name) + " " + p.impact.toFixed(2) + (p.missing ? " (missing)" : "")).join(", ")}</p>`,
        )
        .join("")}${Object.entries(d?.lineupChanges ?? {})
        .map(([s, c]) => (c ? `<p>${s} · In ${esc(c.in.join(", "))} · Out ${esc(c.dropped.join(", "))}</p>` : ""))
        .join("")}</details>`;
    })
    .join("");
  const offers = games
    .map((g) =>
      v.details[g.id]?.offers
        .map(
          (o) =>
            `<p>${title(g)} · ${o.side} · ${o.book} ${o.price} · ${esc(o.at)} · V5 ${pct(o.probability)} · market ${pct(o.market)} · edge ${pct(o.edge)} · ${info(g)} · ${o.eligible ? "Eligible" : esc(o.reasons.join(", "))}</p>`,
        )
        .join(""),
    )
    .join("");
  return {
    performance: performance(v),
    ...(games.length
      ? {
          predictions: card(
            "Match probabilities",
            `<div class="scroll"><table><thead><tr><th>Fixture</th><th>Home</th><th>Draw</th><th>Away</th><th>V4 · H/D/A</th></tr></thead><tbody>${predictions}</tbody></table></div>`,
          ),
          picks: card("Shadow selections", picks),
          analyst: card("Signals and lineup changes", analyst),
          value: card("Model value · simulated only", offers || "No matched sportsbook quotes."),
          build: card(
            "Slip comparison",
            '<label><input type="checkbox" id="v5-toggle"> Show experimental probabilities alongside the current slip</label><p id="v5-result" aria-live="polite"></p>',
          ),
        }
      : {}),
  };
}

import { readFileSync } from "node:fs";
export function privateBuilder(script: string, v: V5Data) {
  if (!v.payload.games.length) return script;
  const data = {
    games: v.payload.games.map(
      ({ id, competition, teams, league, kickoff, issuedAt, probabilities, confidence, uncertainty, abstain }) => ({
        id,
        competition,
        teams,
        league,
        kickoff,
        issuedAt,
        p: probabilities.V5,
        confidence,
        uncertainty,
        abstain,
      }),
    ),
    correlatedLeagues: v.payload.correlatedLeagues,
  };
  const hook = readFileSync(new URL("./v5-slip.client.js", import.meta.url), "utf8");
  return script.replace(
    "const one = slipBook(picks.map((x) => x.l));",
    (original) => `
    try {
      ${hook}
      const toggle=document.getElementById("v5-toggle"), output=document.getElementById("v5-result");
      if(toggle && output){
        toggle.onchange=drawSlip;
        output.textContent=toggle.checked?v5Estimate(picks,${JSON.stringify(data).replaceAll("<", "\\u003c")},now()):"";
      }
    } catch { /* V5 is optional. */ }
    ${original}`,
  );
}
