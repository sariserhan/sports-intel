/**
 * Hand-reviewed mappings for names normalization cannot reach, reviewed
 * 2026-11-06. Keys are openfootball names without any "(ENG)" country suffix;
 * values are the exact LeagueCred team name. Scoped by league slug, "*" for all.
 *
 * An entry goes here only when it is one club beyond argument. "Estudiantes" and
 * "Arsenal de Sarandí" are absent on purpose: the first could be two clubs, and
 * LeagueCred's "Arsenal" is the English one.
 */
export const TEAM_OVERRIDES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "*": {
    "Austria Wien": "Austria Vienna",
    "Rapid Wien": "Rapid Vienna",
    "SCR Altach": "SC Rheindorf Altach",
    "WSG Tirol": "WSG Swarovski Tirol",
    "Royal Antwerp FC": "Antwerp",
    "Sint-Truidense VV": "Sint-Truidense",
    "Sporting Charleroi": "Royal Charleroi SC",
    "Athletico Paranaense": "Athletico-PR",
    "CA Paranaense": "Athletico-PR",
    "Atlético Mineiro": "Atlético-MG",
    "CA Mineiro": "Atlético-MG",
    "Bahia BA": "Bahia",
    "Chapecoense AF": "Chapecoense",
    "Clube do Remo": "Remo",
    "Corinthians SP": "Corinthians",
    "SC Corinthians Paulista": "Corinthians",
    "Coritiba PR": "Coritiba",
    "Fluminense RJ": "Fluminense",
    "Grêmio Porto Alegre": "Grêmio",
    "RB Bragantino": "Red Bull Bragantino",
    "Vasco da Gama RJ": "Vasco da Gama",
    "Bor. Mönchengladbach": "Borussia Mönchengladbach",
    "Hamburger SV": "Hamburg SV",
    "Deportivo Alavés": "Alavés",
    "Espanyol Barcelona": "Espanyol",
    "RCD Espanyol de Barcelona": "Espanyol",
    "Rayo Vallecano de Madrid": "Rayo Vallecano",
    "Real Racing Club de Santander": "Racing Santander",
    "SBV Excelsior": "Excelsior",
    "SC Cambuur-Leeuwarden": "SC Cambuur",
    "Willem II Tilburg": "Willem II",
    "Atlas Guadalajara": "Atlas",
    "Deportivo Guadalajara": "Guadalajara",
    "Deportivo Toluca": "Toluca",
    "UANL Tigres": "Tigres UANL",
    "Newell's Old Boys": "Newells Old Boys",
    "Central Córdoba SdE": "Central Córdoba (Santiago del Estero)",
    "Angers SCO": "Angers",
    "ES Troyes AC": "Troyes",
    "ESTAC Troyes": "Troyes",
    "Olympique Marseille": "Marseille",
    "Olympique de Marseille": "Marseille",
    "RC Strasbourg Alsace": "Strasbourg",
    "New York RB": "Red Bull New York",
    "CF Estrela da Amadora": "Estrela",
    "CS Marítimo": "Maritimo",
    "GD Estoril": "Estoril",
    "GD Estoril Praia": "Estoril",
    "SL Benfica": "Benfica",
    "Sport Lisboa e Benfica": "Benfica",
    "Sporting Braga": "Braga",
    "Sporting Clube de Braga": "Braga",
    "ACF Fiorentina": "Fiorentina",
    "Atalanta BC": "Atalanta",
    "Genoa CFC": "Genoa",
    "Lazio Roma": "Lazio",
    "Aris Saloniki": "Aris",
    "PAOK Saloniki": "PAOK",
    "Atiker Konyaspor": "Konyaspor",
    "Gazişehir Gaziantep FK": "Gaziantep FK",
    "AC Sparta Praha": "Sparta Prague",
    "GNK Dinamo Zagreb": "Dinamo Zagreb",
    "CAR Independiente del Valle": "Independiente del Valle",
    "Club Libertad Asuncion": "Libertad",
    "Club Universitario de Deportes": "Universitario",
    "CS Cristal": "Sporting Cristal",
    "CD Tolima": "Deportes Tolima",
  },
  // Wikidata labels. Scoped, because each rests on the league's club list.
  "serie-a": { "Inter Milan": "Internazionale" },
  "la-liga": { "Club Atlético Osasuna": "Osasuna", "Deportivo de A Coruña": "Deportivo" },
  "copa-libertadores": {
    "CA Talleres": "Talleres (Córdoba)",
  },
};

/**
 * Names that must stay unresolved although they appear to match. Two clubs called
 * Nacional played the 2025 Copa Libertadores, and LeagueCred's Nacional has no
 * country to tell them apart, so a match on the name proves nothing.
 */
export const NEVER_RESOLVE: ReadonlySet<string> = new Set(["Club Nacional", "Club Nacional de Football"]);
