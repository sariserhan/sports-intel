import { PROTOCOL_V1 } from "./protocol.js";

export type Selection = "home" | "draw" | "away";
export const SELECTIONS: readonly Selection[] = ["home", "draw", "away"];

export type BookQuotes = { bookmaker: string; prices: Partial<Record<Selection, number>> };
export type Consensus = { books: number; probabilities: Record<Selection, number>; medianPrices: Record<Selection, number> };

function median(values: readonly number[]) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** A book counts only if it prices all three outcomes, or its margin cannot be removed. */
export function buildConsensus(quotes: readonly BookQuotes[]): Consensus | null {
  const complete = quotes.filter((book) => SELECTIONS.every((selection) => (book.prices[selection] ?? 0) > 1));
  if (complete.length === 0) return null;
  const probabilities = { home: 0, draw: 0, away: 0 } as Record<Selection, number>;
  for (const book of complete) {
    const raw = SELECTIONS.map((selection) => 1 / book.prices[selection]!);
    const total = raw.reduce((sum, value) => sum + value, 0);
    SELECTIONS.forEach((selection, index) => { probabilities[selection] += raw[index]! / total; });
  }
  const sum = SELECTIONS.reduce((total, selection) => total + probabilities[selection], 0);
  for (const selection of SELECTIONS) probabilities[selection] /= sum;
  const medianPrices = Object.fromEntries(SELECTIONS.map((selection) => [selection, median(complete.map((book) => book.prices[selection]!))])) as Record<Selection, number>;
  return { books: complete.length, probabilities, medianPrices };
}

export type Decision =
  | { decision: "insufficient_books"; books: number }
  | { decision: "no_edge"; books: number; candidates: Candidate[] }
  | { decision: "bet"; books: number; candidates: Candidate[]; pick: Candidate };

export type Candidate = { selection: Selection; model: number; consensus: number; price: number; advantage: number; expectedValue: number; qualifies: boolean };

/** The whole selection rule, with nothing to tune: every number comes from the protocol. */
export function decide(model: Record<Selection, number>, quotes: readonly BookQuotes[]): Decision {
  const consensus = buildConsensus(quotes);
  const books = consensus?.books ?? 0;
  if (!consensus || books < PROTOCOL_V1.prices.minimumBooks) return { decision: "insufficient_books", books };

  const candidates = SELECTIONS.map((selection): Candidate => {
    const price = consensus.medianPrices[selection];
    const advantage = model[selection] - consensus.probabilities[selection];
    const expectedValue = model[selection] * price - 1;
    return { selection, model: model[selection], consensus: consensus.probabilities[selection], price, advantage, expectedValue,
      qualifies: advantage >= PROTOCOL_V1.selection.minimumAdvantage && expectedValue > 0 };
  });
  const qualifying = candidates.filter((candidate) => candidate.qualifies).sort((left, right) => right.expectedValue - left.expectedValue);
  return qualifying[0] ? { decision: "bet", books, candidates, pick: qualifying[0] } : { decision: "no_edge", books, candidates };
}

export function settleBet(selection: Selection, odds: number, stake: number, home: number, away: number) {
  const outcome: Selection = home > away ? "home" : home === away ? "draw" : "away";
  const won = outcome === selection;
  return { outcome, won, profit: won ? stake * (odds - 1) : -stake };
}
