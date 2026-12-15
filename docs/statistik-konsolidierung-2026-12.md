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

## 4. Regelwerk (mit dem User abgestimmt, 14.12.2026)

Begriffe: **Meine Partie** = ich habe teilgenommen (jede Gruppe, Freundesspiel). **Freigabe** =
Statistik-Jahr freigegeben **und** Modus für mein Konto nicht gesperrt. **Verwalter** = Recht
`stats.visibility` (Admin immer). **Jahr** = immer Statistik-Jahr.

- **R1 Eigenes ist immer offen.** Meine Partien sehe ich vollständig: alle Jahre, Modi, Gruppen,
  Freundesspiele. Der **Spoiler-Schutz für sich selbst bleibt** (Wunsch des Users): Er deckt nur
  die Gruppen-Ansicht zu, nie die eigenen Zahlen.
- **R2 Andere Personen nur aus der Freigabe**, an jedem Ort (Personen-Seite, Profil, Deckliste,
  Deck-Ansicht, Jahresrückblick). **Match-Verlauf:** in gesperrten Jahren standardmäßig nur
  eigene Partien; der Admin kann per Schalter „Match-Verlauf trotz Sperre für alle zeigen“
  freigeben. In freigegebenen Jahren sieht jeder alle Partien der Gruppe.
- **R3 Gruppe nur aus der Freigabe:** Ranglisten, Übersicht, Karten/Farben, Jahresvergleich,
  Spielzahl je Spieler, Jahresrückblick anderer. **Krone:** Meister des zuletzt abgeschlossenen
  Jahres, getragen bis zum nächsten Abschluss (wie heute).
- **R4 Gemeinsame Partien zählen als eigene.** Head-to-Head zählt nur Partien, an denen beide
  teilnahmen, **ohne Datumsgrenze 17.07.2026**. Statistik-Tab: nur aktive Gruppe; Profil
  („Du gegen X“): alle Gruppen und Freundesspiele; beides steht an der Zahl. Eigene Duelle auch im
  gesperrten Jahr, Duelle zweier anderer Spieler nicht. Aus gemeinsamen Partien entsteht keine
  Gesamt-Winrate des anderen.
- **R5 Verwalter sehen alles, markiert:** jede gesperrte Zahl mit Schloss „nur für dich
  sichtbar“; „Ansehen als …“ auf der Admin-Seite. **Developer sieht weiter alles**, in allen
  Gruppen, ebenso markiert. Ein eingeschalteter Spoiler-Schutz (R1) gilt auch für Verwalter.
- **R6 Fremde Gruppen bleiben zu.** Ein fremdes Profil zeigt Name, Lieblingscommander,
  öffentliche Decks und Cubes, je Deck **Spiele, Siege, Winrate und Ø Siegzug über alle Jahre**.
  **Keine** Match-Liste (die öffentliche Match-Liste vom 23.09.2026 entfällt), keine Gegner,
  Farben, Karten, Gesamt-Winrate, kein „Deck gegen Deck“. **Wer mit der Person in einer Gruppe
  ist, sieht ihr Profil immer nach den Gruppenregeln**, egal über welchen Weg (kein Umweg um die
  Jahressperre über das Stöbern). **Die weltweite Statistik zählt alles**, auch gesperrte Jahre.
- **R7 Eine Frage, eine Antwort.** Jahr überall Statistik-Jahr; gleiche Frage, gleiche
  Partienmenge; bewusste Abweichungen stehen an der Zahl; ein Filter (Jahr, Format, Modus) für
  alle Zahlen einer Ansicht. Die Grenze `LIVE_TRACKING_START_DATE` (17.07.2026) gilt im
  Jahresquiz (Datums-/Reihenfolgefragen) und im Match-Verlauf. **Excel-Importe erscheinen nicht im
  Match-Verlauf** und zählen in jeder Statistik mit (Entscheidung des Users, 15.12.2026, ersetzt den
  zuerst geplanten zugeklappten Import-Block: Der Import war nur für 2026 nötig, wichtig ist, dass
  die Partien gewertet werden). So ist es bereits gebaut (`match-tab.ts`, `player-match-history.ts`).

### Wer sieht was

| Betrachter        | Eigene Partien | Andere in meiner Gruppe, freigegeben | …, gesperrt                             | Personen anderer Gruppen                              | Global |
| ----------------- | -------------- | ------------------------------------ | --------------------------------------- | ----------------------------------------------------- | ------ |
| Mitglied          | alles          | ja                                   | nur gemeinsame Partien                  | öffentliche Decks mit Deck-Zahlen, gemeinsame Partien | alles  |
| Verwalter / Admin | alles          | ja                                   | ja, markiert (außer bei Spoiler-Schutz) | wie Mitglied                                          | alles  |
| Developer         | alles          | ja                                   | ja, markiert                            | alles                                                 | alles  |
| Gast ohne Login   | –              | –                                    | –                                       | öffentliche Decks mit Deck-Zahlen                     | alles  |

## 5. Stufenplan (je ein PR)

1. **Regeln an einer Stelle:** reine Datei `stats-access.ts` (+ Spec) für R1–R5; einsetzen in
   `deck-list`, `deck-performance`, `deck-matchups`, `profile-tab` (fremd/NPC),
   `player-match-history`, `match-tab` (Verlauf, mit Admin-Schalter), `personal-stats` (auch
   Modussperre), `stats-tab` (Head-to-Head ohne Datumsgrenze, nur eigene Duelle im gesperrten
   Jahr), Jahresrückblick. Fremdes Profil nach R6 (Match-Liste raus, Deck-Zahlen mit Ø Siegzug).
