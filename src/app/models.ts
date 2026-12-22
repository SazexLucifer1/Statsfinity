/**
 * Ab diesem Datum gelten Spiele als "live getrackt" - alles davor stammt aus dem
 * Excel-Bulk-Import (siehe ExcelImportService), auch wenn es kein explizites Import-Flag gibt
 * (Import-Batches bekommen beim Anlegen immer den 31.12. des gewählten Jahres als Datum).
 */
export const LIVE_TRACKING_START_DATE = new Date('2026-07-17');

/**
 * Offizielle, von Wizards of the Coast mit eigener Banned/Restricted-Liste geführte
 * Spielformate - zur Auswahl beim Anlegen/Bearbeiten eines Decks (decks.format, siehe
 * DeckService.saveDeck()/updateDeckInfo()) UND als Teilmenge der Spielmodi (GameMode) unten, mit
 * denen ein Match erfasst werden kann. Bewusst NICHT übersetzt - das sind feste
 * Format-Eigennamen, keine UI-Texte. Limited-Formate (Draft/Sealed) und rein community-geführte
 * Varianten (Duel Commander, Oathbreaker) sind bewusst ausgeklammert, siehe PR-Beschreibung.
 */
export type DeckFormat =
  | 'Standard'
  | 'Pioneer'
  | 'Modern'
  | 'Legacy'
  | 'Vintage'
  | 'Pauper'
  | 'Commander'
  | 'Pauper Commander'
  | 'Brawl'
  | 'Historic Brawl'
  | 'Alchemy'
  | 'Explorer'
  | 'Timeless';

/**
 * Alphabetisch sortiert, weil diese Liste jedes Format-Dropdown der App füllt (Match-Tab,
 * Turnier, Deck anlegen/bearbeiten, Statistik-Filter): in einem Auswahlfeld sucht man einen
 * Namen, keine Reihenfolge nach Erscheinungsjahr oder Kartenpool. Die Reihenfolge hat sonst
 * keine Bedeutung - gespeichert wird immer der Wert, nie der Index.
 */
export const DECK_FORMATS: DeckFormat[] = [
  'Alchemy',
  'Brawl',
  'Commander',
  'Explorer',
  'Historic Brawl',
  'Legacy',
  'Modern',
  'Pauper',
  'Pauper Commander',
  'Pioneer',
  'Standard',
  'Timeless',
  'Vintage',
];

/**
 * Scryfalls Schlüssel je App-Format (für legal:/banned:-Suchen). Nicht alles heißt gleich: das
 * App-"Brawl" ist Scryfalls "standardbrawl", das App-"Historic Brawl" ist Scryfalls "brawl".
 * Dieselbe Zuordnung steht als BANN_FORMATE in scripts/sync-scryfall-bulk.js (das Skript läuft ohne
 * TypeScript und kann sie nicht importieren) - wer hier etwas ändert, ändert dort mit.
 */
export const SCRYFALL_FORMAT: Record<DeckFormat, string> = {
  Standard: 'standard',
  Pioneer: 'pioneer',
  Modern: 'modern',
  Legacy: 'legacy',
  Vintage: 'vintage',
  Pauper: 'pauper',
  Commander: 'commander',
  'Pauper Commander': 'paupercommander',
  Brawl: 'standardbrawl',
  'Historic Brawl': 'brawl',
  Alchemy: 'alchemy',
  Explorer: 'explorer',
  Timeless: 'timeless',
};

/**
 * Spielkategorie eines Matches/Turniers - orthogonal zum Spielformat (DeckFormat oben): 'Normal'
 * heißt "keine besondere Kategorie, ganz normales 1v1/Multiplayer-Spiel" und wird IMMER mit einem
 * Format kombiniert (z.B. Normal+Commander, Normal+Modern). Two-Headed Giant/Archenemy/Cube/Draft
 * lassen sich ebenfalls mit einem Format kombinieren ("was wirklich gespielt wurde", z.B.
 * Cube+Modern), nur Spezialevent hat bewusst kein Format (siehe Match.format/Tournament.gameFormat).
 */
