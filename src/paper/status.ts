import type { Sql } from "postgres";

import { PROTOCOL_V1 } from "./protocol.js";

/** While set, no new decisions are made. Existing bets still settle. Clearing it needs a recorded decision. */
export const OPERATIONAL_PAUSE: string | null =
  "M5.1 audit: stated expected value and underdog concentration look implausible, so new decisions stop until the audit reports. The registered rules are unchanged.";

export async function applyOperationalPause(sql: Sql, reason: string | null = OPERATIONAL_PAUSE) {
  if (!reason) return { paused: false };
  const [state] = await sql<{ paused: boolean }[]>`select paper_study_is_paused(${PROTOCOL_V1.study}) as paused`;
  if (!state?.paused) await sql`insert into paper_study_status (study_id, status, reason) values (${PROTOCOL_V1.study}, 'paused', ${reason})`;
  return { paused: true };
}
