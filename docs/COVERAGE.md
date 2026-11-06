# Coverage and missing data

Generated from the database at 2026-11-06T18:17:12.516Z by `pnpm intel report`. Do not edit by hand.

## Collected

- 54995 matches across 19 competitions and 21 season labels, 2010-07-17 to 2027-05-30.
- 51135 have a played result. 86.4% have a half-time score and 95.9% a local kickoff time.
- 0 have a UTC kickoff, because the source states no timezone and none is invented.
- 1014 raw artifacts (31.3 MiB), 1180 observations, 66899 snapshots, 1084 HTTP attempts, $0.00 spent.

## Usable by purpose

| Purpose | Results usable |
| --- | ---: |
| Research | 51135 |
| ML training | 51135 |
| Commercial | 0 |

| Rights owner | Matches | Research | ML | Commercial |
| --- | ---: | --- | --- | --- |
| espn-web | 1650 | no | no | no |
| leaguecred-seed | 4 | no | no | no |
| openfootball-country | 2610 | yes | yes | no |
| openfootball-football-json | 54995 | yes | yes | no |
| openligadb | 5962 | yes | no | no |
| wikipedia-results | 1586 | yes | yes | no |

## News

- 5951 football headlines from 1163 publishers, 2026-10-27 00:00:00+00 to 2026-11-06 16:30:00+00, across 767 15-minute windows (0 not published upstream).
- 4347 give their own publish time. The others have only the time GDELT saw them.
- 1026 claims extracted: 1026 tied to a team, 231 to a player, 1003 to an upcoming fixture, 100 from a club's own site.
- 285 Wikidata clubs, 207 linked to LeagueCred teams. 2520 players, 2690 candidate club links (not squad lists).

| Category | Certainty | Claims | With player |
| --- | --- | ---: | ---: |
| confirmed_lineup | reported | 21 | 0 |
| expected_lineup | confirmed | 2 | 0 |
| expected_lineup | reported | 139 | 2 |
| injury | confirmed | 3 | 2 |
| injury | reported | 99 | 41 |
| injury | rumored | 3 | 1 |
| manager_press | confirmed | 10 | 1 |
| manager_press | reported | 17 | 3 |
| official_announcement | confirmed | 83 | 0 |
| recovery | reported | 15 | 7 |
| recovery | rumored | 1 | 0 |
| suspension | reported | 46 | 39 |
| transfer_rumor | disputed | 1 | 0 |
| transfer_rumor | reported | 22 | 6 |
| transfer_rumor | rumored | 564 | 129 |

## Source permissions

| Source | Collected | Licence | Research | ML | Commercial | Redistribution |
| --- | --- | --- | --- | --- | --- | --- |
| openfootball-football-json | enabled | CC0-1.0 | permitted | permitted | unverified | unverified |
| leaguecred-contract | enabled | none found | prohibited | prohibited | prohibited | prohibited |
| espn-web | blocked | none found | unverified | unverified | unverified | unverified |
| leaguecred-seed | blocked | none found | prohibited | prohibited | prohibited | prohibited |
| football-data-uk | blocked | none found | unverified | unverified | unverified | unverified |
| football-data-org | blocked | none found | unverified | unverified | unverified | unverified |
| api-football | blocked | none found | unverified | unverified | unverified | unverified |
| thesportsdb | blocked | none found | unverified | unverified | unverified | unverified |
| openfootball-country | enabled | CC0-1.0 | permitted | permitted | unverified | unverified |
| wikipedia-results | enabled | CC-BY-SA-4.0 | permitted | permitted | unverified | unverified |
| the-odds-api-free | enabled | The Odds API terms | permitted | permitted | unverified | prohibited |
| openligadb | enabled | ODbL-1.0 | permitted | unverified | unverified | unverified |
| wikidata | enabled | CC0-1.0 | permitted | permitted | unverified | unverified |
| gdelt | enabled | GDELT terms: unrestricted use with citation | permitted | permitted | unverified | unverified |
| the-odds-api | blocked | none found | permitted | unverified | unverified | unverified |

## Infrastructure usage

Latest snapshot: database 97 MB, raw artifacts 29 MB, 708 requests and 2194 MB downloaded in 24 hours, 691 seconds of ingest time, $0.00 total cost.

## Missing

| Domain | Rows | Why |
| --- | ---: | --- |
| players | 2520 | Wikidata identities only: no minutes, appearances, or lineups. |
| availability_events | 0 | No source states availability directly. Injury and suspension claims live in news_events, as claims. |
| news_evidence | 5951 | Headlines and URLs from GDELT. Article bodies are never stored. |
| odds_snapshots | 0 | No free odds source with verified permission was found. football-data.co.uk has no licence; The Odds API is metered. |
| prediction_records | 12987 | No model exists. No accuracy or profitability claim can be made. |