export type GameMode = 'Normal' | 'Two-Headed Giant' | 'Archenemy' | 'Cube' | 'Draft' | 'Spezialevent';

export const GAME_MODES: GameMode[] = ['Normal', 'Two-Headed Giant', 'Archenemy', 'Cube', 'Draft', 'Spezialevent'];

export type TeamName = 'Team 1' | 'Team 2' | 'Team 3' | 'Team 4' | 'Team 5';

export const TEAM_OPTIONS: TeamName[] = ['Team 1', 'Team 2', 'Team 3', 'Team 4', 'Team 5'];

export interface MatchPlayer {
  name: string;
  commander?: string;
  partnerCommander?: string;
  team?: TeamName;
  /** Für Archenemy-Modus: markiert, ob dieser Spieler der Archenemy ist */
  isArchenemy?: boolean;
  /** Verknüpftes Deck (aus dem Profil-Tab importiert), falls beim Match-Erstellen ausgewählt. */
  deckId?: string;
  /** Nur beim Lesen aus der Historie befüllt (Join), nicht beim Erstellen gesetzt. */
  deckName?: string;
  /** User-ID des Deck-Besitzers (nur bei account-gebundenen Decks) - dient zur Erkennung, ob das Deck hier nur geliehen wurde. */
  deckOwnerId?: string;
  /** players.id des Deck-Besitzers (nur bei einem Deck, das direkt einem accountlosen/virtuellen Spieler gehört). */
  deckOwnerPlayerId?: string;
  /** Nur beim Lesen aus der Historie befüllt (Join). */
  deckIsPrecon?: boolean;
  /**
   * Optionale Zusatz-Info: welchen Platz (1 = Sieger, 2 = zweiter Platz, ...) dieser Spieler in
   * diesem Match belegt hat. Rein informativ - der Sieg/Niederlage-Status (siehe Match.winner)
   * bleibt davon unberührt, jeder Nicht-Sieger zählt weiterhin ganz normal als Niederlage.
   */
  placement?: number;
  /** Platz in der Zugreihenfolge, 1 = hat angefangen (match_players.turn_order). Fehlt = unbekannt. */
  turnOrder?: number;
  /**
   * Wer diesen Spieler aus der Partie geworfen hat (match_players.eliminated_by, Name wie in
   * players). Der eigene Name = niemand / selbst rausgeflogen. Fehlt = unbekannt oder überlebt.
   * Nur Commander-Partien im Tracker, siehe GameSessionService.tracksEliminations.
   */
  eliminatedBy?: string;
  /**
   * Version des Decks, als die Partie gespeichert wurde (match_players.deck_version, vom Trigger
   * aus decks.version gesetzt). Fehlt = Partie von vor der Versionierung bzw. ohne Deck.
   */
  deckVersion?: number;
  /**
   * Bracket des Decks, als die Partie gespeichert wurde (match_players.deck_bracket, vom Trigger aus
   * decks.bracket bzw. bracket_auto gesetzt, sql/partie-bracket-2026-12-21.sql). Fehlt = ohne Deck
   * bzw. Deck ohne Bracket. Grundlage von „Bracket gegen Bracket“ (bracket-matchups.ts).
   */
  deckBracket?: number;
  /**
   * Nur bei Freundesspielen (Partie ohne Gruppe, sql/freunde-2026-10-04.sql): Account des
   * Spielers. Gruppenpartien kennen ihre Spieler über players, die es dort nicht gibt.
   */
  userId?: string;
}

/**
 * Lebenspunkte-Verlauf einer Partie (matches.life_log, sql/partie-verlauf-2026-10-04.sql).
 * `events` sind [Sekunde seit Spielstart, Index in `units`, Delta] - mit einer 1 an vierter Stelle
 * ist es Gift statt Leben. Kompakt statt sprechender Objekte, weil jede Änderung ein Eintrag ist.
 */
/**
 * Wie eine Partie gewonnen wurde (matches.win_condition, sql/partie-ergebnis-deck-version-2026-10-06.sql).
 * Optional im Sieger-Dialog gewählt - fehlt der Wert, ist die Siegart unbekannt und wird nie geraten.
 */
