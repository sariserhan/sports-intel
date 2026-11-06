import { normalizeTeamName } from "../resolve/teams.js";

/**
 * Wikipedia article title or schedule spelling, to the name the model's history
 * uses, for clubs normalization cannot reach. Each was checked by hand.
 */
export const FORWARD_NAME_BRIDGE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "es.1": {
    "Athletic Bilbao": "Athletic Club",
    "Atlético Madrid": "Club Atlético de Madrid",
    "Deportivo de A Coruña": "RC Deportivo La Coruña",
    "RCD Espanyol": "RCD Espanyol de Barcelona",
    "Racing de Santander": "Real Racing Club de Santander",
    "Real Betis": "Real Betis Balompié",
    "Rayo Vallecano": "Rayo Vallecano de Madrid",
    "Real Sociedad": "Real Sociedad de Fútbol",
  },
  "it.1": { "Inter Milan": "FC Internazionale Milano" },
  "fr.1": { "RC Lens": "Racing Club de Lens" },
  "de.1": { "FC Bayern Munich": "FC Bayern München" },
  // Bridged towards the names history uses, since sponsors change the schedule's.
  "tr.1": {
    "Beşiktaş J.K.": "Beşiktaş",
    "Galatasaray S.K. (football)": "Galatasaray",
    "Fenerbahçe S.K. (football)": "Fenerbahçe",
    "Aytemiz Alanyaspor": "Alanyaspor",
    "Atiker Konyaspor": "Konyaspor",
    "Kasımpaşa S.K.": "Kasımpaşa SK",
    "Kasimpasa": "Kasımpaşa SK",
    "İstanbul Başakşehir F.K.": "İstanbul Başakşehir",
    "BB Erzurumspor": "Erzurumspor",
    "Erzurumspor F.K.": "Erzurumspor",
    "Amed S.F.K.": "Amed",
    "Gaziantep F.K.": "Gaziantep FK",
    "Göztepe S.K.": "Göztepe",
    "Gençlerbirligi": "Gençlerbirliği",
    "Gençlerbirliği S.K.": "Gençlerbirliği",
    "Çorum F.K.": "Çorum",
    "Fatih Karagümrük S.K.": "Fatih Karagümrük",
  },
};

export function bridgeName(code: string, raw: string) {
  return FORWARD_NAME_BRIDGE[code]?.[raw] ?? raw;
}

export function matchKey(code: string, raw: string) {
  return normalizeTeamName(bridgeName(code, raw));
}
