/**
 * The source registry. A permission here is a claim about the world, so it must
 * cite what was actually read, on the day it was read. Anything not positively
 * verified stays "unverified", and unverified means blocked.
 *
 * Checked on 2026-11-06. Changing a permission is a reviewed code change, and
 * `registry:sync` records it as a new version, so past decisions stay readable.
 */
export type UsePermission = "permitted" | "prohibited" | "unverified";
export type Purpose = "identity_join" | "research" | "ml_training" | "commercial" | "redistribution";

export type SourceDefinition = {
  sourceId: string;
  provider: string;
  kind: "open_dataset" | "first_party_contract" | "rights_only" | "free_keyed";
  collection: "enabled" | "blocked";
  licenseName: string | null;
  licenseUrl: string | null;
  termsUrl: string | null;
  /** owner_accepted: terms unverified, and the owner accepted the risk for private research and training only. */
  termsStatus: "verified" | "unverified" | "unreachable" | "not_applicable" | "owner_accepted";
  termsCheckedOn: string | null;
  evidence: string;
  identityJoinUse: UsePermission;
  researchUse: UsePermission;
  mlUse: UsePermission;
  commercialUse: UsePermission;
  redistributionUse: UsePermission;
  /** primary results may train models; cross_check results only verify them. */
  resultsRole: "primary" | "cross_check" | "none";
  thirdPartyRights: "none_known" | "review_required" | "cleared";
  endpoints: string[];
  allowedHosts: string[];
  supportedLeagues: string[];
  freshnessSlaHours: number | null;
  quota: { minIntervalMs: number; maxRequestsPerDay: number; publishedLimit: string; maxResponseBytes?: number };
  costUsdPerRequest: number;
  requiresApiKey: boolean;
  notes: string;
};

const CHECKED = "2026-11-06";
/** The owner changed the rule for LeagueCred's upstream results on this day. */
const OWNER_DECIDED = "2026-11-08";
const OWNER_ACCEPTED = {
  termsStatus: "owner_accepted",
  termsCheckedOn: OWNER_DECIDED,
  researchUse: "permitted",
  mlUse: "permitted",
  commercialUse: "prohibited",
  redistributionUse: "prohibited",
} as const;
const NO_QUOTA = { minIntervalMs: 0, maxRequestsPerDay: 0, publishedLimit: "not applicable: not collected" };

function blocked(definition: Pick<SourceDefinition, "sourceId" | "provider" | "evidence" | "notes"> & Partial<SourceDefinition>): SourceDefinition {
  return {
    kind: "rights_only",
    collection: "blocked",
    licenseName: null,
    licenseUrl: null,
    termsUrl: null,
    termsStatus: "unverified",
    termsCheckedOn: CHECKED,
    identityJoinUse: "unverified",
    researchUse: "unverified",
    mlUse: "unverified",
    commercialUse: "unverified",
    redistributionUse: "unverified",
    resultsRole: "none",
    thirdPartyRights: "review_required",
    endpoints: [],
    allowedHosts: [],
    supportedLeagues: [],
    freshnessSlaHours: null,
    quota: NO_QUOTA,
    costUsdPerRequest: 0,
    requiresApiKey: false,
    ...definition,
  };
}

