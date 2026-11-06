/** Bookmaker prices compared with model probabilities. Nothing here runs without real prices. */
export type Quote = { selection: string; decimalOdds: number };

/** Prices include a margin. Dividing by their sum gives probabilities that total one. */
export function impliedProbabilities(quotes: readonly Quote[]) {
  const raw = quotes.map((quote) => 1 / quote.decimalOdds);
  const total = raw.reduce((sum, value) => sum + value, 0);
  return { probabilities: Object.fromEntries(quotes.map((quote, index) => [quote.selection, raw[index]! / total])), margin: total - 1 };
}

/** Positive means the price taken beat the closing price. It needs both real prices. */
export function closingLineValue(takenOdds: number, closingOdds: number) {
  return Math.log(takenOdds / closingOdds);
}

export type PaperBet = { stake: number; decimalOdds: number; won: boolean };

/** Flat paper results. An empty list has no return, rather than a return of zero. */
export function paperResults(bets: readonly PaperBet[]) {
  if (bets.length === 0) return null;
  let bank = 0;
  let peak = 0;
  let maxDrawdown = 0;
  let staked = 0;
  for (const bet of bets) {
    staked += bet.stake;
    bank += bet.won ? bet.stake * (bet.decimalOdds - 1) : -bet.stake;
    peak = Math.max(peak, bank);
    maxDrawdown = Math.max(maxDrawdown, peak - bank);
  }
  return { bets: bets.length, staked, profit: bank, roi: bank / staked, maxDrawdown };
}