2. **Eine Personen-Seite** (umgesetzt 15.12.2026): Die Spieler-Details der Gruppe sind nur noch
   eine Suche, die `personal-stats` öffnet (Bilanz je Format dorthin umgezogen); Profile von
   Gruppenmitgliedern bekommen „Statistik ansehen“, ihr Match-Verlauf bleibt (Wunsch des Users);
   Gegner in den Spiel-Analysen der Personen-Seite öffnen deren Personen-Seite statt des Profils.
   Head-to-Head zweier beliebiger Spieler bleibt als Werkzeug in der Gruppen-Ansicht.
3. **Flache Navigation** (aufgeteilt in drei PRs; 3a umgesetzt 15.12.2026: oben `Persönlich |
   Gruppe | Global` (Bezeichnung „Persönlich“ statt „Ich“, Wunsch des Users), Gruppe mit
   Unterreitern `Übersicht | Turniere`, Freunde als dritte Wahl `Mit Freunden` in Persönlich;
   3b umgesetzt 15.12.2026: eine Filterleiste `ui/stats-filter-bar` mit Jahr, Format und Modus als einfache Auswahl in allen Ansichten, gemeinsamer Zustand `StatsFilterService`, der beim Wechsel stehen bleibt, Start Commander überall, Jahr überall Statistik-Jahr der Gruppe der Partie; offen: Karten-/Farb- und gruppenübergreifende Server-Zahlen im Profil und auf der Personen-Seite rechnen noch nach Kalenderjahr (Schritt 5), Partien aus `public_player_matches()` ohne `group_id` nach den Jahren der aktiven Gruppe; 3c entfällt: Excel-Importe bleiben aus dem Verlauf, zählen aber, siehe R7). Ursprünglicher Plan: Statistik-Tab `Ich | Gruppe | Global`, Turniere als Abschnitt der
   Gruppe, Freunde als Abschnitt von Ich; ein Filterbalken-Baustein in `ui/`; Statistik-Jahr
   überall; Tour-Texte (`i18n/tutorial.ts`) nachziehen.
4. (Umgesetzt 15.12.2026, `group-admin-view/`: eigene Seite wie Sammlung und Cubes, geöffnet aus
   dem ⋮ der Gruppe und über „Statistik verwalten“ in Statistik › Gruppe, nur für Verwalter. Darin
   Statistik-Jahre samt Abschluss, Meister und Schalter Match-Verlauf; Spielmodi als „Für alle“
   plus Ausnahmen je Person (gespeichert wie vorher in `player_stat_visibility`, keine Migration);
   Ranglisten-Schwelle; „Ansehen als …“: zeigt Statistik › Gruppe mit den Sperren eines Mitglieds
   und ohne gesperrte Jahre, Leiste „Ansicht als X – Beenden“, nur Anzeige
   (`MtgService.viewAs`/`viewerName`). Die drei Dialoge Sichtbarkeit, Statistik-Jahre und
   Qualifikation im Gruppen-Tab sind entfallen. Auf Wunsch des Users dazu: Rollen und Rechte
   ebenfalls dort, die Seite heißt deshalb „Gruppe verwalten“, Gruppe oben umschaltbar; im
   Gruppen-Tab eine Aufklappliste statt der Gruppen-Kacheln mit „✓ Aktiv“.) Ursprünglicher Plan:
   **Admin-Seite „Statistik verwalten“** statt drei Dialoge: Jahre als Zeitleiste, Modi für alle
   mit Ausnahmen je Person, Spoiler-Schutz, Schwelle, Schalter Match-Verlauf, „Ansehen als …“.
   Der Schalter Match-Verlauf braucht eine Spalte an `groups` (Migration).
5. (Umgesetzt 15.12.2026, `sql/statistik-server-2026-12-15.sql`: `public_player_matches()`
   entfernt, ersetzt durch `my_matches()` nur mit eigenen Partien und `group_id`; `deck_public_stats()`
   liefert Fremden Spiele und Siege über alle Jahre, für Decks aus gemeinsamen Gruppen nur die
   Markierung `in_my_group`, die App rechnet dann nach den Freigaben; Karten/Farben und „Gesamt
   über alle Gruppen“ nach Statistik-Jahr. Entscheidungen des Users: Sperre bleibt eine Sperre der
   Oberfläche (keine RLS-Änderung an `matches`), `head_to_head()` bleibt, Ø Siegzug je Deck steht
   auf keiner Kachel und kommt nicht dazu.) Ursprünglicher Plan:
   **Server zieht nach:** `public_player_matches()` durch eine Funktion ersetzen, die nur
   Deck-Zahlen liefert (R6); `head_to_head()` je Gruppe; Deck-Statistik achtet für
   Gruppenmitglieder auf die Freigabe. Die globale Statistik bleibt unverändert. Migrationen von
   Hand im Supabase-SQL-Editor.

## 6. Entscheidungen

Alle offenen Punkte sind am 14.12.2026 mit dem User geklärt und in Abschnitt 4 eingearbeitet.
Noch nicht besprochen: Zielbild der Navigation (Stufe 2–3) und die Admin-Seite (Stufe 4) im
Detail – vor diesen Stufen kurz abstimmen.
