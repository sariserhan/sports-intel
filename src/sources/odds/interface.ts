import { SourceBlockedError, assertCollectable, assertUse, getSource, type Purpose } from "../../registry/sources.js";

/** One quote, from one bookmaker, at one moment. Matches the odds_snapshots table. */
export type OddsQuote = {
  fixtureKey: string;
  providerEventId: string | null;
  bookmaker: string;
  market: "1x2" | "over_under" | "btts";
  selection: string;
  line: number | null;
  decimalOdds: number;
  phase: "pre_match" | "in_play";
  quotedAt: string | null;
};

export interface OddsSource {
  readonly sourceId: string;
  fetchQuotes(fixtureKeys: readonly string[]): Promise<OddsQuote[]>;
}

/**
 * The only way an odds source can be used. It fails for every source today: none
 * has both verified permission and zero cost, and this does not pretend otherwise.
 */
export function requireOddsSource<T extends OddsSource>(source: T, purpose: Purpose): T {
  assertCollectable(getSource(source.sourceId));
  assertUse(source.sourceId, purpose);
  return source;
}

/** Stands in until a source is cleared, so callers can be written and tested. */
export class NoOddsSource implements OddsSource {
  readonly sourceId = "none";

  async fetchQuotes(): Promise<OddsQuote[]> {
    throw new SourceBlockedError("No odds source is cleared for use.");
  }
}