## Source freshness

| Source | Latest data | Age (hours) | SLA (hours) | Stale | Last run |
| --- | --- | ---: | ---: | --- | --- |
| gdelt | 2026-11-06T16:30:00.000Z | 2 | 48 | no | never |
| leaguecred-contract | 2026-11-06T16:18:22.091Z | 2 | 48 | **yes** | succeeded |
| openfootball-country | 2026-11-06T18:00:12.423Z | 0 | 720 | **yes** | succeeded |
| openfootball-football-json | 2026-09-22T09:33:49.000Z | 1089 | 192 | **yes** | succeeded |
| openligadb | 2026-11-06T18:00:09.198Z | 0 | 96 | no | succeeded |
| the-odds-api-free | never | n/a | 48 | **yes** | never |
| wikidata | 2026-11-06T16:50:06.964Z | 1 | 192 | no | succeeded |
| wikipedia-results | 2026-11-06T03:09:33.000Z | 15 | 96 | no | failed |

## Quality

- 335 scores arrive in list form, read as full-time; 335 of them are 0-0.
- 0 matches have a date outside their season and are excluded from use.
- 1030 past matches have no result in the source.
- Quarantined 2: cell is not a score

## LeagueCred overlap check

LeagueCred had 1320 comparable fixtures in mapped leagues; 479 linked to an openfootball match (36.3%).

- Finished in both: 380. Scores agree: 380 (100.0%). Disagree: 0.
- List-form scores compared: 17, agreeing: 17. Of those, 0-0: 17, agreeing: 17.
- Linked but not finished in both: 99.

This covers only LeagueCred's window. It says nothing about the accuracy of earlier seasons.

| League | LeagueCred fixtures | Linked |
| --- | ---: | ---: |
| austria-bundesliga | 30 | 0 |
| belgium-jupiler-pro-league | 45 | 0 |
| brasileirao-serie-a | 216 | 213 |
| bundesliga | 18 | 18 |
| copa-libertadores | 145 | 0 |
| efl-championship | 60 | 60 |
| eredivisie | 42 | 32 |
| la-liga | 39 | 35 |
| liga-mx | 60 | 0 |
| liga-profesional-argentina | 218 | 0 |
| ligue-1 | 27 | 21 |
| major-league-soccer | 217 | 0 |
| premier-league | 30 | 30 |
| primeira-liga | 42 | 42 |
| scotland-premiership | 31 | 0 |
| serie-a | 28 | 28 |
| super-league-greece | 20 | 0 |
| super-lig | 34 | 0 |
| uefa-champions-league | 18 | 0 |

## Historical checks

A row is one version of a fixture: 54995 fixtures have 55087 versions, because a fixture gains a row when the source changes it.

- Season format audit: 168 competition seasons, 114 with a checkable format, 0 with the wrong match count, 0 duplicate pairings, 0 impossible half-time scores.
- Bundesliga against OpenLigaDB, 17 seasons: 4931 compared, 4931 agree, 0 disagree, 0 in one source only.
- Only the Bundesliga has an independent check. Other leagues pass format checks, which show completeness and not that a score is true.

## Team mapping audit

- 71 overrides, 536 resolved names.
- Same-season collisions: 1 (2019-20 Gaziantep FK: Gaziantep FK / Gazişehir Gaziantep FK).
- Country mismatches: 0. Ambiguous override targets: 0. Unused overrides: 0.
- Unresolved: 228 with no similar LeagueCred team, 17 with a similar name, kept apart pending review:

  - FC Blau Weiß Linz: similar to LASK Linz
  - SK Austria Klagenfurt: similar to Austria Vienna, Austria Lustenau
  - Eintracht Braunschweig: similar to Eintracht Frankfurt
  - Fortuna Düsseldorf: similar to Fortuna Sittard
  - CA Boston River (URU): similar to Boston Red Sox, Boston Bruins, Boston Celtics
  - San Antonio Bulo Bulo (BOL): similar to San Antonio Spurs
  - Sheffield Wednesday: similar to Sheffield United
  - Sheffield Wednesday FC: similar to Sheffield United
  - Córdoba CF: similar to Instituto (Córdoba), Central Córdoba (Santiago del Estero), Belgrano (Córdoba)
  - Arsenal de Sarandí: similar to Arsenal
  - Estudiantes: similar to Estudiantes de La Plata, Estudiantes de Río Cuarto
  - Godoy Cruz: similar to Cruz Azul
  - San Martín de Tucumán: similar to Atlético Tucumán
  - Vitória Setúbal: similar to Vitória, Vitória de Guimaraes
  - BSC Young Boys (SUI): similar to Newells Old Boys
  - CSKA Moskva (RUS): similar to CSKA Sofia
  - Dinamo Kiev (UKR): similar to Dinamo Zagreb

