# Statistik: Bestandsaufnahme und Plan zur Vereinheitlichung (14.12.2026)

Grundlage für die Umbauten am Statistik-Bereich. Erhoben in der laufenden App mit einer
Testgruppe (Admin + Mitglied + drei Spieler ohne Konto, 43 Partien 2025/2026, 2026 gesperrt).
Screenshots aller Ansichten stehen im Bericht, den der User als Artifact bekommen hat; dieses
Dokument hält die Ergebnisse fest, die der Code braucht.

## 1. Alle Wege zu Statistik-Zahlen (24)

| #   | Weg                                         | Komponente                       | Jahressperre | Modussperre     |
| --- | ------------------------------------------- | -------------------------------- | ------------ | --------------- |
| 1   | Statistik › Persönlich                      | `personal-stats`                 | – (eigen)    | – (eigen)       |
| 2   | Profil › Reiter „Statistiken“ (Sprung zu 1) | `profile-tab`                    | –            | –               |
| 3   | Statistik › Gruppe                          | `stats-tab`                      | ja           | ja              |
| 4   | Statistik › Gruppe › Spieler-Details        | `stats-tab` (`selectedPlayer`)   | ja           | ja              |
| 5   | Statistik › Gruppe › Rangliste antippen     | `personal-stats` (`compareWith`) | ja           | **nein**        |
| 6   | Statistik › Gruppe › Head-to-Head           | `stats-tab`                      | ja           | ja              |
| 7   | Statistik › Gruppe › Jahre vergleichen      | `stats-year-compare`             | ja           | ja              |
| 8   | Statistik › Gruppe › Jahresrückblick        | `year-review-dialog`             | teilweise    | ja              |
| 9   | Statistik › Gruppe › Gegner antippen        | `match-insights` → `profile-tab` | **nein**     | **nein**        |
| 10  | Statistik › Freunde                         | `friends-stats`                  | –            | –               |
| 11  | Statistik › Global                          | `global-stats`                   | **nein**     | –               |
| 12  | Statistik › Turniere                        | `tournament-history`             | nein         | –               |
| 13  | Profil › Decks (eigen)                      | `deck-list`                      | –            | –               |
| 14  | Profil › Gespielte Matches (eigen)          | `player-match-history`           | –            | –               |
| 15  | Gruppen-Tab › Name mit Konto                | `profile-tab`, `friend-status`   | **nein**     | nur „alle Modi“ |
| 16  | Gruppen-Tab › Name ohne Konto (NPC)         | `profile-tab`                    | **nein**     | nur „alle Modi“ |
| 17  | Gruppen-Tab › Spielerliste (Krone, Spiele)  | `group-tab`                      | ja           | –               |
| 18  | Personen-Seite › „Profil öffnen“            | `personal-stats` → `profile-tab` | **nein**     | **nein**        |
| 19  | Profil › Freunde (Bilanz je Freund)         | `friends-panel`                  | alle Jahre   | –               |
| 20  | Postfach / Kommentar / „von …“ im Stöbern   | `public_player_matches()`        | **nein**     | **nein**        |
| 21  | Deck › Performance (Meine/Alle Spiele)      | `deck-performance`               | **nein**     | **nein**        |
| 22  | Deck › Deck gegen Deck                      | `deck-matchups`                  | **nein**     | **nein**        |
| 23  | Suche › Decks (Winrate je Kachel)           | `public-deck-browser`            | **nein**     | **nein**        |
| 24  | Match-Tab › Verlauf                         | `match-tab`                      | **nein**     | **nein**        |

Die Zahlen **einer Person** stehen in neun verschiedenen Ansichten: Spieler-Details (4),
Personen-Seite (5), Persönlich (1), fremdes Profil (15), NPC-Profil (16), Freunde-Ansicht (10),
Jahresrückblick (8), Jahre vergleichen (7), Developer-Vollansicht im Profil.

## 2. Gleiche Frage, andere Zahl (gemessen)

| Frage                 | Antworten                                                           | Grund                                                             |
| --------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Spiele von Clara 2026 | Spieler-Details 20 / 25 %, NPC-Profil 6 / 17 %                      | Verlauf zählt erst ab `LIVE_TRACKING_START_DATE` (17.07.2026)     |
| Annas Bilanz 2026     | Persönlich 25 / 28 %, darunter „Gespielte Matches“ 7 / 43 %         | dieselbe Seite, zwei Grundmengen ohne Hinweis                     |
| Atraxa-Deck           | Persönlich › Decks 14 / 21 %, Deckliste und Deck-Ansicht 16 / 19 %  | Persönlich filtert aufs Jahr, Deckliste/Deck-Ansicht nie          |
| Anna gegen Ben        | Head-to-Head 7 Spiele, Profil „Du gegen“ 12 : 7 in 36               | H2H nur live erfasst, `head_to_head()` alle Partien aller Gruppen |
| Was ist „2026“        | Gruppe: Statistik-Jahr; Persönlich und Profil-Verlauf: Kalenderjahr | zwei Jahresbegriffe                                               |
| Ranglisten-Schwelle   | Gruppe: ⓘ; Global: Knopf „Spiele bis zur Qualifikation“             | Global beim Aufräumen 21.10.2026 nicht mitgezogen                 |