export const SOURCES: readonly SourceDefinition[] = [
  {
    sourceId: "openfootball-football-json",
    provider: "openfootball (github.com/openfootball/football.json)",
    kind: "open_dataset",
    collection: "enabled",
    licenseName: "CC0-1.0",
    licenseUrl: "https://github.com/openfootball/football.json/blob/master/LICENSE.md",
    termsUrl: "https://github.com/openfootball/football.json/blob/master/LICENSE.md",
    termsStatus: "verified",
    termsCheckedOn: CHECKED,
    evidence:
      "LICENSE.md read from the repository on 2026-11-06: full CC0 1.0 Universal text. README describes the data as free open public domain with no API key.",
    identityJoinUse: "permitted",
    researchUse: "permitted",
    mlUse: "permitted",
    // CC0 only waives what the compilers own. Football DataCo states that betting
    // and gaming companies need a licence to reuse Official Data "from any
    // source", and this project is prediction-adjacent, so commercial use waits
    // for a human decision rather than resting on the waiver alone.
    commercialUse: "unverified",
    redistributionUse: "unverified",
    resultsRole: "primary",
    thirdPartyRights: "review_required",
    endpoints: [
      "https://api.github.com/repos/openfootball/football.json/commits/{ref}",
      "https://api.github.com/repos/openfootball/football.json/commits?since={time}",
      "https://api.github.com/repos/openfootball/football.json/git/trees/{sha}?recursive=1",
      "https://raw.githubusercontent.com/openfootball/football.json/{sha}/{season}/{code}.json",
    ],
    allowedHosts: ["api.github.com", "raw.githubusercontent.com"],
    supportedLeagues: [
      "en.1", "en.2", "de.1", "es.1", "it.1", "fr.1", "nl.1", "pt.1", "tr.1", "be.1",
      "sco.1", "gr.1", "at.1", "mx.1", "br.1", "ar.1", "mls", "uefa.cl", "copa.l",
      "en.3", "de.2", "es.2", "it.2", "fr.2",
    ],
    // README claims daily updates; the last commit observed on 2026-11-06 was
    // 2026-09-22. Eight days is the alarm, not a promise the source makes.
    freshnessSlaHours: 192,
    // Unauthenticated GitHub REST allows 60 requests an hour per IP. Raw hosting
    // publishes no limit, so these are self-imposed and conservative.
    quota: { minIntervalMs: 500, maxRequestsPerDay: 600, publishedLimit: "GitHub REST: 60/hour unauthenticated; raw hosting: none published" },
    costUsdPerRequest: 0,
    requiresApiKey: false,
    notes:
      "Kickoff times carry no timezone and are stored as local. Fixed by pinning every read to a commit SHA. Community-maintained; no accuracy guarantee.",
  },
  {
    sourceId: "leaguecred-contract",
    provider: "LeagueCred read contract v1",
    kind: "first_party_contract",
    collection: "enabled",
    licenseName: null,
    licenseUrl: null,
    termsUrl: null,
    termsStatus: "not_applicable",
    termsCheckedOn: CHECKED,
    evidence: "First-party. Owner is the same as this project's. Its results inherit upstream rights, checked per row by rights_source_id.",
    identityJoinUse: "permitted",
    researchUse: "permitted",
    mlUse: "permitted",
    commercialUse: "prohibited",
    redistributionUse: "prohibited",
    // Supplementary, like Wikipedia: joined to the schedule by match, never a second copy of history.
    resultsRole: "cross_check",
    thirdPartyRights: "none_known",
    endpoints: ["postgres: schema intel_contract_v1 as sports_intel_reader"],
    allowedHosts: [],
    supportedLeagues: ["all leagues in LeagueCred"],
    freshnessSlaHours: 48,
    quota: { minIntervalMs: 0, maxRequestsPerDay: 24, publishedLimit: "self-imposed; role connection limit 2, statement timeout 15s" },
    costUsdPerRequest: 0,
    requiresApiKey: true,
    notes: "Identities, and recent results under each row's upstream rights. Fixture rows are recorded under the upstream provider's rights via rights_source_id.",
  },
  blocked({
    sourceId: "espn-web",
    provider: "ESPN site.api.espn.com",
    termsUrl: "https://disney.go.com/corporate/legal/terms.html",
    identityJoinUse: "permitted",
    ...OWNER_ACCEPTED,
    evidence:
      "Undocumented endpoints (LeagueCred's own upstream-shape.ts says so). No API licence found. Terms were not retrievable on 2026-11-06, so nothing is claimed either way. On 2026-11-08 the owner accepted the risk of using its match results for private research and model training; commercial use and redistribution stay prohibited.",
    notes:
      "LeagueCred fixtures retain ESPN origin. Separate research collectors and the sports-data adapters also request ESPN directly outside this registry. The private research decision does not grant redistribution rights.",
    endpoints: ["https://site.api.espn.com/apis/site/v2/sports/{sport}/{league}/scoreboard"],
  }),
  blocked({
    sourceId: "leaguecred-seed",
    provider: "LeagueCred seed data",
    researchUse: "prohibited",
    mlUse: "prohibited",
    commercialUse: "prohibited",
    redistributionUse: "prohibited",
    evidence: "Synthetic rows from LeagueCred's seed scripts (provider = 'seed'). Not real matches.",
    notes: "Excluded everywhere. Must never reach a model.",
  }),
  blocked({
    sourceId: "football-data-uk",
    provider: "Football-Data.co.uk",
    termsUrl: "https://www.football-data.co.uk/disclaimer.php",
    evidence:
      "disclaimer.php read on 2026-11-06 is a liability disclaimer. It grants no data licence and states no commercial or ML terms. data.php and notes.txt had no licence text either.",
    notes: "Would add historical odds columns, but no permission was found. Ask the owner in writing before use.",
    endpoints: ["https://www.football-data.co.uk/mmz4281/{season}/data.zip", "https://www.football-data.co.uk/fixtures.csv"],
    supportedLeagues: ["E0", "E1", "SC0", "D1", "F1", "G1", "I1", "N1", "P1", "SP1", "T1", "B1"],
  }),
  blocked({
    sourceId: "football-data-org",
    provider: "football-data.org",
    ...OWNER_ACCEPTED,
    identityJoinUse: "permitted",
    termsUrl: "https://www.football-data.org",
    requiresApiKey: true,
    evidence:
      "Terms pages tried on 2026-11-06 returned 404. Secondary sources describe the free tier as non-commercial, which is unconfirmed and conflicts on limits. On 2026-11-08 the owner accepted the risk of using its results, as they arrive through LeagueCred, for private research and model training; commercial use and redistribution stay prohibited.",
    notes: "Requires a key. Never collected directly; its rows arrive only through LeagueCred's contract.",
    endpoints: ["https://api.football-data.org/v4/competitions/{code}/matches"],
  }),
  blocked({
    sourceId: "api-football",
    provider: "API-Football (api-sports.io)",
    termsStatus: "unreachable",
    termsUrl: "https://www.api-football.com/terms",
    requiresApiKey: true,
    costUsdPerRequest: 0.001,
    evidence: "Terms returned 403 to automated fetch on 2026-11-06. Metered service with paid plans.",
    notes: "Would carry player and injury data, but it is paid and metered, so the zero-cost limit blocks it. The per-request cost is a nominal non-zero marker, not a quoted price.",
    endpoints: ["https://v3.football.api-sports.io/fixtures"],
  }),
  blocked({
    sourceId: "thesportsdb",
    provider: "TheSportsDB",
    termsStatus: "unreachable",
    termsUrl: "https://www.thesportsdb.com",
    evidence: "Terms page returned 502/404 on 2026-11-06. LeagueCred uses the public test key.",
    notes: "Not collected. A test key is not a licence.",
    endpoints: ["https://www.thesportsdb.com/api/v1/json/{key}/searchteams.php"],
  }),
  {
    sourceId: "openfootball-country",
    provider: "openfootball country repositories (Football.TXT)",
    kind: "open_dataset",
    collection: "enabled",
    licenseName: "CC0-1.0",
    licenseUrl: "https://github.com/openfootball/england/blob/master/LICENSE.md",
    termsUrl: "https://github.com/openfootball/england/blob/master/LICENSE.md",
    termsStatus: "verified",
    termsCheckedOn: "2026-11-06",
    evidence: "GitHub reports CC0-1.0 for england, deutschland, espana, italy and europe on 2026-11-06. These are the upstream of football.json.",
    identityJoinUse: "permitted",
    researchUse: "permitted",
    mlUse: "permitted",
    commercialUse: "unverified",
    redistributionUse: "unverified",
    // Same matches as football.json, so counting both would weight them twice.
    // Supplies fresher schedules and recent results for forward predictions.
    resultsRole: "cross_check",
    thirdPartyRights: "review_required",
    endpoints: ["https://raw.githubusercontent.com/openfootball/{repo}/master/{season}/{file}.txt"],
    allowedHosts: ["raw.githubusercontent.com"],
    supportedLeagues: ["en.1", "en.2", "de.1", "es.1", "it.1", "fr.1", "tr.1", "nl.1", "pt.1", "gr.1", "sco.1"],
    freshnessSlaHours: 720,
    quota: { minIntervalMs: 500, maxRequestsPerDay: 200, publishedLimit: "raw hosting: none published" },
    costUsdPerRequest: 0,
    requiresApiKey: false,
    notes: "Hand-maintained upstream; no automatic daily update. Kickoff times have no timezone. Same third-party rights question as football.json.",
  },
  {
    sourceId: "wikipedia-results",
    provider: "Wikipedia season results matrices",
    kind: "open_dataset",
    collection: "enabled",
    licenseName: "CC-BY-SA-4.0",
    licenseUrl: "https://en.wikipedia.org/wiki/Wikipedia:Copyrights",
    termsUrl: "https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use",
    termsStatus: "verified",
    termsCheckedOn: "2026-11-06",
    evidence:
      "Wikipedia:Copyrights read on 2026-11-06: everyone may reuse article text under CC BY-SA 4.0 with attribution and the same licence on changes. Terms of Use bar only abusive or disruptive automation. API:Etiquette asks for an informative User-Agent and requests in series.",
    identityJoinUse: "permitted",
    researchUse: "permitted",
    mlUse: "permitted",
    // Share-alike on derived data, and league rights in the underlying facts, both need a decision.
    commercialUse: "unverified",
    redistributionUse: "unverified",
    // Fills the gap after 20 September for forward forecasts. Never joins historical training.
    resultsRole: "cross_check",
    thirdPartyRights: "review_required",
    endpoints: ["https://en.wikipedia.org/w/api.php?action=query&prop=revisions"],
    allowedHosts: ["en.wikipedia.org"],
    supportedLeagues: ["en.1", "es.1", "it.1", "de.1", "fr.1", "tr.1", "nl.1", "pt.1", "gr.1"],
    freshnessSlaHours: 96,
    quota: { minIntervalMs: 1500, maxRequestsPerDay: 120, publishedLimit: "no hard read limit; requests in series with a descriptive User-Agent" },
    costUsdPerRequest: 0,
    requiresApiKey: false,
    notes: "Community-edited and undated: a cell has a score and no match date, so dates come from a schedule. Any edit can be wrong or vandalised, so results are compared with an independent source.",
  },
  {
    sourceId: "wikipedia-broadcasters",
    provider: "Wikipedia lists of league broadcasters by country",
    kind: "open_dataset",
    collection: "enabled",
    licenseName: "CC-BY-SA-4.0",
    licenseUrl: "https://en.wikipedia.org/wiki/Wikipedia:Copyrights",
    termsUrl: "https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use",
    termsStatus: "verified",
    termsCheckedOn: "2026-11-06",
    evidence:
      "Wikipedia:Copyrights read on 2026-11-06: everyone may reuse article text under CC BY-SA 4.0 with attribution and the same licence on changes. Terms of Use bar only abusive or disruptive automation. API:Etiquette asks for an informative User-Agent and requests in series.",
    identityJoinUse: "unverified",
    researchUse: "permitted",
    mlUse: "unverified",
    commercialUse: "unverified",
    redistributionUse: "unverified",
    resultsRole: "none",
    thirdPartyRights: "review_required",
    endpoints: ["https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext"],
    allowedHosts: ["en.wikipedia.org"],
    supportedLeagues: ["eng.1", "esp.1", "ita.1", "usa.1", "uefa.champions", "uefa.europa", "uefa.europa.conf"],
    freshnessSlaHours: 192,
    quota: { minIntervalMs: 1500, maxRequestsPerDay: 30, publishedLimit: "no hard read limit; requests in series with a descriptive User-Agent" },
    costUsdPerRequest: 0,
    requiresApiKey: false,
    notes: "Season rights by country for the Scores tab's Watch view, shown with credit to Wikipedia. Says who holds a league in a country, not that a given match is on. Community-edited.",
  },
  {
    sourceId: "kalshi-public",
    provider: "Kalshi public market data (prices of game-winner contracts)",
    kind: "free_keyed",
    collection: "enabled",
    licenseName: "Kalshi Developer Agreement and Terms",
    licenseUrl: "https://kalshi.com/docs/kalshi-developer-agreement",
    termsUrl: "https://kalshi.com/terms",
    // Claude's automated reads of these pages were refused; the owner read them.
    termsStatus: "owner_accepted",
    termsCheckedOn: "2026-12-03",
    evidence:
      "The owner read Kalshi's Developer Agreement and Terms on 2026-12-03 and confirmed they allow personal, automated use of Kalshi's prices and storing them. Claude's automated fetch of the terms pages was refused, so this rests on the owner's reading. API docs (docs.kalshi.com, read 2026-12-03): market data (GET /series, /events, /markets) needs no authentication; the owner's API keys are not used.",
    identityJoinUse: "unverified",
    researchUse: "permitted",
    mlUse: "unverified",
    commercialUse: "prohibited",
    redistributionUse: "prohibited",
    resultsRole: "none",
    thirdPartyRights: "review_required",
    endpoints: ["https://external-api-read.kalshi.com/trade-api/v2/events"],
    allowedHosts: ["external-api-read.kalshi.com"],
    supportedLeagues: ["NBA", "NHL", "NFL", "NCAA men's basketball", "NCAA football", "football: big five, EFL, cups, Europe, Turkey, Saudi, MLS and more"],
    freshnessSlaHours: 48,
    // Public reads have a per-IP budget; about 30 series a day, one page each.
    quota: { minIntervalMs: 250, maxRequestsPerDay: 150, publishedLimit: "Basic tier: about 20 reads a second; public reads have their own per-IP budget" },
    costUsdPerRequest: 0,
    requiresApiKey: false,
    notes: "Only the best ask and bid of each game-winner contract, for the page beside DraftKings. Private and never redistributed. No account endpoint is ever called.",
  },
  {
    sourceId: "polymarket-us-public",
    provider: "Polymarket US public gateway (prices of game markets)",
    kind: "free_keyed",
    collection: "enabled",
    licenseName: "Polymarket US Terms of Service",
    licenseUrl: "https://polymarket.us",
    termsUrl: "https://polymarket.us",
    termsStatus: "owner_accepted",
    termsCheckedOn: "2026-12-03",
    evidence:
      "The owner read Polymarket US's terms on 2026-12-03 and confirmed they allow personal, automated use of its prices and storing them. API docs (docs.polymarket.us, read 2026-12-03): the public gateway (gateway.polymarket.us) serves markets, events and sports with no API key; the owner's keys are not used.",
    identityJoinUse: "unverified",
    researchUse: "permitted",
    mlUse: "unverified",
    commercialUse: "prohibited",
    redistributionUse: "prohibited",
    resultsRole: "none",
    thirdPartyRights: "review_required",
    endpoints: ["https://gateway.polymarket.us/v2/leagues/{slug}/events", "https://gateway.polymarket.us/v2/sports/soccer/events"],
    allowedHosts: ["gateway.polymarket.us"],
    supportedLeagues: ["nba", "nhl", "nfl", "cbb", "cfb", "soccer (all listed leagues)"],
    freshnessSlaHours: 48,
    quota: { minIntervalMs: 250, maxRequestsPerDay: 60, publishedLimit: "Retail API: 25 requests a second, shared, per IP" },
    costUsdPerRequest: 0,
    requiresApiKey: false,
    notes: "Only best bid and ask of game markets, for the page beside DraftKings. Private and never redistributed. No account endpoint is ever called.",
  },
  {
    sourceId: "the-odds-api-books",
    provider: "The Odds API, American sports prices for Build a slip",
    kind: "free_keyed",
    collection: "enabled",
    licenseName: "The Odds API terms",
    licenseUrl: "https://the-odds-api.com/terms-and-conditions.html",
    termsUrl: "https://the-odds-api.com/terms-and-conditions.html",
    termsStatus: "verified",
    termsCheckedOn: "2026-12-03",
    evidence:
      "Terms (updated 2026-08-31) read on 2026-12-03 permit 'Storing our data and retaining it indefinitely', 'Displaying our data in a UI, website, or mobile app' and 'Using our data in research papers and analytical dashboards', and forbid redistributing it as a standalone data product. No country restriction. The v4 guide: cost is markets times regions, and up to 10 bookmakers count as one region.",
    identityJoinUse: "unverified",
    researchUse: "permitted",
    // Shown beside DraftKings' price on the private page; never trains a model or settles a bet.
    mlUse: "unverified",
    commercialUse: "unverified",
    redistributionUse: "prohibited",
    resultsRole: "none",
    thirdPartyRights: "review_required",
    endpoints: ["https://api.the-odds-api.com/v4/sports/{sport}/odds"],
    allowedHosts: ["api.the-odds-api.com"],
    supportedLeagues: ["basketball_nba", "basketball_ncaab", "icehockey_nhl", "americanfootball_nfl", "americanfootball_ncaaf", "baseball_mlb"],
    freshnessSlaHours: 96,
    quota: { minIntervalMs: 1000, maxRequestsPerDay: 6, publishedLimit: "Shares the 500 free credits. Soccer prices and scores leave four daily credits for US money lines when available" },
    costUsdPerRequest: 0,
    requiresApiKey: true,
    notes: "BetMGM, DraftKings, FanDuel, BetRivers, theScore Bet (key espnbet), Hard Rock Bet, Bally Bet, betPARX and Pinnacle (as the yardstick) for the slip builder, one call per sport naming nine bookmakers (up to 10 count as one region), which counts as one region. Kept apart from the soccer price entry so its status and request counts stay its own. Writes research/out/books.json only, never odds_snapshots.",
  },
  {
    sourceId: "the-odds-api-scores",
    provider: "The Odds API, scores endpoint",
    kind: "free_keyed",
    collection: "enabled",
    licenseName: "The Odds API terms",
    licenseUrl: "https://the-odds-api.com/terms-and-conditions.html",
    termsUrl: "https://the-odds-api.com/terms-and-conditions.html",
    termsStatus: "verified",
    termsCheckedOn: "2026-11-06",
    evidence:
      "Terms and the v4 guide read on 2026-11-06. The terms permit storing data and using it in research, and forbid reselling it as a raw feed. They do not mention scores specifically, so ML use stays unverified. The scores endpoint costs 2 credits with daysFrom, goes back at most 3 days, and one live call on 2026-11-06 returned Serie A on the free plan.",
    identityJoinUse: "unverified",
    researchUse: "permitted",
    // Terms cover market data for training, and say nothing of scores. These never train.
    mlUse: "unverified",
    commercialUse: "unverified",
    redistributionUse: "prohibited",
    // Kept apart from the price entry, whose results role stays none.
    resultsRole: "cross_check",
    thirdPartyRights: "review_required",
    endpoints: ["https://api.the-odds-api.com/v4/sports/{sport}/scores"],
    allowedHosts: ["api.the-odds-api.com"],
    supportedLeagues: ["soccer_epl", "soccer_spain_la_liga", "soccer_italy_serie_a", "soccer_germany_bundesliga", "soccer_france_ligue_one"],
    freshnessSlaHours: 72,
    quota: { minIntervalMs: 1000, maxRequestsPerDay: 10, publishedLimit: "Shares the 500 free credits. Self-imposed ceiling of 80 of them" },
    costUsdPerRequest: 0,
    requiresApiKey: true,
    notes: "Only corroborates a settlement. Called when a finished match still lacks a second source. Serie A and Ligue 1 have no other.",
  },
  {
    sourceId: "the-odds-api-free",
    provider: "The Odds API, Starter plan",
    kind: "free_keyed",
    collection: "enabled",
    licenseName: "The Odds API terms",
    licenseUrl: "https://the-odds-api.com/terms-and-conditions.html",
    termsUrl: "https://the-odds-api.com/terms-and-conditions.html",
    termsStatus: "verified",
    termsCheckedOn: "2026-11-06",
    evidence:
      "Terms read on 2026-11-06 permit 'Storing our data and retaining it indefinitely' and 'Using our data to train statistical and machine learning models', and forbid reselling it as a raw feed. Home page lists Starter at 500 credits a month for free. Historical data is paid only.",
    identityJoinUse: "permitted",
    researchUse: "permitted",
    mlUse: "permitted",
    // Allowed by these terms in user-facing products, but bookmaker and league rights need review.
    commercialUse: "unverified",
    redistributionUse: "prohibited",
    resultsRole: "none",
    thirdPartyRights: "review_required",
    endpoints: ["https://api.the-odds-api.com/v4/sports/{sport}/odds"],
    allowedHosts: ["api.the-odds-api.com"],
    supportedLeagues: ["soccer_epl", "soccer_spain_la_liga", "soccer_italy_serie_a", "soccer_germany_bundesliga", "soccer_france_ligue_one"],
    freshnessSlaHours: 48,
    // The monthly credit ceiling is the real limit; this only stops a runaway loop.
    quota: { minIntervalMs: 1000, maxRequestsPerDay: 40, publishedLimit: "Starter: 500 credits a month. Remaining credits shared across remaining UTC days" },
    costUsdPerRequest: 0,
    requiresApiKey: true,
    notes: "Collected only when ODDS_API_KEY is set. Never upgrades: at the credit ceiling the step stops. Paid plans remain the separate blocked entry.",
  },
  {
    sourceId: "openligadb",
    provider: "OpenLigaDB",
    kind: "open_dataset",
    collection: "enabled",
    licenseName: "ODbL-1.0",
    licenseUrl: "https://www.openligadb.de/lizenz",
    termsUrl: "https://www.openligadb.de/nutzungsbedingungen",
    termsStatus: "verified",
    termsCheckedOn: "2026-11-06",
    evidence:
      "openligadb.de home page and the API's own description read on 2026-11-06: data under ODbL 1.0, no key, no quota, 60 requests a minute. The /lizenz and /nutzungsbedingungen pages render client-side and could not be read, so only research use is claimed.",
    identityJoinUse: "permitted",
    researchUse: "permitted",
    mlUse: "unverified",
    commercialUse: "unverified",
    redistributionUse: "unverified",
    // Checks openfootball's Bundesliga history. Never trains, so no match counts twice.
    resultsRole: "cross_check",
    thirdPartyRights: "review_required",
    endpoints: ["https://api.openligadb.de/getmatchdata/{league}/{season}"],
    allowedHosts: ["api.openligadb.de"],
    supportedLeagues: ["bl1", "pl", "la1"],
    freshnessSlaHours: 96,
    quota: { minIntervalMs: 2000, maxRequestsPerDay: 150, publishedLimit: "60 requests a minute per IP, and asks for sparing use" },
    costUsdPerRequest: 0,
    requiresApiKey: false,
    notes: "Volunteer-entered. ODbL carries attribution and share-alike obligations if a derived database is used publicly.",
  },
  {
    sourceId: "wikidata",
    provider: "Wikidata",
    kind: "open_dataset",
    collection: "enabled",
    licenseName: "CC0-1.0",
    licenseUrl: "https://www.wikidata.org/wiki/Wikidata:Licensing",
    termsUrl: "https://www.wikidata.org/wiki/Wikidata:Licensing",
    termsStatus: "verified",
    termsCheckedOn: CHECKED,
    evidence: "Wikidata:Licensing read on 2026-11-06: 'All data in Wikidata has a CC0 license.'",
    identityJoinUse: "permitted",
    researchUse: "permitted",
    mlUse: "permitted",
    commercialUse: "unverified",
    redistributionUse: "unverified",
    resultsRole: "none",
    thirdPartyRights: "review_required",
    endpoints: ["https://query.wikidata.org/sparql"],
    allowedHosts: ["query.wikidata.org"],
    supportedLeagues: ["13 top European divisions, see src/sources/wikidata/leagues.ts"],
    freshnessSlaHours: 192,
    quota: { minIntervalMs: 2000, maxRequestsPerDay: 60, publishedLimit: "60 seconds of query time per minute per client; descriptive User-Agent required" },
    costUsdPerRequest: 0,
    requiresApiKey: false,
    notes: "Club identities, official websites, candidate player links and current head coaches. Missing end dates mean it is not a reliable squad list. Dates of birth are filtered on but not stored.",
  },
  {
    sourceId: "gdelt",
    provider: "The GDELT Project, GKG 15-minute files",
    kind: "open_dataset",
    collection: "enabled",
    licenseName: "GDELT terms: unrestricted use with citation",
    licenseUrl: "https://www.gdeltproject.org/about.html",
    termsUrl: "https://www.gdeltproject.org/about.html",
    termsStatus: "verified",
    termsCheckedOn: CHECKED,
    evidence:
      "about.html read on 2026-11-06: datasets 'available for unlimited and unrestricted use for any academic, commercial, or governmental use of any kind without fee', and may be redistributed with a citation and link.",
    identityJoinUse: "permitted",
    researchUse: "permitted",
    mlUse: "permitted",
    // GDELT can license its dataset, not the publishers' headlines inside it.
    commercialUse: "unverified",
    redistributionUse: "unverified",
    resultsRole: "none",
    thirdPartyRights: "review_required",
    endpoints: ["https://data.gdeltproject.org/gdeltv2/{window}.gkg.csv.zip"],
    allowedHosts: ["data.gdeltproject.org"],
    supportedLeagues: ["all, by headline matching"],
    freshnessSlaHours: 48,
    quota: { minIntervalMs: 400, maxRequestsPerDay: 1200, publishedLimit: "static files, none published; the DOC API asks for one request per 5 seconds and is not used", maxResponseBytes: 30 * 1024 * 1024 },
    costUsdPerRequest: 0,
    requiresApiKey: false,
    notes: "Stores URL, publisher, headline and times only, never article bodies. Any use must cite GDELT with a link. The full 15-minute files are filtered, not retained.",
  },
  blocked({
    sourceId: "the-odds-api",
    provider: "The Odds API",
    termsUrl: "https://the-odds-api.com/terms-and-conditions.html",
    termsStatus: "verified",
    researchUse: "permitted",
    requiresApiKey: true,
    costUsdPerRequest: 0.001,
    evidence:
      "Terms read on 2026-11-06 permit storing data and use in research and commercial apps, and forbid reselling it as a standalone data product. ML use is not addressed.",
    notes: "The only odds source with readable terms, but it is keyed and metered, so the zero-cost limit blocks it. The per-request cost is a nominal non-zero marker, not a quoted price.",
    endpoints: ["https://api.the-odds-api.com/v4/sports/{sport}/odds"],
  }),
];

