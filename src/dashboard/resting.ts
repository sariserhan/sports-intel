import { flagOf } from "./flags.js";
import { COMPETITIONS } from "./weekly.js";
import type { Board } from "./builder.js";

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
export type Resting = NonNullable<Board["resting"]>;
/** ScoreVane's address for a league, from its name (as ScoreVane's catalog does): "Süper Lig" is "super-lig". */
export const slugify = (name: string) => name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const restDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/**
 * The football leagues with no game this week, greyed under a tab's league chips (Predictions, Analyst),
 * leaving out any the tab has games for. Build a slip draws the same line in the browser (drawRest). With
 * leagues (ScoreVane's "/leagues/"), each league links to its "when does it return" page there.
 */
export function restingLine(resting: Resting | undefined, shown: ReadonlySet<string>, leagues: string | null = null): string {
  const rest = (resting ?? []).filter((r) => !shown.has(r.competition)).sort((a, b) => (COMPETITIONS[a.competition] ?? a.competition).localeCompare(COMPETITIONS[b.competition] ?? b.competition));
  if (!rest.length) return "";
  const pill = (r: Resting[number]) => {
    const name = COMPETITIONS[r.competition] ?? r.competition; const f = flagOf(r.competition);
    const tip = `${name}: last game ${restDate(r.last)}; ${r.next ? `next game ${restDate(r.next)}` : "ESPN lists no next game yet"}`;
    const inner = `${f ? `<span class="flag" aria-hidden="true">${f}</span> ` : ""}${e(name)} <b>${r.next ? `back ${e(restDate(r.next))}` : "no date yet"}</b>`;
    return leagues ? `<a class="bs-rest-x" href="${e(`${leagues}${slugify(name)}/return`)}" data-tip="${e(tip)}">${inner}</a>` : `<span class="bs-rest-x" data-tip="${e(tip)}">${inner}</span>`;
  };
  return `<div class="bs-rest muted small" role="group" aria-label="Leagues not playing this week" tabindex="0"><span>Not playing this week:</span>${rest.map(pill).join("")}</div>`;
}

