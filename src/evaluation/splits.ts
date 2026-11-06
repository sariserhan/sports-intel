/**
 * Date-based evaluation windows. Rules live in docs/POINT_IN_TIME.md.
 *
 * Splits are by calendar, never random: a random split lets a model learn from
 * the future of the matches it is tested on.
 */
export type EvaluationWindow = {
  /** Training may use results available up to and including this instant. */
  trainThrough: string;
  /** Matches on or after this date are predicted. */
  testFrom: string;
  /** Matches before this date are predicted. */
  testUntil: string;
};

/** Everything from this date is held back from model selection until M3 reports. */
export const FINAL_HOLDOUT_FROM = "2025-07-01";

const DAY_MS = 86_400_000;

function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Walk-forward windows. `gapDays` separates training from testing so a result
 * just before the test window cannot leak through the two-day availability rule.
 */
export function walkForwardWindows(input: { firstTestDate: string; lastTestDate: string; stepDays: number; gapDays?: number }): EvaluationWindow[] {
  const { firstTestDate, lastTestDate, stepDays, gapDays = 2 } = input;
  if (stepDays <= 0) throw new Error("stepDays must be positive.");
  if (gapDays < 2) throw new Error("gapDays must be at least the two-day result availability rule.");

  const windows: EvaluationWindow[] = [];
  for (let testFrom = firstTestDate; testFrom <= lastTestDate; testFrom = addDays(testFrom, stepDays)) {
    const end = addDays(testFrom, stepDays);
    windows.push({
      trainThrough: `${addDays(testFrom, -gapDays)}T00:00:00Z`,
      testFrom,
      testUntil: end > addDays(lastTestDate, 1) ? addDays(lastTestDate, 1) : end,
    });
  }
  return windows;
}

/** Stops selection work touching the final holdout by accident. */
export function assertNoHoldout(window: EvaluationWindow) {
  if (window.testUntil > FINAL_HOLDOUT_FROM) {
    throw new Error(`Window reaching ${window.testUntil} touches the final holdout from ${FINAL_HOLDOUT_FROM}.`);
  }
}