## LeagueCred identities and fixtures

Observed fixture range: 2026-01-22 to 2026-10-15.

- league: 175
- membership: 647
- season: 175
- team: 562
- team_alias: 968
- fixtures, espn-web, finished: 1289
- fixtures, espn-web, live: 16
- fixtures, espn-web, postponed: 5
- fixtures, espn-web, scheduled: 340
- fixtures, leaguecred-seed, scheduled: 4

## Team name resolution

| State | Method | Names |
| --- | --- | ---: |
| ambiguous | normalized_exact_v1 | 2 |
| resolved | manual_override_v1 | 78 |
| resolved | normalized_exact_v1 | 458 |
| unresolved | normalized_exact_v1 | 243 |

Not resolved, so these names are not linked to a LeagueCred team:

- **austria-bundesliga**: 1. Wiener Neustädter SC, FC Admira Wacker, FC Blau Weiß Linz, FC Trenkwalder Admira, FC Wacker Innsbruck, KSV Superfund, Kapfenberger SV 1919, SC Magna Wiener Neustadt, SK Austria Klagenfurt, SKN St. Pölten, SV Grödig, SV Mattersburg
- **belgium-jupiler-pro-league**: FCV Dender EH, K Beerschot VA, KAS Eupen, KV Oostende, Royal Excel Mouscron, Sporting Lokeren
- **brasileirao-serie-a**: Atlético Goianiense, Avaí SC, CSA AL, Ceará CE, Ceará SC, EC Juventude, Fortaleza CE, Fortaleza EC, Goiás GO, SC Recife, Sport Recife PE
- **bundesliga**: 1. FC Heidenheim 1846, 1. FC Kaiserslautern, 1. FC Nürnberg, Arminia Bielefeld, Eintracht Braunschweig, FC Ingolstadt 04, FC St. Pauli, FC St. Pauli 1910, Fortuna Düsseldorf, Hannover 96, Hertha BSC, Holstein Kiel, SV Darmstadt 98, SpVgg Greuther Fürth, SpVgg Greuther Fürth 1903, VfL Bochum 1848, VfL Wolfsburg
- **copa-libertadores**: CA Boston River (URU), CA Bucaramanga (COL), CD Blooming (BOL), CD Iquique (CHI), CD Nublense (CHI), CDC Atlético Nacional (COL), CF Universidad de Chile (CHI), CSCyD El Nacional (ECU), CSD Colo-Colo (CHI), Club Nacional (PAR) (ambiguous), Club Nacional de Football (URU) (ambiguous), Defensor SC (URU), FBC Melgar (PER), Fortaleza EC (BRA), Monagas SC (VEN), Olimpia Asuncion (PAR), San Antonio Bulo Bulo (BOL), Universidad Central de Venezuela FC (VEN)
- **efl-championship**: Barnsley FC, Blackpool FC, Doncaster Rovers, Huddersfield Town, Huddersfield Town AFC, Leicester City, Leicester City FC, Luton Town, Luton Town FC, Milton Keynes Dons, Oxford United FC, Peterborough United, Peterborough United FC, Plymouth Argyle FC, Reading FC, Rotherham United, Rotherham United FC, Scunthorpe United, Sheffield Wednesday, Sheffield Wednesday FC, Wigan Athletic, Wigan Athletic FC, Wycombe Wanderers FC, Yeovil Town
- **eredivisie**: AZ, Almere City FC, De Graafschap, FC Emmen, FC Volendam, Heracles Almelo, NAC Breda, NEC, RKC Waalwijk, SBV Vitesse, VVV-Venlo, Vitesse
- **la-liga**: CD Leganés, Cádiz CF, Córdoba CF, Deportivo La Coruña, Girona FC, Granada CF, RC Deportivo La Coruña, RCD Mallorca, Real Oviedo, Real Valladolid, Real Valladolid CF, Real Zaragoza, SD Eibar, SD Huesca, Sporting Gijón, UD Almería, UD Las Palmas
- **liga-mx**: CD Veracruz, Gallos Blancos, Lobos BUAP, Mazatlán FC, Monarcas Morelia
- **liga-profesional-argentina**: Arsenal de Sarandí, Colón de Santa Fe, Estudiantes, Godoy Cruz, Patronato de Paraná, San Martín de San Juan, San Martín de Tucumán
- **ligue-1**: AC Ajaccio, AS Nancy Lorraine, AS Saint-Étienne, Amiens SC, Clermont Foot 63, Dijon FCO, EA Guingamp, FC Metz, FC Nantes, Gazélec FC Ajaccio, Girondins Bordeaux, Montpellier HSC, Nîmes Olympique, Olympique Lyonnais, SC Bastia, SM Caen, Stade Brestois 29, Stade de Reims, Évian Thonon Gaillard
- **premier-league**: Blackpool FC, Huddersfield Town, Leicester City, Leicester City FC, Luton Town FC, Reading FC, Wigan Athletic
- **primeira-liga**: AVS, Belenenses SAD, Boavista, Boavista FC, CD Aves, CD Feirense, CD Tondela, FC Vizela, GD Chaves, Paços de Ferreira, Portimonense SC, SC Farense, Vitória Setúbal
- **scotland-premiership**: Hamilton Academical, Livingston FC, Ross County FC
- **serie-a**: AC Cesena, AC Pisa 1909, AS Livorno, Benevento Calcio, Brescia Calcio, Calcio Catania, Carpi FC, Chievo Verona, Delfino Pescara, Empoli FC, FC Crotone, Hellas Verona, Hellas Verona FC, SPAL 2013 Ferrara, Sampdoria, Spezia Calcio, UC Sampdoria, US Cremonese, US Palermo, US Salernitana 1919
- **super-league-greece**: AE Kifisias, AE Lárissa, AEK Athen, Apollon Smyrnis, GS Kallithea, Lamia, OFI Heraklion, Olympiakos Piraeus, PAS Giannina, Panionios GSS, Panserraikos, Xanthi FC
- **super-lig**: Adana Demirspor, Akhisar Belediyespor, BB Erzurumspor, Bodrum FK, Bursaspor, Denizlispor, Fatih Karagümrük, Hatayspor, Kayserispor, MKE Ankaragücü, Sivasspor, Yeni Malatyaspor
- **uefa-champions-league**: AEK Athen (GRE), APOEL Nikosia (CYP), BATE Borisov (BLR), BSC Young Boys (SUI), CFR Cluj (ROU), CSKA Moskva (RUS), Crvena Zvezda (SRB), Dinamo Kiev (UKR), FC Basel 1893 (SUI), FC Steaua Bucureşti (ROU), FK Astana (KAZ), FK Crvena Zvezda (SRB), FK Rostov (RUS), Girona FC (ESP), Legia Warszawa (POL), Leicester City (ENG), Lokomotiv Moskva (RUS), Maccabi Tel Aviv (ISR), Malmö FF (SWE), Montpellier HSC (FRA), NK Maribor (SVN), Olympiakos Piraeus (GRE), Olympique Lyonnais (FRA), Oţelul Galaţi (ROU), PFC Ludogorets Razgrad (BUL), Qarabağ FK (AZE), Spartak Moskva (RUS), Stade Brestois 29 (FRA), VfL Wolfsburg (GER), Zenit St. Petersburg (RUS)