## 3. Regeln heute und ihre Lücken

| Regel                                                | Wirkt in                                  | Wirkt nicht in                                                                                                                             |
| ---------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Statistik-Jahre (`group_stat_years`)                 | Gruppe, Jahre vergleichen, Personen-Seite | fremdes/NPC-Profil (Du gegen, Deckliste, Matches), Deck-Performance „Alle Spiele“, Stöbern, Match-Verlauf, Global, öffentliche Match-Liste |
| Modus je Konto (`player_stat_visibility`)            | Gruppe (Modusfilter)                      | Personen-Seite, Profile (nur bei „alle Modi gesperrt“), Deck-Ansicht, Verlauf                                                              |
| Ranglisten-Schwelle (`group_qualification_settings`) | Ranglisten der Gruppe                     | Global (fest 10)                                                                                                                           |
| Personen-Seite „Alle Gruppen“                        | Partien aus allen Gruppen                 | filtert fremde Gruppen mit den Statistik-Jahren der **aktiven** Gruppe                                                                     |
| Öffentliche Match-Liste (23.09.2026)                 | jedes Profil, auch ohne Login             | kennt keine Sperre                                                                                                                         |

Alle Sperren sind Oberflächensperren; Mitglieder können die Partien über die Datenbank lesen.

## 4. Regelwerk (Vorschlag)

Begriffe: **Meine Partie** = ich habe teilgenommen (jede Gruppe, Freundesspiel). **Freigabe** =
Statistik-Jahr freigegeben **und** Modus für mein Konto nicht gesperrt. **Verwalter** = Recht
`stats.visibility` (Admin immer). **Jahr** = immer Statistik-Jahr.

- **R1 Eigenes ist immer offen:** meine Partien vollständig, alle Jahre, Modi, Gruppen.
- **R2 Andere Personen nur aus der Freigabe:** überall (Personen-Seite, Profil, Deckliste,
  Deck-Ansicht, Verlauf, Jahresrückblick).
- **R3 Gruppe nur aus der Freigabe:** Ranglisten, Übersicht, Karten/Farben, Vergleich, Meister.
- **R4 Gemeinsame Partien zählen als eigene:** „Du gegen X“ und meine Match-Liste auch im
  gesperrten Jahr; daraus entsteht keine Winrate von X.
- **R5 Verwalter sehen alles, markiert** („nur für dich sichtbar“), Developer ebenso.
- **R6 Andere Gruppen bleiben zu:** außerhalb meiner Gruppen nur Öffentliches und gemeinsame
  Partien; Global anonym.
- **R7 Eine Zahl, eine Grundmenge:** weicht eine Liste ab, steht das an der Zahl.

## 5. Stufenplan (je ein PR)

1. **Regeln an einer Stelle:** reine Datei `stats-access.ts` (+ Spec) mit
   `visibleMatches(viewer, matches)` für R1–R5; einsetzen in `deck-list`, `deck-performance`,
   `deck-matchups`, `profile-tab` (fremd/NPC), `player-match-history`, `personal-stats`
   (auch Modussperre), Jahresrückblick. Keine sichtbare Umgestaltung.
2. **Eine Personen-Seite:** Spieler-Details-Suche und Head-to-Head öffnen `personal-stats`;
   Profile bekommen „Statistik ansehen“ statt eigener Zahlenblöcke.
3. **Flache Navigation:** Statistik-Tab `Ich | Gruppe | Global`, Turniere als Abschnitt der
   Gruppe, Freunde als Abschnitt von Ich; ein Filterbalken-Baustein in `ui/`; Tour-Texte
   (`i18n/tutorial.ts`) nachziehen.
4. **Admin-Seite „Statistik verwalten“** statt drei Dialoge: Jahre als Zeitleiste, Modi für alle
   mit Ausnahmen je Person, Schwelle, „Ansehen als …“. Keine neue Tabelle.
5. **Server zieht nach:** `public_player_matches()`, `head_to_head()`, Deck-Statistik und globale
   Statistik achten auf die Freigabe (SQL-Migration, von Hand auszuführen).

## 6. Offene Entscheidungen des Users

1. Öffentliche Match-Liste fremder Profile (23.09.2026) beibehalten? Empfehlung: nur gemeinsame
   Partien und freigegebene Jahre.
2. R1 im gesperrten Jahr (eigene Winrate sichtbar)? Empfehlung: ja; der Spoiler-Schutz für sich
   selbst im Sichtbarkeits-Dialog entfällt.
3. „Du gegen X“ im gesperrten Jahr (R4)? Empfehlung: ja.
4. Global nur aus freigegebenen Jahren? Empfehlung: ja.
5. Freunde als eigener Reiter oder Abschnitt in „Ich“? Empfehlung: Abschnitt.
6. Excel-Importe im Verlauf? Empfehlung: weiter ausblenden, mit Hinweis an der Zahl.
