import { type Prepared, extractEvents } from "./extract.js";

export type GoldRow = {
  publisher: string;
  headline: string;
  url: string;
  gold: { category: string; certainty: string; teams: string[] } | null;
};

export type Evaluation = {
  headlines: number;
  goldEvents: number;
  extractedHeadlines: number;
  truePositives: number;
  falsePositives: number;
  missed: number;
  precision: number;
  recall: number;
  categoryCorrect: number;
  certaintyCorrect: number;
  teamCorrect: number;
  wrongTeamEvents: number;
  rumoursConfirmed: number;
  examples: { falsePositives: string[]; missed: string[]; wrong: string[] };
};

/**
 * Scores the extractor by headline. Team names are compared by the names the
 * catalogue knows, so a gold "Manchester United" matches however it was written.
 */
export function evaluate(rows: readonly GoldRow[], prepared: Prepared): Evaluation {
  const namesOf = new Map(prepared.teams.map((team) => [team.teamId, team.names.map((name) => name.toLowerCase())]));
  const isTeam = (teamId: string | null, gold: string) => Boolean(teamId && namesOf.get(teamId)?.some((name) => name.includes(gold.toLowerCase())));

  const result: Evaluation = {
    headlines: rows.length, goldEvents: rows.filter((row) => row.gold).length, extractedHeadlines: 0, truePositives: 0, falsePositives: 0, missed: 0,
    precision: 0, recall: 0, categoryCorrect: 0, certaintyCorrect: 0, teamCorrect: 0, wrongTeamEvents: 0, rumoursConfirmed: 0,
    examples: { falsePositives: [], missed: [], wrong: [] },
  };

  for (const row of rows) {
    const events = extractEvents({ url: row.url, publisher: row.publisher, headline: row.headline }, prepared);
    if (events.length) result.extractedHeadlines += 1;
    const { gold } = row;
    if (!gold) {
      if (events.length) {
        result.falsePositives += 1;
        result.examples.falsePositives.push(`${row.headline} => ${events[0]!.category}`);
      }
      continue;
    }
    if (!events.length) {
      result.missed += 1;
      result.examples.missed.push(row.headline);
      continue;
    }
    result.truePositives += 1;
    const categoryOk = events.some((event) => event.category === gold.category);
    const certaintyOk = events.some((event) => event.certainty === gold.certainty);
    const teamOk = events.some((event) => gold.teams.some((team) => isTeam(event.teamId, team)));
    if (categoryOk) result.categoryCorrect += 1;
    if (certaintyOk) result.certaintyCorrect += 1;
    if (teamOk) result.teamCorrect += 1;
    result.wrongTeamEvents += events.filter((event) => event.teamId && !gold.teams.some((team) => isTeam(event.teamId, team))).length;
    if (gold.certainty === "rumored" && events.some((event) => event.certainty === "confirmed")) result.rumoursConfirmed += 1;
    if (!categoryOk || !certaintyOk || !teamOk) {
      result.examples.wrong.push(`${row.headline} => ${events.map((event) => `${event.category}/${event.certainty}`).join(",")} (gold ${gold.category}/${gold.certainty})`);
    }
  }
  result.precision = result.truePositives / Math.max(1, result.truePositives + result.falsePositives);
  result.recall = result.truePositives / Math.max(1, result.goldEvents);
  return result;
}
