/** openfootball file code to LeagueCred league slug. Verified against the contract at resolve time. */
export const COMPETITION_TO_LEAGUE: Readonly<Record<string, string>> = {
  "en.1": "premier-league",
  "en.2": "efl-championship",
  "de.1": "bundesliga",
  "es.1": "la-liga",
  "it.1": "serie-a",
  "fr.1": "ligue-1",
  "nl.1": "eredivisie",
  "pt.1": "primeira-liga",
  "tr.1": "super-lig",
  "be.1": "belgium-jupiler-pro-league",
  "sco.1": "scotland-premiership",
  "gr.1": "super-league-greece",
  "at.1": "austria-bundesliga",
  "mx.1": "liga-mx",
  "br.1": "brasileirao-serie-a",
  "ar.1": "liga-profesional-argentina",
  mls: "major-league-soccer",
  "uefa.cl": "uefa-champions-league",
  "copa.l": "copa-libertadores",
  // Second divisions (16 Dec): collected for their own study only (STUDY_COMPETITIONS).
  "en.3": "efl-league-one",
  "de.2": "2-bundesliga",
  "es.2": "laliga-2",
  "it.2": "serie-b",
  "fr.2": "ligue-2",
};

/**
 * Leagues collected for a model study of their own and kept out of the frozen Model: its forward history
 * (src/forward/dataset.ts) and the development and holdout exports read without them, so the published
 * forecasts and the frozen results stay exactly as validated. A league leaves this list only once it has
 * been trained and scored on a held-out season and beats the market-free baselines there.
 */
export const STUDY_COMPETITIONS: readonly string[] = ["en.3", "de.2", "es.2", "it.2", "fr.2"];