export type WinCondition =
  | 'combat'
  | 'commander_damage'
  | 'effect_damage'
  | 'poison'
  | 'combo'
  | 'alt_win'
  | 'mill'
  | 'control'
  | 'concede'
  | 'self_inflicted'
  | 'other';

/**
 * Reihenfolge der Auswahl im Sieger-Dialog. Erweitert am 21.10.2026 (Wunsch des Users: fast jede
 * Partie landete unter "Anderes"); Effekt-Schaden fasst Direktschaden und Drain zusammen.
 * sql/siegarten-erweitert-2026-10-21.sql lässt die neuen Werte in der Datenbank zu.
 * „Selbst verschuldet“ (Gegner töten sich selbst, z. B. über Lebenszahlungen) und die
 * Mehrfachauswahl kamen am 14.12.2026 dazu (Wunsch des Users, sql/siegarten-mehrfach-2026-12-14.sql).
 */
export const WIN_CONDITIONS: readonly WinCondition[] = [
  'combat',
  'commander_damage',
  'effect_damage',
  'poison',
  'combo',
  'alt_win',
  'mill',
  'control',
  'concede',
  'self_inflicted',
  'other',
];

/** Die Siegarten der ersten Fassung - die einzigen, die die Datenbank ohne neue Migration annimmt. */
export const LEGACY_WIN_CONDITIONS: readonly WinCondition[] = ['combat', 'combo', 'commander_damage', 'mill', 'other'];

export interface LifeLog {
  v: 1;
  start: number;
  units: string[];
  events: LifeLogEvent[];
}

export type LifeLogEvent = [number, number, number] | [number, number, number, 1];

/**
 * Zug-Uhr einer Partie (matches.turn_log, sql/zug-uhr-2026-12-14.sql, Wunsch des Users 14.12.2026).
 * `turns` sind [Index in `units`, Dauer in Sekunden] in Spielreihenfolge; der letzte ist der Zug, in
 * dem die Partie endete. `units` sind wie im life_log die Panel-Keys (Spielername, bei 2HG das Team).
 * `paused` = Pausen in Sekunden; der gespeicherte Start ist schon um sie verschoben.
 */
export interface TurnLog {
  v: 1;
  units: string[];
  turns: [number, number][];
  paused: number;
}

export interface Match {
  id: string;
  /**
   * Gruppe der Partie (matches.group_id): null = Freundesspiel, fehlt = die Abfrage hat die Spalte
   * nicht geladen (dann gilt die aktive Gruppe, siehe stats-access.ts).
   */
  groupId?: string | null;
  /** ISO-Datum des Spiels */
  date: string;
  mode: GameMode;
  /** Gespieltes MTG-Format, kombiniert mit mode (z.B. Cube+Modern) - null nur bei mode 'Spezialevent'. */
  format: DeckFormat | null;
  players: MatchPlayer[];
  /** Name des Gewinners */
  winner: string;
  /** Optional: verwendeter Cube */
  cube?: {
    id: string;
    name: string;
    isCommander: boolean;
  };
  /** Optional: ausgewähltes Draft-Set */
  draftSet?: {
    id: string;
    code?: string;
    name: string;
    releasedAt?: string;
  };
  /** Gesetzt, wenn dieses Spiel Teil eines Turnier-Tisches war - für die Sieger-Korrektur im Verlauf (siehe match-tab.ts setMatchWinner). */
  tournamentMatchId?: string;
  /** Laufende Spielnummer innerhalb des Turnier-Tisches (1., 2., 3. Spiel einer BO3) - für die Gruppierung im Verlauf. */
  tournamentGameNumber?: number;
  /**
   * Default true (normale Matches zählen immer). Bei Turnier-Spielen vom Turnier vererbt (siehe
   * Tournament.countInGeneralStats) - false blendet das Match aus allen Statistik-Aggregaten aus
   * (Stats-Tab, Deck-/Commander-Statistiken, Platzierungsverteilung), bleibt aber im normalen
   * Match-Verlauf sichtbar, da es ja wirklich gespielt wurde.
   */
  countsInGeneralStats: boolean;
  /** Start der Partie im Tracker (matches.started_at); Dauer = date - startedAt. Fehlt = unbekannt. */
  startedAt?: string;
  /** Erste gewählte Siegart (matches.win_condition). Fehlt = unbekannt. */
  winCondition?: WinCondition;
  /**
   * Alle gewählten Siegarten (matches.win_conditions, Mehrfachauswahl seit 14.12.2026), in der
   * Reihenfolge von WIN_CONDITIONS. Ältere Partien: nur die eine aus winCondition.
   */
  winConditions?: WinCondition[];
  /** Zug-Uhr (matches.turn_log). Fehlt = ohne Zug-Uhr gespielt. */
  turnLog?: TurnLog;
  /** Zug, in dem die Partie endete (matches.win_turn). Fehlt = unbekannt - nie als Zug 0 zählen. */
  winTurn?: number;
  /** Freie Notiz zur Partie (matches.note). */
  note?: string;
}

