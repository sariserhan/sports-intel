/**
 * The competitions ScoreVane shows, in the order shown (the most followed first): ESPN's sport (s) and
 * league code (l), the name (n) and the country flag (f). Sports Intel owns this list; sync changes to LeagueCred and ScoreVane.
 */
export type CatalogLeague = { s: string; l: string; n: string; f: string; cup?: true };

export const LEAGUES: readonly CatalogLeague[] = [
  {"s": "soccer", "l": "eng.1", "n": "Premier League", "f": "🏴󠁧󠁢󠁥󠁮󠁧󠁿"},
  {"s": "soccer", "l": "esp.1", "n": "LaLiga", "f": "🇪🇸"},
  {"s": "soccer", "l": "ita.1", "n": "Serie A", "f": "🇮🇹"},
  {"s": "soccer", "l": "ger.1", "n": "Bundesliga", "f": "🇩🇪"},
  {"s": "soccer", "l": "fra.1", "n": "Ligue 1", "f": "🇫🇷"},
  {"s": "soccer", "l": "uefa.champions", "n": "Champions League", "f": "🇪🇺"},
  {"s": "soccer", "l": "uefa.europa", "n": "Europa League", "f": "🇪🇺"},
  {"s": "soccer", "l": "uefa.europa.conf", "n": "Conference League", "f": "🇪🇺"},
  {"s": "football", "l": "nfl", "n": "NFL", "f": "🇺🇸"},
  {"s": "basketball", "l": "nba", "n": "NBA", "f": "🇺🇸"},
  {"s": "hockey", "l": "nhl", "n": "NHL", "f": "🇺🇸"},
  {"s": "football", "l": "college-football", "n": "College Football", "f": "🇺🇸"},
  {"s": "basketball", "l": "mens-college-basketball", "n": "College basketball", "f": "🇺🇸"},
  {"s": "baseball", "l": "mlb", "n": "MLB", "f": "🇺🇸"},
  {"s": "soccer", "l": "usa.1", "n": "MLS", "f": "🇺🇸"},
  {"s": "soccer", "l": "eng.2", "n": "Championship", "f": "🏴󠁧󠁢󠁥󠁮󠁧󠁿"},
  {"s": "soccer", "l": "eng.3", "n": "League One", "f": "🏴󠁧󠁢󠁥󠁮󠁧󠁿"},
  {"s": "soccer", "l": "eng.4", "n": "League Two", "f": "🏴󠁧󠁢󠁥󠁮󠁧󠁿"},
  {"s": "soccer", "l": "eng.5", "n": "National League", "f": "🏴󠁧󠁢󠁥󠁮󠁧󠁿"},
  {"s": "soccer", "l": "esp.2", "n": "LaLiga 2", "f": "🇪🇸"},
  {"s": "soccer", "l": "ita.2", "n": "Serie B", "f": "🇮🇹"},
  {"s": "soccer", "l": "ger.2", "n": "2. Bundesliga", "f": "🇩🇪"},
  {"s": "soccer", "l": "ned.1", "n": "Eredivisie", "f": "🇳🇱"},
  {"s": "soccer", "l": "por.1", "n": "Primeira Liga", "f": "🇵🇹"},
  {"s": "soccer", "l": "tur.1", "n": "Süper Lig", "f": "🇹🇷"},
  {"s": "soccer", "l": "sco.1", "n": "Scottish Premiership", "f": "🏴󠁧󠁢󠁳󠁣󠁴󠁿"},
  {"s": "soccer", "l": "bel.1", "n": "Belgian Pro League", "f": "🇧🇪"},
  {"s": "soccer", "l": "aut.1", "n": "Austrian Bundesliga", "f": "🇦🇹"},
  {"s": "soccer", "l": "den.1", "n": "Danish Superliga", "f": "🇩🇰"},
  {"s": "soccer", "l": "gre.1", "n": "Greek Super League", "f": "🇬🇷"},
  {"s": "soccer", "l": "ksa.1", "n": "Saudi Pro League", "f": "🇸🇦"},
  {"s": "soccer", "l": "bra.1", "n": "Brasileirão", "f": "🇧🇷"},
  {"s": "soccer", "l": "jpn.1", "n": "J1 League", "f": "🇯🇵"},
  {"s": "soccer", "l": "rsa.1", "n": "South African Premiership", "f": "🇿🇦"},
  {"s": "soccer", "l": "aus.1", "n": "A-League", "f": "🇦🇺"},
  {"s": "soccer", "l": "nor.1", "n": "Eliteserien", "f": "🇳🇴"},
  {"s": "soccer", "l": "swe.1", "n": "Allsvenskan", "f": "🇸🇪"},
  {"s": "soccer", "l": "chi.1", "n": "Chilean Primera", "f": "🇨🇱"},
  {"s": "soccer", "l": "col.1", "n": "Colombian Primera A", "f": "🇨🇴"},
  {"s": "soccer", "l": "arg.1", "n": "Argentine Primera", "f": "🇦🇷"},
  {"s": "soccer", "l": "mex.1", "n": "Liga MX", "f": "🇲🇽"},
  {"s": "soccer", "l": "fra.2", "n": "Ligue 2", "f": "🇫🇷"},
  {"s": "soccer", "l": "ned.2", "n": "Eerste Divisie", "f": "🇳🇱"},
  {"s": "soccer", "l": "sco.2", "n": "Scottish Championship", "f": "🏴󠁧󠁢󠁳󠁣󠁴󠁿"},
  {"s": "soccer", "l": "uefa.nations", "n": "Nations League", "f": "🇪🇺"},
  {"s": "soccer", "l": "eng.fa", "n": "FA Cup", "f": "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "cup": true},
  {"s": "soccer", "l": "eng.league_cup", "n": "League Cup", "f": "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "cup": true},
  {"s": "soccer", "l": "esp.copa_del_rey", "n": "Copa del Rey", "f": "🇪🇸", "cup": true},
  {"s": "soccer", "l": "ita.coppa_italia", "n": "Coppa Italia", "f": "🇮🇹", "cup": true},
  {"s": "soccer", "l": "ita.super_cup", "n": "Supercoppa Italiana", "f": "🇮🇹", "cup": true},
  {"s": "soccer", "l": "ger.dfb_pokal", "n": "DFB-Pokal", "f": "🇩🇪", "cup": true},
  {"s": "soccer", "l": "fra.coupe_de_france", "n": "Coupe de France", "f": "🇫🇷", "cup": true},
  {"s": "soccer", "l": "ned.cup", "n": "KNVB Cup", "f": "🇳🇱", "cup": true},
  {"s": "soccer", "l": "por.taca.portugal", "n": "Taça de Portugal", "f": "🇵🇹", "cup": true},
  {"s": "soccer", "l": "sco.tennents", "n": "Scottish Cup", "f": "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "cup": true},
  {"s": "soccer", "l": "sco.cis", "n": "Scottish League Cup", "f": "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "cup": true},
  {"s": "soccer", "l": "ksa.kings.cup", "n": "King's Cup", "f": "🇸🇦", "cup": true},
  {"s": "soccer", "l": "esp.super_cup", "n": "Supercopa de España", "f": "🇪🇸", "cup": true},
  {"s": "soccer", "l": "ger.super_cup", "n": "DFL-Supercup", "f": "🇩🇪", "cup": true},
  {"s": "soccer", "l": "fra.super_cup", "n": "Trophée des Champions", "f": "🇫🇷", "cup": true},
  {"s": "soccer", "l": "eng.charity", "n": "Community Shield", "f": "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "cup": true},
  {"s": "soccer", "l": "eng.trophy", "n": "EFL Trophy", "f": "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "cup": true},
  {"s": "soccer", "l": "ned.supercup", "n": "Johan Cruyff Shield", "f": "🇳🇱", "cup": true},
  {"s": "soccer", "l": "uefa.super_cup", "n": "UEFA Super Cup", "f": "🇪🇺", "cup": true},
  {"s": "soccer", "l": "fifa.intercontinental_cup", "n": "FIFA Intercontinental Cup", "f": "🌍", "cup": true},
  {"s": "soccer", "l": "usa.open", "n": "U.S. Open Cup", "f": "🇺🇸", "cup": true},
  {"s": "soccer", "l": "conmebol.libertadores", "n": "Copa Libertadores", "f": "🌎", "cup": true},
  {"s": "soccer", "l": "conmebol.sudamericana", "n": "Copa Sudamericana", "f": "🌎", "cup": true},
  {"s": "soccer", "l": "concacaf.champions", "n": "Concacaf Champions Cup", "f": "🌎", "cup": true},
  {"s": "soccer", "l": "concacaf.leagues.cup", "n": "Leagues Cup", "f": "🌎", "cup": true},
  {"s": "soccer", "l": "mex.campeon", "n": "Campeón de Campeones", "f": "🇲🇽", "cup": true},
  {"s": "soccer", "l": "bra.copa_do_brazil", "n": "Copa do Brasil", "f": "🇧🇷", "cup": true},
  {"s": "soccer", "l": "bra.supercopa_do_brazil", "n": "Supercopa do Brasil", "f": "🇧🇷", "cup": true},
  {"s": "soccer", "l": "arg.copa", "n": "Copa Argentina", "f": "🇦🇷", "cup": true},
  {"s": "soccer", "l": "chi.copa_chi", "n": "Copa Chile", "f": "🇨🇱", "cup": true},
  {"s": "soccer", "l": "chi.super_cup", "n": "Supercopa de Chile", "f": "🇨🇱", "cup": true},
  {"s": "basketball", "l": "wnba", "n": "WNBA", "f": "🇺🇸"},
  {"s": "basketball", "l": "womens-college-basketball", "n": "Women's college basketball", "f": "🇺🇸"},
  {"s": "football", "l": "cfl", "n": "CFL", "f": "🇨🇦"},
  {"s": "football", "l": "ufl", "n": "UFL", "f": "🇺🇸"},
];

/** Research league pickers omit cups without removing them from scores or match pages. */
export const LEAGUES_ONLY = LEAGUES.filter(l => !l.cup);

/** A readable address part from a name: "Süper Lig" is "super-lig", "2. Bundesliga" is "2-bundesliga". */
export const slugify = (name: string) => name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** A league's address on the site, from its name: /leagues/premier-league. */
export const teamSlug = (leagueCode: string, espnId: string) => `${slugOf(leagueCode)}--${espnId}`;
export const slugOf = (code: string) => { const l = LEAGUES.find((x) => x.l === code); return l ? slugify(l.n) : slugify(code); };

export const BY_SLUG: ReadonlyMap<string, CatalogLeague> = new Map(LEAGUES.map((l) => [slugify(l.n), l]));

/** Leagues by ESPN code. */
export const BY_CODE: ReadonlyMap<string, CatalogLeague> = new Map(LEAGUES.map((l) => [l.l, l]));

/** Leagues of clubs: not the international competitions or cups, whose clubs belong to a league. */
export const CUP = /^(?:uefa|conmebol|concacaf)\.|\.fa$|cup|pokal|copa|coppa|coupe|taca|tennents|\.cis$|kings/;
export const CLUB_LEAGUES: readonly CatalogLeague[] = LEAGUES.filter((l) => !CUP.test(l.l));