export function getSource(sourceId: string): SourceDefinition {
  const source = SOURCES.find((candidate) => candidate.sourceId === sourceId);
  if (!source) throw new SourceBlockedError(`Source ${sourceId} is not registered.`);
  return source;
}

export class SourceBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceBlockedError";
  }
}

/** Fails closed: any purpose not positively permitted is refused. */
export function assertUse(sourceId: string, purpose: Purpose): void {
  const source = getSource(sourceId);
  const permission = {
    identity_join: source.identityJoinUse,
    research: source.researchUse,
    ml_training: source.mlUse,
    commercial: source.commercialUse,
    redistribution: source.redistributionUse,
  }[purpose];
  if (permission !== "permitted") {
    throw new SourceBlockedError(`${sourceId} is ${permission} for ${purpose}: ${source.evidence}`);
  }
}

export function assertCollectable(source: SourceDefinition): void {
  if (source.collection !== "enabled") throw new SourceBlockedError(`${source.sourceId} is blocked from collection: ${source.notes}`);
  if (source.costUsdPerRequest !== 0) throw new SourceBlockedError(`${source.sourceId} costs money and the paid-API limit is zero.`);
}

/** Citations a dataset must carry when it leaves this system. */
export function attributionFor(sourceIds: readonly string[]) {
  const required: Readonly<Record<string, string>> = {
    gdelt: "Includes data from The GDELT Project (https://www.gdeltproject.org/).",
    openligadb: "Contains information from OpenLigaDB, made available under the Open Database License (ODbL).",
    "wikipedia-results": "Contains results from Wikipedia season articles, under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).",
    "wikipedia-broadcasters": "Contains broadcaster lists from Wikipedia, under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).",
  };
  return [...new Set(sourceIds)].sort().flatMap((sourceId) => required[sourceId] ?? []);
}