export interface Cube {
  id: string;
  name: string;
  isCommander: boolean;
  /** Verknüpfter Cube aus dem Cube-Builder (cube_lists), sql/cube-gruppe-verknuepfen-2026-10-20.sql. */
  cubeListId?: string | null;
}

/** Ein Cube aus dem Cube-Builder eines Gruppenmitglieds, zur Auswahl beim Match-Start. */
export interface GroupCubeList {
  id: string;
  name: string;
  format: string | null;
  ownerId: string;
  ownerName: string | null;
  cardCount: number;
}

export interface PlayerStats {
  name: string;
  games: number;
  wins: number;
  winRate: number;
}

export interface CommanderStats {
  commander: string;
  games: number;
  wins: number;
  winRate: number;
  playedBy: string[];
  /** true = mindestens eine dieser Partien lief mit einem Precon (sonst nur unverlinkte). */
  isPrecon?: boolean;
}

export interface DeckStats {
  deckId: string;
  deckName: string;
  isPrecon: boolean;
  games: number;
  wins: number;
  winRate: number;
  pilots: { name: string; borrowed: boolean }[];
  /** Zuletzt in einem Match erfasster Commander dieses Decks, falls vorhanden. */
  commander?: string;
  /** Im Deck selbst hinterlegtes Commander-Bild (deck_cards.image_url), falls vorhanden - hat Vorrang vor der generischen Scryfall-Suche nach dem Namen. */
  commanderImageUrl?: string | null;
  /** Zweiter Commander (Partner) aus deck_cards - Listen zeigen dann beide Bilder. */
  partnerName?: string;
  partnerImageUrl?: string | null;
  /** true = das Deck wurde gelöscht und steht nur noch als Grabstein in der Datenbank (siehe DeckService.deleteDeck()). Die Zahlen hier bleiben davon unberührt, nur ansehen lässt sich das Deck nicht mehr. */
  isDeleted?: boolean;
}

/**
 * Artwork je Exemplar für den PDF-Druck (decks.copy_artworks, siehe
 * sql/deck-exemplar-artworks-2026-09-23.sql): Schlüssel ist der kleingeschriebene Kartenname, der
 * Wert hat einen Eintrag je Exemplar - Stelle 0 ist das erste Exemplar, `null` heißt "das normale
 * Artwork des Decks". Nur für mehrfach vorhandene Karten (Standardländer, Nazgûl, Seven Dwarves, …).
 */
export type DeckCopyArtworks = Record<string, (string | null)[]>;

/**
 * Selbst erstellter Commander, den es bei Scryfall nicht gibt (sql/eigene-commander-2026-11-22.sql).
 * Partien und Statistiken rechnen wie bei jeder Karte nur mit dem Namen; Farben und Bild ersetzen,
 * was die App sonst bei Scryfall nachschlägt (siehe CustomCommanderService).
 */
export interface CustomCommander {
  id: string;
  name: string;
  /** Teilmenge von W/U/B/R/G, leer = farblos. */
  colorIdentity: string[];
  imageUrl: string | null;
  createdBy: string;
}