## Per season

| Code | Season | Matches | Finished | Scheduled | No result | Not played | Awarded | HT | Time | Bad date |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ar.1 | 2018-19 | 325 | 325 | 0 | 0 | 0 | 0 | 283 | 325 | 0 |
| ar.1 | 2019-20 | 276 | 276 | 0 | 0 | 0 | 0 | 252 | 276 | 0 |
| ar.1 | 2025 | 240 | 240 | 0 | 0 | 0 | 0 | 206 | 240 | 0 |
| at.1 | 2010-11 | 180 | 179 | 0 | 0 | 0 | 1 | 166 | 180 | 0 |
| at.1 | 2011-12 | 180 | 180 | 0 | 0 | 0 | 0 | 154 | 180 | 0 |
| at.1 | 2012-13 | 180 | 179 | 0 | 0 | 0 | 1 | 169 | 180 | 0 |
| at.1 | 2013-14 | 180 | 180 | 0 | 0 | 0 | 0 | 171 | 180 | 0 |
| at.1 | 2014-15 | 180 | 180 | 0 | 0 | 0 | 0 | 167 | 180 | 0 |
| at.1 | 2015-16 | 180 | 180 | 0 | 0 | 0 | 0 | 168 | 180 | 0 |
| at.1 | 2016-17 | 180 | 180 | 0 | 0 | 0 | 0 | 175 | 180 | 0 |
| at.1 | 2017-18 | 180 | 180 | 0 | 0 | 0 | 0 | 164 | 180 | 0 |
| at.1 | 2018-19 | 195 | 195 | 0 | 0 | 0 | 0 | 180 | 195 | 0 |
| at.1 | 2019-20 | 195 | 195 | 0 | 0 | 0 | 0 | 188 | 195 | 0 |
| at.1 | 2020-21 | 195 | 195 | 0 | 0 | 0 | 0 | 180 | 195 | 0 |
| at.1 | 2021-22 | 195 | 195 | 0 | 0 | 0 | 0 | 185 | 195 | 0 |
| at.1 | 2022-23 | 195 | 195 | 0 | 0 | 0 | 0 | 186 | 195 | 0 |
| at.1 | 2023-24 | 195 | 195 | 0 | 0 | 0 | 0 | 176 | 195 | 0 |
| at.1 | 2024-25 | 195 | 194 | 0 | 1 | 0 | 0 | 177 | 195 | 0 |
| at.1 | 2025-26 | 132 | 71 | 0 | 61 | 0 | 0 | 67 | 102 | 0 |
| be.1 | 2018-19 | 270 | 269 | 0 | 0 | 0 | 1 | 249 | 270 | 0 |
| be.1 | 2019-20 | 240 | 232 | 0 | 0 | 8 | 0 | 219 | 232 | 0 |
| be.1 | 2020-21 | 330 | 330 | 0 | 0 | 0 | 0 | 315 | 330 | 0 |
| be.1 | 2024-25 | 313 | 313 | 0 | 0 | 0 | 0 | 285 | 313 | 0 |
| be.1 | 2025-26 | 240 | 104 | 0 | 136 | 0 | 0 | 97 | 160 | 0 |
| br.1 | 2019 | 380 | 380 | 0 | 0 | 0 | 0 | 345 | 380 | 0 |
| br.1 | 2020 | 380 | 380 | 0 | 0 | 0 | 0 | 348 | 380 | 0 |
| br.1 | 2025 | 380 | 380 | 0 | 0 | 0 | 0 | 353 | 380 | 0 |
| br.1 | 2026 | 380 | 277 | 102 | 0 | 1 | 0 | 261 | 299 | 0 |
| copa.l | 2025 | 155 | 154 | 0 | 0 | 1 | 0 | 140 | 154 | 0 |
| de.1 | 2010-11 | 306 | 306 | 0 | 0 | 0 | 0 | 292 | 306 | 0 |
| de.1 | 2011-12 | 306 | 306 | 0 | 0 | 0 | 0 | 284 | 306 | 0 |
| de.1 | 2012-13 | 306 | 306 | 0 | 0 | 0 | 0 | 286 | 306 | 0 |
| de.1 | 2013-14 | 306 | 306 | 0 | 0 | 0 | 0 | 293 | 306 | 0 |
| de.1 | 2014-15 | 306 | 306 | 0 | 0 | 0 | 0 | 278 | 306 | 0 |
| de.1 | 2015-16 | 306 | 306 | 0 | 0 | 0 | 0 | 282 | 306 | 0 |
| de.1 | 2016-17 | 306 | 306 | 0 | 0 | 0 | 0 | 287 | 306 | 0 |
| de.1 | 2017-18 | 306 | 306 | 0 | 0 | 0 | 0 | 285 | 306 | 0 |
| de.1 | 2018-19 | 306 | 306 | 0 | 0 | 0 | 0 | 289 | 306 | 0 |
| de.1 | 2019-20 | 306 | 306 | 0 | 0 | 0 | 0 | 294 | 306 | 0 |
| de.1 | 2020-21 | 306 | 306 | 0 | 0 | 0 | 0 | 288 | 306 | 0 |
| de.1 | 2021-22 | 306 | 306 | 0 | 0 | 0 | 0 | 290 | 306 | 0 |
| de.1 | 2022-23 | 306 | 306 | 0 | 0 | 0 | 0 | 291 | 306 | 0 |
| de.1 | 2023-24 | 306 | 306 | 0 | 0 | 0 | 0 | 293 | 306 | 0 |
| de.1 | 2024-25 | 306 | 305 | 0 | 0 | 0 | 1 | 283 | 306 | 0 |
| de.1 | 2025-26 | 306 | 306 | 0 | 0 | 0 | 0 | 294 | 306 | 0 |
| de.1 | 2026-27 | 306 | 36 | 270 | 0 | 0 | 0 | 33 | 108 | 0 |
| en.1 | 2010-11 | 380 | 380 | 0 | 0 | 0 | 0 | 355 | 380 | 0 |
| en.1 | 2011-12 | 380 | 380 | 0 | 0 | 0 | 0 | 353 | 380 | 0 |
| en.1 | 2012-13 | 380 | 380 | 0 | 0 | 0 | 0 | 345 | 380 | 0 |
| en.1 | 2013-14 | 380 | 380 | 0 | 0 | 0 | 0 | 353 | 380 | 0 |
| en.1 | 2014-15 | 380 | 380 | 0 | 0 | 0 | 0 | 349 | 380 | 0 |
| en.1 | 2015-16 | 380 | 380 | 0 | 0 | 0 | 0 | 348 | 380 | 0 |
| en.1 | 2016-17 | 380 | 380 | 0 | 0 | 0 | 0 | 353 | 380 | 0 |
| en.1 | 2017-18 | 380 | 380 | 0 | 0 | 0 | 0 | 348 | 380 | 0 |
| en.1 | 2018-19 | 380 | 380 | 0 | 0 | 0 | 0 | 358 | 380 | 0 |
| en.1 | 2019-20 | 380 | 380 | 0 | 0 | 0 | 0 | 359 | 380 | 0 |
| en.1 | 2020-21 | 380 | 380 | 0 | 0 | 0 | 0 | 350 | 380 | 0 |
| en.1 | 2021-22 | 380 | 380 | 0 | 0 | 0 | 0 | 358 | 380 | 0 |
| en.1 | 2022-23 | 380 | 380 | 0 | 0 | 0 | 0 | 357 | 380 | 0 |
| en.1 | 2023-24 | 380 | 380 | 0 | 0 | 0 | 0 | 369 | 380 | 0 |
| en.1 | 2024-25 | 380 | 380 | 0 | 0 | 0 | 0 | 364 | 380 | 0 |
| en.1 | 2025-26 | 380 | 380 | 0 | 0 | 0 | 0 | 353 | 380 | 0 |
| en.1 | 2026-27 | 380 | 50 | 330 | 0 | 0 | 0 | 45 | 380 | 0 |
| en.2 | 2010-11 | 552 | 552 | 0 | 0 | 0 | 0 | 512 | 552 | 0 |
| en.2 | 2011-12 | 552 | 552 | 0 | 0 | 0 | 0 | 511 | 552 | 0 |
| en.2 | 2012-13 | 552 | 552 | 0 | 0 | 0 | 0 | 515 | 552 | 0 |
| en.2 | 2013-14 | 552 | 552 | 0 | 0 | 0 | 0 | 512 | 552 | 0 |
| en.2 | 2014-15 | 552 | 552 | 0 | 0 | 0 | 0 | 506 | 552 | 0 |
| en.2 | 2015-16 | 552 | 552 | 0 | 0 | 0 | 0 | 495 | 552 | 0 |
| en.2 | 2018-19 | 552 | 551 | 0 | 0 | 0 | 1 | 512 | 552 | 0 |
| en.2 | 2019-20 | 552 | 552 | 0 | 0 | 0 | 0 | 520 | 552 | 0 |
| en.2 | 2020-21 | 552 | 552 | 0 | 0 | 0 | 0 | 499 | 552 | 0 |
| en.2 | 2021-22 | 557 | 557 | 0 | 0 | 0 | 0 | 513 | 557 | 0 |
| en.2 | 2022-23 | 557 | 557 | 0 | 0 | 0 | 0 | 508 | 557 | 0 |
| en.2 | 2023-24 | 557 | 557 | 0 | 0 | 0 | 0 | 520 | 557 | 0 |
| en.2 | 2024-25 | 557 | 557 | 0 | 0 | 0 | 0 | 513 | 557 | 0 |
| en.2 | 2025-26 | 557 | 557 | 0 | 0 | 0 | 0 | 520 | 557 | 0 |
| en.2 | 2026-27 | 552 | 95 | 457 | 0 | 0 | 0 | 88 | 288 | 0 |
| es.1 | 2012-13 | 380 | 380 | 0 | 0 | 0 | 0 | 355 | 380 | 0 |
| es.1 | 2013-14 | 380 | 380 | 0 | 0 | 0 | 0 | 348 | 380 | 0 |
| es.1 | 2014-15 | 380 | 380 | 0 | 0 | 0 | 0 | 350 | 380 | 0 |
| es.1 | 2015-16 | 380 | 380 | 0 | 0 | 0 | 0 | 355 | 380 | 0 |
| es.1 | 2016-17 | 380 | 380 | 0 | 0 | 0 | 0 | 353 | 380 | 0 |
| es.1 | 2017-18 | 380 | 380 | 0 | 0 | 0 | 0 | 352 | 380 | 0 |
| es.1 | 2018-19 | 380 | 380 | 0 | 0 | 0 | 0 | 352 | 380 | 0 |
| es.1 | 2019-20 | 380 | 380 | 0 | 0 | 0 | 0 | 347 | 380 | 0 |
| es.1 | 2020-21 | 380 | 380 | 0 | 0 | 0 | 0 | 350 | 380 | 0 |
| es.1 | 2021-22 | 380 | 380 | 0 | 0 | 0 | 0 | 337 | 380 | 0 |
| es.1 | 2022-23 | 380 | 380 | 0 | 0 | 0 | 0 | 354 | 380 | 0 |
| es.1 | 2023-24 | 380 | 380 | 0 | 0 | 0 | 0 | 349 | 380 | 0 |
| es.1 | 2024-25 | 380 | 370 | 0 | 10 | 0 | 0 | 350 | 380 | 0 |
| es.1 | 2025-26 | 380 | 380 | 0 | 0 | 0 | 0 | 365 | 380 | 0 |
| es.1 | 2026-27 | 380 | 69 | 311 | 0 | 0 | 0 | 64 | 90 | 0 |
| fr.1 | 2014-15 | 380 | 380 | 0 | 0 | 0 | 0 | 346 | 380 | 0 |
| fr.1 | 2015-16 | 380 | 380 | 0 | 0 | 0 | 0 | 346 | 380 | 0 |
| fr.1 | 2016-17 | 380 | 379 | 0 | 0 | 0 | 1 | 350 | 380 | 0 |
| fr.1 | 2017-18 | 380 | 380 | 0 | 0 | 0 | 0 | 359 | 380 | 0 |
| fr.1 | 2018-19 | 380 | 380 | 0 | 0 | 0 | 0 | 348 | 380 | 0 |
| fr.1 | 2019-20 | 380 | 279 | 0 | 0 | 101 | 0 | 258 | 279 | 0 |
| fr.1 | 2020-21 | 380 | 380 | 0 | 0 | 0 | 0 | 354 | 380 | 0 |
| fr.1 | 2021-22 | 380 | 380 | 0 | 0 | 0 | 0 | 356 | 380 | 0 |
| fr.1 | 2022-23 | 380 | 380 | 0 | 0 | 0 | 0 | 354 | 380 | 0 |
| fr.1 | 2023-24 | 306 | 306 | 0 | 0 | 0 | 0 | 279 | 306 | 0 |
| fr.1 | 2024-25 | 306 | 305 | 0 | 0 | 0 | 1 | 291 | 306 | 0 |
| fr.1 | 2025-26 | 306 | 305 | 0 | 0 | 1 | 0 | 282 | 306 | 0 |
| fr.1 | 2026-27 | 306 | 45 | 261 | 0 | 0 | 0 | 41 | 114 | 0 |
| gr.1 | 2018-19 | 240 | 239 | 0 | 0 | 0 | 1 | 216 | 240 | 0 |
| gr.1 | 2019-20 | 240 | 240 | 0 | 0 | 0 | 0 | 210 | 240 | 0 |
| gr.1 | 2020-21 | 240 | 240 | 0 | 0 | 0 | 0 | 214 | 240 | 0 |
| gr.1 | 2024-25 | 236 | 236 | 0 | 0 | 0 | 0 | 218 | 236 | 0 |
| gr.1 | 2025-26 | 182 | 62 | 0 | 119 | 1 | 0 | 61 | 104 | 0 |
| it.1 | 2013-14 | 380 | 380 | 0 | 0 | 0 | 0 | 357 | 380 | 0 |
| it.1 | 2014-15 | 380 | 380 | 0 | 0 | 0 | 0 | 350 | 380 | 0 |
| it.1 | 2015-16 | 380 | 380 | 0 | 0 | 0 | 0 | 349 | 380 | 0 |
| it.1 | 2016-17 | 380 | 379 | 0 | 0 | 0 | 1 | 360 | 380 | 0 |
| it.1 | 2017-18 | 380 | 380 | 0 | 0 | 0 | 0 | 352 | 380 | 0 |
| it.1 | 2018-19 | 380 | 380 | 0 | 0 | 0 | 0 | 346 | 380 | 0 |
| it.1 | 2019-20 | 380 | 380 | 0 | 0 | 0 | 0 | 359 | 380 | 0 |
| it.1 | 2020-21 | 380 | 379 | 0 | 0 | 0 | 1 | 360 | 380 | 0 |
| it.1 | 2021-22 | 380 | 380 | 0 | 0 | 0 | 0 | 358 | 380 | 0 |
| it.1 | 2022-23 | 380 | 380 | 0 | 0 | 0 | 0 | 360 | 380 | 0 |
| it.1 | 2023-24 | 380 | 380 | 0 | 0 | 0 | 0 | 350 | 380 | 0 |
| it.1 | 2024-25 | 380 | 370 | 0 | 10 | 0 | 0 | 342 | 380 | 0 |
| it.1 | 2025-26 | 380 | 380 | 0 | 0 | 0 | 0 | 344 | 380 | 0 |
| it.1 | 2026-27 | 380 | 50 | 330 | 0 | 0 | 0 | 50 | 120 | 0 |
| mls | 2025 | 510 | 164 | 0 | 346 | 0 | 0 | 146 | 510 | 0 |
| mx.1 | 2018-19 | 334 | 334 | 0 | 0 | 0 | 0 | 314 | 334 | 0 |
| mx.1 | 2019-20 | 338 | 275 | 0 | 0 | 63 | 0 | 265 | 275 | 0 |
| mx.1 | 2020-21 | 342 | 341 | 0 | 0 | 0 | 1 | 316 | 342 | 0 |
| mx.1 | 2024-25 | 340 | 340 | 0 | 0 | 0 | 0 | 315 | 340 | 0 |
| nl.1 | 2018-19 | 306 | 306 | 0 | 0 | 0 | 0 | 294 | 306 | 0 |
| nl.1 | 2019-20 | 306 | 232 | 0 | 0 | 74 | 0 | 218 | 232 | 0 |
| nl.1 | 2020-21 | 306 | 306 | 0 | 0 | 0 | 0 | 290 | 306 | 0 |
| nl.1 | 2021-22 | 306 | 306 | 0 | 0 | 0 | 0 | 291 | 306 | 0 |
| nl.1 | 2022-23 | 306 | 306 | 0 | 0 | 0 | 0 | 281 | 306 | 0 |
| nl.1 | 2023-24 | 306 | 306 | 0 | 0 | 0 | 0 | 291 | 306 | 0 |
| nl.1 | 2024-25 | 306 | 306 | 0 | 0 | 0 | 0 | 294 | 306 | 0 |
| nl.1 | 2025-26 | 306 | 305 | 0 | 0 | 1 | 0 | 295 | 306 | 0 |
| nl.1 | 2026-27 | 306 | 63 | 243 | 0 | 0 | 0 | 62 | 206 | 0 |
| pt.1 | 2018-19 | 306 | 306 | 0 | 0 | 0 | 0 | 286 | 306 | 0 |
| pt.1 | 2019-20 | 306 | 306 | 0 | 0 | 0 | 0 | 282 | 306 | 0 |
| pt.1 | 2020-21 | 306 | 306 | 0 | 0 | 0 | 0 | 278 | 306 | 0 |
| pt.1 | 2021-22 | 306 | 306 | 0 | 0 | 0 | 0 | 285 | 306 | 0 |
| pt.1 | 2022-23 | 306 | 306 | 0 | 0 | 0 | 0 | 287 | 306 | 0 |
| pt.1 | 2023-24 | 306 | 306 | 0 | 0 | 0 | 0 | 287 | 306 | 0 |
| pt.1 | 2024-25 | 306 | 306 | 0 | 0 | 0 | 0 | 287 | 306 | 0 |
| pt.1 | 2025-26 | 306 | 306 | 0 | 0 | 0 | 0 | 287 | 306 | 0 |
| pt.1 | 2026-27 | 306 | 62 | 243 | 0 | 1 | 0 | 58 | 107 | 0 |
| sco.1 | 2018-19 | 198 | 198 | 0 | 0 | 0 | 0 | 183 | 198 | 0 |
| sco.1 | 2019-20 | 198 | 179 | 0 | 0 | 19 | 0 | 163 | 179 | 0 |
| sco.1 | 2020-21 | 198 | 198 | 0 | 0 | 0 | 0 | 181 | 198 | 0 |
| sco.1 | 2024-25 | 228 | 228 | 0 | 0 | 0 | 0 | 218 | 228 | 0 |
| sco.1 | 2025-26 | 198 | 63 | 0 | 135 | 0 | 0 | 58 | 144 | 0 |
| tr.1 | 2018-19 | 306 | 306 | 0 | 0 | 0 | 0 | 282 | 306 | 0 |
| tr.1 | 2019-20 | 306 | 306 | 0 | 0 | 0 | 0 | 290 | 306 | 0 |
| tr.1 | 2020-21 | 420 | 420 | 0 | 0 | 0 | 0 | 382 | 420 | 0 |
| tr.1 | 2024-25 | 342 | 337 | 0 | 4 | 0 | 1 | 312 | 342 | 0 |
| tr.1 | 2025-26 | 306 | 99 | 0 | 207 | 0 | 0 | 90 | 144 | 0 |
| uefa.cl | 2011-12 | 125 | 125 | 0 | 0 | 0 | 0 | 116 | 125 | 0 |
| uefa.cl | 2012-13 | 125 | 125 | 0 | 0 | 0 | 0 | 120 | 125 | 0 |
| uefa.cl | 2013-14 | 125 | 125 | 0 | 0 | 0 | 0 | 119 | 125 | 0 |
| uefa.cl | 2014-15 | 125 | 125 | 0 | 0 | 0 | 0 | 117 | 125 | 0 |
| uefa.cl | 2015-16 | 125 | 125 | 0 | 0 | 0 | 0 | 115 | 125 | 0 |
| uefa.cl | 2016-17 | 125 | 125 | 0 | 0 | 0 | 0 | 115 | 125 | 0 |
| uefa.cl | 2017-18 | 125 | 125 | 0 | 0 | 0 | 0 | 118 | 125 | 0 |
| uefa.cl | 2018-19 | 125 | 125 | 0 | 0 | 0 | 0 | 118 | 125 | 0 |
| uefa.cl | 2019-20 | 119 | 119 | 0 | 0 | 0 | 0 | 115 | 119 | 0 |
| uefa.cl | 2024-25 | 189 | 188 | 0 | 1 | 0 | 0 | 179 | 189 | 0 |
