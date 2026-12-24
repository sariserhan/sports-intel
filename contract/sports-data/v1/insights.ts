import { SITE } from "./leagues-parse";
import { readSharedJson } from "./scores";

export const scoreboardBase = (sport: string, league: string) =>
  `${SITE}/${sport}/${encodeURIComponent(league)}/scoreboard`;

export function basketballStatistics(code: string, id: string) {
  return readSharedJson(`${SITE}/basketball/${encodeURIComponent(code)}/teams/${encodeURIComponent(id)}/statistics`, fetch);
}

export function injuries(sport: string, league: string) {
  return readSharedJson(`${SITE}/${sport}/${encodeURIComponent(league)}/injuries`, fetch);
}
