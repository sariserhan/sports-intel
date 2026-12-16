import { flagOf } from "./flags.js";
import { COMPETITIONS } from "./weekly.js";
import type { Board } from "./builder.js";

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
export type Resting = NonNullable<Board["resting"]>;
const restDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/**
 * The football leagues with no game this week, greyed under a tab's league chips (Predictions, Analyst),
 * leaving out any the tab has games for. Build a slip draws the same line in the browser (drawRest).
 */
export function restingLine(resting: Resting | undefined, shown: ReadonlySet<string>): string {
  const rest = (resting ?? []).filter((r) => !shown.has(r.competition)).sort((a, b) => (COMPETITIONS[a.competition] ?? a.competition).localeCompare(COMPETITIONS[b.competition] ?? b.competition));
  if (!rest.length) return "";
  const pill = (r: Resting[number]) => {
    const name = COMPETITIONS[r.competition] ?? r.competition; const f = flagOf(r.competition);
    const tip = `${name}: last game ${restDate(r.last)}; ${r.next ? `next game ${restDate(r.next)}` : "ESPN lists no next game yet"}`;
    return `<span class="bs-rest-x" data-tip="${e(tip)}">${f ? `<span class="flag" aria-hidden="true">${f}</span> ` : ""}${e(name)} <b>${r.next ? `back ${e(restDate(r.next))}` : "no date yet"}</b></span>`;
  };
  return `<div class="bs-rest muted small" role="group" aria-label="Leagues not playing this week" tabindex="0"><span>Not playing this week:</span>${rest.map(pill).join("")}</div>`;
}

