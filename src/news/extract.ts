export const EXTRACTOR_VERSION = "rules-5";

export type Category = "official_announcement" | "injury" | "recovery" | "suspension" | "expected_lineup" | "confirmed_lineup" | "manager_press" | "transfer_rumor";
export type Certainty = "confirmed" | "reported" | "rumored" | "disputed";
export type Confidence = "low" | "medium" | "high";

export type TeamEntry = { teamId: string; names: string[]; officialDomains: string[] };
export type PlayerEntry = { playerId: string; name: string; teamIds: string[] };
export type Catalogue = { teams: TeamEntry[]; players: PlayerEntry[] };

export type Article = { url: string; publisher: string | null; headline: string | null };

export type ExtractedEvent = {
  category: Category;
  certainty: Certainty;
  confidence: Confidence;
  teamId: string | null;
  playerId: string | null;
  evidence: { rule: string; matched: string; official_publisher: boolean; team_text: string | null; player_text: string | null; hedge: string | null; context: string };
};

type Rule = { id: string; category: Category; pattern: RegExp };

/** Order is priority: a headline yields its most specific category. */
const RULES: readonly Rule[] = [
  { id: "lineup.confirmed", category: "confirmed_lineup", pattern: /\b(confirmed|starting) (line-?up|xi|eleven)\b|\bteam news:? (confirmed|starting)\b|\bline-?ups?\b.{0,30}\b(confirmed|announced|revealed)\b/i },
  { id: "lineup.expected", category: "expected_lineup", pattern: /\b(predicted|probable|possible|expected|likely|projected) (line-?ups?|xi|eleven)\b|\bline-?ups?\b.*\b(predicted|expected)\b|\bteam news\b/i },
  { id: "suspension.ban", category: "suspension", pattern: /\b(suspended|suspension|banned|ban for|red card|sent off|misses? .{0,30}through suspension)\b/i },
  { id: "recovery.return", category: "recovery", pattern: /\b(returns? (from|to) (injury|training|fitness|action)|back (in|into|from|to) (full )?(training|injury)|injury (return|boost|comeback)|fit again|recover(ed|s|y)|nears? (a )?return|passed fit|back to full fitness)\b/i },
  { id: "injury.named", category: "injury", pattern: /\b(injur(y|ies|ed)|ruled out|sidelined|hamstring|knee|ankle|groin|calf|concussion|scan|surgery|fitness (doubt|concern|test)|out for (the )?(season|weeks|months)|miss(es)? training|limped off|setback)\b/i },
  { id: "transfer.movement", category: "transfer_rumor", pattern: /\b(transfer|sign(s|ing)?|bid|loan|move for|keeping tabs|target(s|ing)?|scouted?|linked|keen on|interested in|plots? (a )?move|deal for|swoop|eye(s|ing)? (a )?(move|deal|transfer|swoop)|sell|contract (talks|extension|situation|breakthrough)|contract '?breakthrough|new (contract|deal)|extends?\b.{0,40}\b(contract|deal)|january window|race to (sign|land)|exit links|agrees? exit|verbal agreement|expected to leave|to leave (in|this|next)|wonderkid)\b/i },
  { id: "manager.press", category: "manager_press", pattern: /\b(press conference|pre-match|post-match|manager|boss|head coach|gaffer)\b.*\b(says?|said|explains?|reveals?|admits?|insists?|confirms?|speaks|provides?|gives?|update|hints?)\b|\b(says?|explains?|reveals?|admits?|insists?|confirms?)\b.*\b(manager|boss|head coach)\b|\bpress conference\b/i },
];

const DISPUTE = /\b(den(y|ies|ied)|rejects?|refutes?|dismiss(es|ed)|rubbish(es)?|not true|fake news|false (claim|report)s?|shuts? down)\b/i;
/** A club named after these is the opposition, not the subject. */
const OPPONENT_MARKER = /\b(ahead of|before|against|versus|vs\.?|v\.?|clash with|trip to|visit of)\s|\bpre-|\bfor\s+.{0,30}\bclash\b/i;
const AVAILABILITY: ReadonlySet<Category> = new Set(["injury", "recovery", "suspension"]);

const RUMOUR = /\b(rumou?rs?|linked|links|keeping tabs|keen on|plot(s|ting)?|eye(s|ing)?|interest(ed)? in|considering|monitoring|could|might|may|set to|ready to|in talks|target(s|ing)?|swoop|tipped|speculation|race to|expected to leave|on cusp)\b/i;
/** A completed move stated flatly is reported, not rumoured. It still is not confirmed. */
const COMPLETED_MOVE = /(?<!\bto )\b(extends?|signs?|signed|joins?|joined|completes?|seals?|agrees?|agreement|decision on)\b/i;
const REPORTING = /\b(report(s|ed|edly)?|sources?|understood|according to|claims?|fears?|doubt|concern|expected|likely|awaits?|sweating|worry)\b/i;

const FOOTBALL_WORDS = /\b(football|soccer|striker|forward|midfielder|winger|defender|goalkeeper|centre-back|full-back|manager|head coach|boss|transfer|premier league|la liga|bundesliga|serie a|ligue 1|champions league|europa league|conference league|eredivisie|primeira liga|efl|fixture|derby|matchday|gameweek|line-?up|starting xi|squad|signing|red card|hamstring)\b/i;
/** Phrases that mean football once a verified club is also named. */
const FOOTBALL_PHRASES = /\b(injury (update|news|latest|blow|boost|concern)|transfer (news|update|race|target|talks)|press conference|team news|contract (talks|situation))\b/i;
const FOOTBALL_PATH = /\/(sport|sports|football|soccer|premier-league|champions-league|transfers?|la-liga|bundesliga|serie-a|ligue-1)(\/|-)/i;
const FOOTBALL_PUBLISHERS = new Set(["skysports.com", "caughtoffside.com", "fourfourtwo.com", "90min.com", "goal.com", "football365.com", "teamtalk.com", "bundesliga.com", "premierleague.com", "uefa.com", "footballtransfers.com", "football.london", "the72.co.uk", "thehardtackle.com", "toffeeweb.com", "justarsenal.com", "insidefutbol.com", "arsenalnews.co.uk", "thepeoplesperson.com", "themag.co.uk"]);

/** Names that are also ordinary words or places. They need football around them twice over. */
const AMBIGUOUS_NAMES = new Set(["nice", "lens", "inter", "real", "city", "united", "club", "brest", "lille", "bologna", "valencia", "sevilla", "porto", "napoli", "como", "pisa", "genoa", "parma", "torino", "mainz", "rangers", "celtic", "hearts", "everton", "sparta", "union"]);

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findName(headline: string, name: string) {
  const match = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(name)}(?:'s|’s)?(?![\\p{L}\\p{N}])`, "iu").exec(headline);
  return match ? match[0].replace(/(?:'s|’s)$/i, "") : null;
}

export type Prepared = {
  teams: Array<TeamEntry & { matchers: string[] }>;
  playersByTeam: Map<string, PlayerEntry[]>;
  uniqueFullNames: Map<string, PlayerEntry | null>;
  officialDomains: Map<string, string>;
};

export function prepareCatalogue(catalogue: Catalogue): Prepared {
  const uniqueFullNames = new Map<string, PlayerEntry | null>();
  const playersByTeam = new Map<string, PlayerEntry[]>();
  for (const player of catalogue.players) {
    const key = player.name.toLowerCase();
    // Two people with one name resolve to neither.
    uniqueFullNames.set(key, uniqueFullNames.has(key) ? null : player);
    for (const teamId of player.teamIds) playersByTeam.set(teamId, [...(playersByTeam.get(teamId) ?? []), player]);
  }
  const officialDomains = new Map<string, string>();
  for (const team of catalogue.teams) for (const domain of team.officialDomains) officialDomains.set(domain, team.teamId);
  return {
    teams: catalogue.teams.map((team) => ({ ...team, matchers: [...new Set(team.names.filter((name) => name.length >= 3))].sort((a, b) => b.length - a.length) })),
    playersByTeam,
    uniqueFullNames,
    officialDomains,
  };
}

function footballContext(article: Article, official: boolean) {
  if (official) return "official_publisher";
  if (FOOTBALL_PUBLISHERS.has(article.publisher ?? "")) return "football_publisher";
  if (FOOTBALL_WORDS.test(article.headline ?? "")) return "football_word";
  if (FOOTBALL_PHRASES.test(article.headline ?? "")) return "football_phrase";
  if (FOOTBALL_PATH.test(article.url)) return "football_path";
  return null;
}

function classifyCertainty(category: Category, headline: string, official: boolean): { certainty: Certainty; hedge: string | null } {
  const dispute = DISPUTE.exec(headline);
  if (dispute) return { certainty: "disputed", hedge: dispute[0] };
  const rumour = RUMOUR.exec(headline);
  if (rumour) return { certainty: "rumored", hedge: rumour[0] };
  if (category === "transfer_rumor" && !official && !COMPLETED_MOVE.test(headline)) {
    return { certainty: "rumored", hedge: "transfer_market" };
  }
  const reporting = REPORTING.exec(headline);
  if (official && !reporting) return { certainty: "confirmed", hedge: null };
  // Everyone else can only report. Saying "confirmed" in a headline does not make
  // a third party a primary source.
  return { certainty: "reported", hedge: reporting?.[0] ?? null };
}

function findPlayer(headline: string, teamId: string | null, prepared: Prepared) {
  if (teamId) {
    const squad = prepared.playersByTeam.get(teamId) ?? [];
    const full = squad.filter((player) => findName(headline, player.name));
    if (full.length === 1) return { player: full[0]!, text: full[0]!.name };
    const bySurname = new Map<string, PlayerEntry[]>();
    for (const player of squad) {
      const surname = player.name.split(/\s+/).at(-1)!;
      if (surname.length >= 4) bySurname.set(surname, [...(bySurname.get(surname) ?? []), player]);
    }
    const surnameHits = [...bySurname].filter(([surname]) => findName(headline, surname));
    if (surnameHits.length === 1 && surnameHits[0]![1].length === 1) return { player: surnameHits[0]![1][0]!, text: surnameHits[0]![0] };
    if (full.length > 1 || surnameHits.length > 1) return null;
  }
  const words = headline.match(/\p{Lu}[\p{L}'’.-]+(?:\s+\p{Lu}[\p{L}'’.-]+)+/gu) ?? [];
  for (const phrase of words) {
    for (let start = 0; start < 2; start += 1) {
      const candidate = phrase.split(/\s+/).slice(start).join(" ").replace(/(?:'s|’s)$/i, "").toLowerCase();
      const player = prepared.uniqueFullNames.get(candidate);
      if (player) return { player, text: candidate };
    }
  }
  return null;
}

/**
 * Turns a headline into zero or more claims. Pure and deterministic. It records
 * what a headline asserts and how firmly, and it has no way to say how much a
 * claim matters.
 */
export function extractEvents(article: Article, prepared: Prepared): ExtractedEvent[] {
  const headline = article.headline?.trim();
  if (!headline) return [];

  const publisherTeam = article.publisher ? prepared.officialDomains.get(article.publisher) : undefined;
  const official = Boolean(publisherTeam);
  const context = footballContext(article, official);
  if (!context) return [];

  const rule = RULES.find((candidate) => candidate.pattern.test(headline));
  // On availability, a headline is about the side before "vs" or "ahead of". A
  // lineup preview is about both sides, so it is not cut.
  const marker = rule && AVAILABILITY.has(rule.category) ? OPPONENT_MARKER.exec(headline) : null;
  const subjectText = marker && marker.index > 0 ? headline.slice(0, marker.index) : headline;
  const hits = prepared.teams.flatMap((team) => {
    for (const name of team.matchers) {
      const text = findName(subjectText, name);
      if (!text) continue;
      if (AMBIGUOUS_NAMES.has(name.toLowerCase()) && context === "football_path") return [];
      return [{ team, text }];
    }
    return [];
  });

  if (!rule) {
    if (!official || !publisherTeam) return [];
    return [{
      category: "official_announcement", certainty: "confirmed", confidence: "medium", teamId: publisherTeam, playerId: null,
      evidence: { rule: "official.site", matched: headline, official_publisher: true, team_text: article.publisher, player_text: null, hedge: null, context },
    }];
  }

  const matched = rule.pattern.exec(headline)![0];
  const { certainty, hedge } = classifyCertainty(rule.category, headline, official);
  // An official site speaks for its own club, whoever else it mentions.
  const targets: Array<{ teamId: string | null; text: string | null }> = publisherTeam
    ? [{ teamId: publisherTeam, text: article.publisher }]
    : hits.length ? hits.map((hit) => ({ teamId: hit.team.teamId, text: hit.text })) : [{ teamId: null, text: null }];

  const named = new Set(hits.map((hit) => hit.team.teamId));
  return targets.flatMap((target) => {
    const found = findPlayer(headline, target.teamId, prepared);
    if (!target.teamId && !found) return [];
    // An injury, recovery or suspension is news for the player's own club. When the headline also
    // names that club, any other club in it is only mentioned ("Bayern's Kane injury and title
    // rivals Dortmund" is not Dortmund news). A player whose listed club is not in the headline
    // keeps the claim: squads lag loans and transfers. A transfer names another club's player on
    // purpose, so it is left alone.
    if (AVAILABILITY.has(rule.category) && target.teamId && found && !found.player.teamIds.includes(target.teamId)
      && found.player.teamIds.some((id) => named.has(id))) return [];
    const teamId = target.teamId ?? found?.player.teamIds[0] ?? null;
    return [{
      category: rule.category, certainty, teamId,
      confidence: official ? "high" : found ? "medium" : "low",
      playerId: found?.player.playerId ?? null,
      evidence: { rule: rule.id, matched, official_publisher: official, team_text: target.text, player_text: found?.text ?? null, hedge, context },
    }];
  });
}
