// Runs only in the private builder's drawSlip scope. Never modifies legs or prices.
function v5Estimate(picks, data, now) {
  if (!picks.length) return "Choose pre-match soccer legs to compare.";
  const seen = [];
  let product = 1,
    confidence = 1,
    spread = 0;
  for (const { g, l } of picks) {
    const v = data.games.find(
      (item) => item.id === g.id && Date.parse(item.kickoff) === Date.parse(g.kickoff) && item.competition === g.competition,
    );
    const side = ["home", "draw", "away"].indexOf(l.s);
    if (
      !v ||
      g.sport !== "soccer" ||
      Date.parse(g.kickoff) <= now ||
      (g.state && g.state !== "pre") ||
      Date.parse(v.issuedAt) > now ||
      now - Date.parse(v.issuedAt) > 21600000 ||
      side < 0 ||
      !(l.m === "winner" || (l.m === "double_chance" && side !== 1))
    )
      return "V5 withheld · incomplete or expired coverage.";
    for (const other of seen) {
      const shared = v.teams.some((id) => other.teams.includes(id));
      const linked = data.correlatedLeagues.some((pair) => pair.includes(v.league) && pair.includes(other.league));
      if (shared || v.league === other.league || linked)
        return "V5 withheld · possible correlation across teams or leagues.";
    }
    if (v.abstain) return "V5 withheld · a selection has reduced reliability.";
    seen.push(v);
    product *= v.p[side] + (l.m === "double_chance" ? v.p[1] : 0);
    confidence = Math.min(confidence, v.confidence);
    spread = Math.max(spread, v.uncertainty);
  }
  const pct = (x) => (100 * x).toFixed(1) + "%";
  return (
    "V5 · " +
    pct(product) +
    " assuming independence · lowest confidence " +
    pct(confidence) +
    " · largest model spread " +
    pct(spread)
  );
}
