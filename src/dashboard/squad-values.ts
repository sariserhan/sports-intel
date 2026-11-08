import { normalizeTeamName } from "../resolve/teams.js";

/**
 * Squad market values in euro millions, the 100 most valuable squads as Transfermarkt
 * listed them on 8 November 2026. The owner read the page in a browser and supplied
 * these figures; nothing was collected automatically.
 *
 * Owner-entered, for private research display only: never redistributed and never a
 * model input. One snapshot cannot be tested on past seasons, and a value set today
 * would leak the future into any earlier match.
 */
export const SQUAD_VALUES_AS_OF = "2026-11-08";
export const SQUAD_VALUES_FLOOR = 138.1;

export const SQUAD_VALUES: ReadonlyArray<readonly [club: string, millions: number]> = [
  ["Real Madrid", 1500], ["Manchester City", 1500], ["Arsenal FC", 1380], ["Paris Saint-Germain", 1360], ["FC Barcelona", 1300],
  ["Chelsea FC", 1150], ["Liverpool FC", 1090], ["FC Bayern Munich", 1040], ["Manchester United", 928.8], ["Tottenham Hotspur", 836],
  ["Inter Milan", 738.3], ["Newcastle United", 712.1], ["Atlético de Madrid", 703.5], ["Brighton & Hove Albion", 700], ["Brentford FC", 633.8],
  ["Aston Villa", 633.7], ["AFC Bournemouth", 624.2], ["Juventus FC", 613.6], ["Crystal Palace", 603.2], ["Borussia Dortmund", 587.9],
  ["Como 1907", 568.15], ["Nottingham Forest", 554], ["Bayer 04 Leverkusen", 520.45], ["RB Leipzig", 514.95], ["AC Milan", 503.2],
  ["AS Roma", 498.4], ["FC Porto", 471.5], ["Sunderland AFC", 458.58], ["Leeds United", 453.55], ["Atalanta BC", 449.05],
  ["Everton FC", 436.8], ["SSC Napoli", 424.5], ["SL Benfica", 422], ["Fulham FC", 418.6], ["Sporting CP", 413.7],
  ["VfB Stuttgart", 399.45], ["Galatasaray", 381.5], ["Ipswich Town", 380.75], ["AS Monaco", 377.65], ["Villarreal CF", 368.05],
  ["ACF Fiorentina", 353.25], ["Coventry City", 322.7], ["RC Strasbourg Alsace", 320.9], ["PSV Eindhoven", 306.75], ["Hull City", 295.3],
  ["Eintracht Frankfurt", 293.15], ["Real Sociedad", 291.8], ["TSG 1899 Hoffenheim", 287.55], ["West Ham United", 278.7], ["Beşiktaş JK", 273.5],
  ["Olympique Lyon", 264.45], ["SS Lazio", 262.05], ["Fenerbahce", 261.2], ["Real Betis Balompié", 258.1], ["Stade Rennais FC", 253.4],
  ["LOSC Lille", 253.3], ["Wolverhampton Wanderers", 248.65], ["Feyenoord Rotterdam", 245.23], ["SC Freiburg", 244.2], ["RC Lens", 243],
  ["Al-Hilal SFC", 240.03], ["Club Brugge KV", 238.2], ["Ajax Amsterdam", 230.45], ["Athletic Bilbao", 229.8], ["Bologna FC 1909", 229.15],
  ["US Sassuolo", 219.1], ["Sociedade Esportiva Palmeiras", 218.58], ["CR Flamengo", 211.25], ["Shakhtar Donetsk", 197.6], ["Al-Ahli SFC", 193.9],
  ["Paris FC", 193.6], ["FC Augsburg", 192], ["Olympique Marseille", 190.35], ["Cruzeiro Esporte Clube", 185.9], ["Olympiacos Piraeus", 185.65],
  ["Trabzonspor", 184.3], ["Celta de Vigo", 180.3], ["Zenit St. Petersburg", 177.5], ["Sevilla FC", 176.8], ["Torino FC", 171.1],
  ["Genoa CFC", 165.8], ["Udinese Calcio", 161.8], ["AZ Alkmaar", 161.75], ["1.FSV Mainz 05", 159.7], ["SC Braga", 158.6],
  ["1.FC Köln", 157.7], ["Sport Club Corinthians Paulista", 156.95], ["Valencia CF", 156.5], ["Parma Calcio 1913", 156.13], ["Rangers FC", 155.55],
  ["Middlesbrough FC", 155.3], ["Southampton FC", 154.3], ["Al-Qadsiah FC", 152.13], ["Clube de Regatas Vasco da Gama", 151.05], ["OGC Nice", 150.25],
  ["Al-Ittihad Club", 147.3], ["Hamburger SV", 145], ["Cagliari Calcio", 141.85], ["RCD Espanyol Barcelona", 141.6], ["Burnley FC", 138.1],
];

/** Transfermarkt's spelling to the one our schedules and history use, where normalising does not reach. */
const ALIASES: Readonly<Record<string, string>> = {
  "Real Madrid": "Real Madrid CF", "FC Bayern Munich": "FC Bayern München", "Inter Milan": "FC Internazionale Milano",
  "Atlético de Madrid": "Club Atlético de Madrid", "Olympique Lyon": "Olympique Lyonnais", "LOSC Lille": "Lille OSC",
  "SL Benfica": "Sport Lisboa e Benfica", "Sporting CP": "Sporting Clube de Portugal", "SC Braga": "Sporting Clube de Braga",
  "Olympiacos Piraeus": "Olympiakos Piraeus", "Fenerbahce": "Fenerbahçe", "Beşiktaş JK": "Beşiktaş", "Athletic Bilbao": "Athletic Club",
  "Ajax Amsterdam": "AFC Ajax", "PSV Eindhoven": "PSV", "AZ Alkmaar": "AZ", "1.FSV Mainz 05": "1. FSV Mainz 05", "1.FC Köln": "1. FC Köln",
  "Celta de Vigo": "RC Celta de Vigo", "RCD Espanyol Barcelona": "RCD Espanyol de Barcelona", "RC Lens": "Racing Club de Lens",
  "Paris Saint-Germain": "Paris Saint-Germain FC", "Brighton & Hove Albion": "Brighton & Hove Albion FC",
};

const byName = new Map(SQUAD_VALUES.flatMap(([club, millions]) => {
  const names = [club, ALIASES[club]].filter((name): name is string => Boolean(name));
  return names.map((name) => [normalizeTeamName(name), millions] as const);
}));

/** A club's squad value, or null when it is outside the hundred most valuable. */
export const squadValue = (club: string) => byName.get(normalizeTeamName(club)) ?? null;
