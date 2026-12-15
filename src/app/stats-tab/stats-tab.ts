import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { isYearReleased, statYearOf, statYearsOf } from '../stat-years';
import { StatsYearCompare } from '../stats-year-compare/stats-year-compare';
import { EventFlyerDialog } from '../event-flyer-dialog/event-flyer-dialog';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MtgService } from '../mtg.service';
import { GroupService } from '../group.service';
import { NavigationService } from '../navigation.service';
import { ProfileService } from '../profile.service';
import { CardPreviewService } from '../card-preview.service';
import { PlayerAvatar } from '../player-avatar/player-avatar';
import { ScryfallCard } from '../scryfall.service';
import { CardDataService } from '../card-data.service';
import { DeckService } from '../deck.service';
import { DeckViewerService } from '../deck-viewer.service';
import { CardImage } from '../card-image/card-image';
import {
  CommanderStats,
  DeckStats,
  DECK_FORMATS,
  DeckFormat,
  GAME_MODES,
  GameMode,
  Match,
  PlayerStats,
} from '../models';
import { I18nService } from '../i18n.service';
import { TournamentHistory } from '../tournament-history/tournament-history';
import { TournamentService } from '../tournament.service';
import { isImportLossDuplicate, isPlayerWinner as isMatchWinner } from '../match-utils';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import { Meter } from '../ui/meter/meter';
import { Pager } from '../ui/pager/pager';
import { SplitBar, SplitSegment } from '../ui/split-bar/split-bar';
import { RadarChart, RadarChartDatum } from '../ui/radar-chart/radar-chart';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';
import { MultiSelect } from '../ui/multi-select/multi-select';
import { colorComboLabel, colorLabel, colorRadarData, colorVar, sortColors } from '../color-combo-names';
import { COLORLESS, COLOR_AXES, FILTER_COLORS } from '../color-filter-match';
import {
  RankSortMode,
  compareBySortMode,
  medal as medalFor,
  barValue as barValueFor,
  barMax as barMaxFor,
  rankValueText,
  rankDetailText,
  splitPodium,
  podiumRestOffset,
} from '../rank-sort';
import { Podium, PodiumEntry } from '../ui/podium/podium';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { GlobalStats } from '../global-stats/global-stats';
import { Icon } from '../ui/icon/icon';
import { YearQuizService } from '../year-quiz.service';
import { MatchInsights } from '../match-insights/match-insights';
import { PerformanceStats } from '../performance-stats/performance-stats';
import { FriendsStats } from '../friends-stats/friends-stats';
import { PersonalStats, StatsPerson } from '../personal-stats/personal-stats';
import { AuthService } from '../auth.service';
import { FriendsService } from '../friends.service';

export type StatsViewMode = 'stats' | 'tournaments';
export type ColorStatsWeightMode = 'games' | 'decks';
export type StatsScope = 'personal' | 'group' | 'global' | 'friends';

const PAGE_SIZE = 10;

/** Farb- und Kombinations-Zählung für die Gruppen-Statistik - siehe groupColorAndComboStats(). */
interface GroupColorEntry {
  color: (typeof COLOR_AXES)[number];
  gameCount: number;
  deckCount: number;
}

interface GroupColorComboEntry {
  colors: string[];
  gameCount: number;
  deckCount: number;
}

/** Gemeinsame Zeile für die vereinte Decks&Commander-Rangliste (siehe combinedDeckCommanderStats). */
interface CombinedRankEntry {
  key: string;
  name: string;
  cardName?: string;
  /** Nur bei Deck-Einträgen gesetzt (deck_cards.image_url) - hat Vorrang vor der Namenssuche in commanderImage(). */
  cardImageUrl?: string | null;
  games: number;
  wins: number;
  winRate: number;
  playedBy: { name: string; borrowed: boolean }[];
  /** Nur bei einem eigenständigen Deck gesetzt (nicht bei einer Commander-Sammelzeile aus Precons/unverlinkten Matches) - für den "Ansehen"-Sprung zum Deck. */
  deckId?: string;
  /** true = das Deck gibt es nicht mehr (Grabstein) - zählt weiter mit, lässt sich aber nicht mehr öffnen. */
  isDeleted?: boolean;
  /** Commander-Sammelzeile, in der mindestens ein Precon steckt. */
  isPrecon?: boolean;
}

@Component({
  selector: 'app-stats-tab',
  imports: [
    EventFlyerDialog,
    InfoToggle,
    PersonalStats,
    MatchInsights,
    PerformanceStats,
    DecimalPipe,
    PlayerAvatar,
    FormsModule,
    TournamentHistory,
    CardImage,
    Meter,
    Pager,
    SplitBar,
    RadarChart,
    ManaSymbol,
    MultiSelect,
    Podium,
    CardThumb,
    GlobalStats,
    FriendsStats,
    StatsYearCompare,
   Icon],
  templateUrl: './stats-tab.html',
  styleUrl: './stats-tab.scss',
})
export class StatsTab {
  readonly mtg = inject(MtgService);
  readonly groupService = inject(GroupService);
  readonly yearQuiz = inject(YearQuizService);
  readonly auth = inject(AuthService);
  readonly friends = inject(FriendsService);
  private readonly cardData = inject(CardDataService);
  private readonly deckService = inject(DeckService);
  private readonly viewer = inject(DeckViewerService);
  private readonly navigation = inject(NavigationService);
  private readonly profileService = inject(ProfileService);
  readonly cardPreview = inject(CardPreviewService);
  readonly i18n = inject(I18nService);
  /** Flyer zum Draft-Abend (event-flyer-dialog/) - nur für Developer. */
  readonly isDeveloper = computed(() => this.profileService.profile()?.isDeveloper === true);
  readonly flyerOpen = signal(false);

  /** Umschalter oben im Stats-Tab zwischen normaler Statistik und der Turnier-Historie. */
  readonly viewMode = signal<StatsViewMode>(
    inject(TournamentService).pendingHistoryTournamentId() ? 'tournaments' : 'stats',
  );

  // --- Ein angezeigter Spielername öffnet dessen Statistik (personal-stats/) ---

  /**
   * Ein Spieler aus Rangliste oder Treppchen: seine Statistik samt Vergleich mit mir, hier im
   * Statistik-Tab (Wunsch des Users, 20.10.2026 - vorher sprang das ins Profil).
   */
  openPlayerProfile(name: string): void {
    const me = this.myPerson();
    if (me && me.groupName === name) {
      this.personTarget.set(null);
      this.setViewScope('personal');
      return;
    }
    this.personTarget.set({
      userId: this.mtg.playerUserIds()[name] ?? null,
      name,
      groupName: name,
      avatarUrl: this.mtg.playerAvatars()[name] ?? null,
    });
    window.scrollTo(0, 0);
  }

  /** Gerade geöffnete fremde Person (null = Liste der gewählten Ansicht). */
  readonly personTarget = signal<StatsPerson | null>(null);

  /** Ich - für "Persönlich" und als Vergleich bei anderen. */
  readonly myPerson = computed<StatsPerson | null>(() => {
    const profile = this.profileService.profile();
    if (!profile) return null;
    const groupName =
      Object.entries(this.mtg.playerUserIds()).find(([, uid]) => uid === profile.id)?.[0] ?? null;
    return {
      userId: profile.id,
      name: profile.displayName,
      groupName,
      avatarUrl: profile.avatarUrl ?? null,
    };
  });

  // --- Kartenbilder (Commander/Erfolgreichste Commander & Decks) ---

  /** Kartenname (lowercase) -> Scryfall-Daten oder null (nicht gefunden). Nur für aktuell sichtbare Einträge geladen. */
  private readonly cardDetails = signal<Record<string, ScryfallCard | null>>({});
  /**
   * Deck-ID → im Deck markierter Commander + Bild. Hat Vorrang vor dem Namen aus den Partien
   * (aktueller, und dort fehlt er manchmal).
   */
  private readonly storedDeckCommanders = signal<Map<string, { name: string; imageUrl: string | null }>>(new Map());

  /**
   * Deck-IDs, hinter denen nur ein Grabstein steht: Partien zählen weiter, die Rangliste bietet
   * kein "Ansehen" an.
   */
  private readonly deletedDeckIds = signal<Set<string>>(new Set());

  /** Deck-ID -> Farbidentität, für die gruppenweite Lieblingsfarben-/Farbkombinations-Statistik
   * (siehe groupColorAndComboStats()), Precons eingeschlossen. */
  private readonly deckColorIdentities = signal<Map<string, string[]>>(new Map());

  /** Deck-ID -> Kartennamen (ohne Länder), für groupMostUsedCards(); private Decks fehlen. */
  private readonly deckCardNames = signal<Map<string, { cardName: string; imageUrl: string | null }[]>>(
    new Map(),
  );

  constructor() {
    effect(() => {
      if (!this.navigation.personalStatsRequested()) return;
      untracked(() => {
        this.navigation.personalStatsRequested.set(false);
        this.setViewScope('personal');
      });
    });

    effect(() => {
      // Aktive und lokal betrachtete Gruppe zusammen - reiner Bildcache, zu viele IDs schaden
      // nicht.
      const deckIds = [
        ...new Set([
          ...this.filteredMatches().flatMap((m) =>
            m.players.map((p) => p.deckId).filter((id): id is string => !!id),
          ),
          ...this.viewedFilteredMatches().flatMap((m) =>
            m.players.map((p) => p.deckId).filter((id): id is string => !!id),
          ),
        ]),
      ];
      if (deckIds.length === 0) return;
      this.deckService.getStoredCommanders(deckIds).then((map) => this.storedDeckCommanders.set(map));
      this.deckService.getDeletedDeckInfos(deckIds).then((map) => this.deletedDeckIds.set(new Set(map.keys())));
    });

    effect(() => {
      // Aus viewedFilteredMatches() (lokal gewählte Gruppe). Precons zählen mit - sie werden
      // genauso gespielt (Wunsch des Users, 08.12.2026).
      const deckIds = [
        ...new Set(
          this.viewedFilteredMatches().flatMap((m) =>
            m.players
              .filter((p) => p.deckId)
              .map((p) => p.deckId as string),
          ),
        ),
      ];
      if (deckIds.length === 0) return;
      this.deckService.getColorIdentities(deckIds).then((map) => this.deckColorIdentities.set(map));

      // Kartenlisten für "Meistgespielte Karten der Gruppe": nur Decks, die noch fehlen - beim
      // Filtern (Jahr, Modus) kommen sonst jedes Mal tausende Zeilen neu.
      const known = untracked(() => this.deckCardNames());
      const missing = deckIds.filter((id) => !known.has(id));
      if (missing.length === 0) return;
      this.deckService.getDeckCardNames(missing).then((map) => {
        const next = new Map(this.deckCardNames());
        for (const id of missing) next.set(id, map.get(id) ?? []);
        this.deckCardNames.set(next);
      });
    });

    effect(() => {
      // Lädt viewedMatches(). mtg.history() wird in jedem Zweig gelesen, damit ein neues Match auch
      // die fremde/globale Ansicht auffrischt.
      const activeGroupId = this.groupService.groupId();
      const activeHistory = this.mtg.history();
      const groupId = this.effectiveViewedGroupId();

      if (!groupId) {
        this.viewedMatches.set([]);
        return;
      }
      if (groupId === activeGroupId) {
        this.viewedMatches.set(activeHistory);
        return;
      }
      this.mtg.loadMatchesForGroups([groupId]).then((matches) => this.viewedMatches.set(matches));
    });

    effect(() => {
      const names = new Set<string>();
      for (const e of this.pagedCombinedStats()) {
        if (e.cardName) names.add(e.cardName);
      }
      for (const e of this.pagedCombinedInQualification()) {
        if (e.cardName) names.add(e.cardName);
      }
      for (const c of this.playerCommanderStats()) {
        names.add(c.commander);
      }
      for (const d of this.playerDeckStats()) {
        if (d.commander) names.add(d.commander);
      }
      for (const c of this.h2hCommanderStatsA()) {
        names.add(c.commander);
      }
      for (const c of this.h2hCommanderStatsB()) {
        names.add(c.commander);
      }
      const cache = this.cardDetails();
      const missing = [...names].filter((n) => !(n.toLowerCase() in cache));
      if (missing.length === 0) return;

      this.cardData.findCardsBulk(missing).then((found) => {
        this.cardDetails.update((current) => {
          const next = { ...current };
          for (const name of missing) {
            next[name.toLowerCase()] = found.get(name.toLowerCase()) ?? null;
          }
          return next;
        });
      });
    });
  }

  /** Kartenbild-URL für einen Commander-Namen - ein im Deck selbst hinterlegtes Bild (storedImageUrl) hat Vorrang vor der generischen Namenssuche. */
  commanderImage(name: string | undefined, storedImageUrl?: string | null): string | null {
    if (storedImageUrl) return storedImageUrl;
    if (!name) return null;
    return this.cardDetails()[name.toLowerCase()]?.imageUrl ?? null;
  }

  /** Rückseite bei Doppelkarten - kommt immer aus der Namenssuche, nie aus einem im Deck hinterlegten Bild (das speichert nie eine Rückseite). */
  commanderBackImage(name: string | undefined): string | null {
    if (!name) return null;
    return this.cardDetails()[name.toLowerCase()]?.backImageUrl ?? null;
  }

  // --- Sortierung der Ranglisten (Logik in rank-sort.ts, geteilt mit GlobalStats) ---

  readonly playerSortMode = signal<RankSortMode>('winRate');
  /** Gemeinsamer Sortier-Modus für die vereinte Decks&Commander-Rangliste. */
  readonly deckSortMode = signal<RankSortMode>('winRate');
  readonly playerDeckSortMode = signal<RankSortMode>('winRate');
  readonly playerCommanderSortMode = signal<RankSortMode>('winRate');

  // --- Balken der Ranglisten: zeigen immer die Größe, nach der sortiert wird ---
  readonly barValue = barValueFor;
  readonly barMax = barMaxFor;
  readonly rankValue = rankValueText;
  readonly rankDetail = (e: { wins: number; games: number; winRate: number }, mode: RankSortMode) =>
    rankDetailText(e, mode, this.i18n.t('stats.wins'));

  // --- Stats-Sichtbarkeit ---

  /**
   * Darf der Viewer die Stats für `mode` sehen? Legt der Host je Account und Modus fest; ohne
   * Spieler oder Einstellung erlaubt.
   */
  canViewMode(mode: GameMode): boolean {
    const myName = this.mtg.myPlayerName();
    if (!myName) return true;
    return this.mtg.statVisibility().get(myName)?.get(mode) ?? true;
  }

  /** Modi, die für den eingeloggten Account gesperrt sind (für den Hinweis-Banner). */
  readonly blockedModes = computed(() => GAME_MODES.filter((m) => !this.canViewMode(m)));

  // --- Zeitraum-Filter (Jahr) ---

  /** Startet auf dem laufenden Jahr statt auf "Alle": gefragt ist beim Öffnen fast immer die
   * aktuelle Saison, die Gesamtübersicht holt man sich gezielt über den Filter. */
  readonly selectedYear = signal<number | 'Alle'>(new Date().getFullYear());

  /**
   * Statistik-Jahre (stat-years.ts): enden mit dem Jahresabschluss-Turnier, nicht am 31.12.
   * Das laufende Jahr steht immer zur Auswahl, auch bevor darin das erste Match gespielt wurde.
   * Gesperrte Jahre sieht nur, wer sie verwalten darf, und der Developer.
   */
  readonly allStatYears = computed<number[]>(() =>
    statYearsOf(this.mtg.history(), this.mtg.statYears()),
  );

  readonly availableYears = computed<number[]>(() =>
    this.allStatYears().filter((y) => this.isYearVisible(y)),
  );

  /** Für normale Mitglieder gesperrte Jahre (Hinweis; wer sie sehen darf, sieht sie markiert). */
  readonly lockedYears = computed<number[]>(() =>
    this.allStatYears().filter((y) => !isYearReleased(y, this.mtg.statYears())),
  );

  /** Für den Jahresvergleich: Modus und Format gefiltert, das Jahr nicht. */
  readonly compareMatches = computed<Match[]>(() =>
    this.applyFormatFilter(
      this.applyModeFilter(this.viewedMatches().filter((m) => m.countsInGeneralStats !== false)),
    ),
  );

  isYearVisible(year: number): boolean {
    return this.mtg.canSeeLockedYears() || isYearReleased(year, this.mtg.statYears());
  }

  isYearLocked(year: number): boolean {
    return !isYearReleased(year, this.mtg.statYears());
  }

  /** Steht das gewählte Jahr nicht (mehr) zur Auswahl, aufs neueste sichtbare springen. */
  private readonly keepYearVisible = effect(() => {
    const year = this.selectedYear();
    const years = this.availableYears();
    if (year === 'Alle' || years.includes(year)) return;
    untracked(() => this.selectedYear.set(years[0] ?? 'Alle'));
  });

  setSelectedYear(year: number | 'Alle'): void {
    this.selectedYear.set(year);
    this.selectedCommanderDetail.set(null);
    this.selectedDeckDetail.set(null);
  }

  /** Jahresfilter als reine Funktion für aktive und lokal gewählte Gruppe. */
  private applyYearFilter(matches: Match[]): Match[] {
    const year = this.selectedYear();
    // countsInGeneralStats=false (Turnier-Einstellung) blendet ein Match hier aus allen Stats-Tab-
    // Aggregaten aus - im normalen Match-Verlauf (match-tab.ts visibleHistory) bleibt es trotzdem sichtbar.
    const base = matches.filter((m) => m.countsInGeneralStats !== false);
    const years = this.mtg.statYears();
    if (year === 'Alle') {
      // "Alle Zeit" heißt: alle Jahre, die man sehen darf
      return base.filter((m) => this.isYearVisible(statYearOf(m.date, years)));
    }
    return base.filter((m) => statYearOf(m.date, years) === year);
  }

  private readonly yearFilteredMatches = computed<Match[]>(() =>
    this.applyYearFilter(this.mtg.history()),
  );

  // --- Modus-Filter (Mehrfachauswahl: eigene Kombination aus mehreren Modi möglich) ---

  readonly gameModes = GAME_MODES;

  /** Aktuell gewählte Modi. Default: alle - die für den Account gesperrten werden trotzdem
   * unten per canViewMode() rausgefiltert. */
  readonly selectedModes = signal<Set<GameMode>>(new Set(GAME_MODES));

  /** Der eine ausgewählte Modus, falls genau einer gewählt ist - sonst null (Mehrfach- oder Nullauswahl = Aggregat-Ansicht). */
  readonly isSingleMode = computed<GameMode | null>(() => {
    const modes = [...this.selectedModes()];
    return modes.length === 1 ? modes[0] : null;
  });

  /**
   * Übernimmt die Mehrfachauswahl. Gesperrte Modi werden trotz gesperrtem Menü nochmals gefiltert
   * (und in applyModeFilter() ein drittes Mal).
   */
  setSelectedModes(next: Set<string>): void {
    const allowed = GAME_MODES.filter((m) => next.has(m) && this.canViewMode(m));
    this.selectedModes.set(new Set(allowed));
    this.selectedCommanderDetail.set(null);
    this.selectedDeckDetail.set(null);
  }

  /** Modus-Filter als reine Funktion - siehe applyYearFilter() für die Begründung. */
  private applyModeFilter(matches: Match[]): Match[] {
    const modes = this.selectedModes();
    return matches.filter((m) => modes.has(m.mode) && this.canViewMode(m.mode));
  }

  // --- Format-Filter, frei kombinierbar mit dem Modus-Filter; reine Ansicht, keine Berechtigung
  // ---

  readonly deckFormats = DECK_FORMATS;

  /**
   * Genau EIN Format oder "Alle" - Deck-Ranglisten sind nur innerhalb eines Formats vergleichbar.
   * Start auf Commander, sonst wäre "Decks & Commander" beim ersten Aufruf leer.
   */
  readonly selectedFormat = signal<DeckFormat | 'Alle'>('Commander');

  setSelectedFormat(format: DeckFormat | 'Alle'): void {
    this.selectedFormat.set(format);
    this.selectedCommanderDetail.set(null);
    this.selectedDeckDetail.set(null);
  }

  /**
   * Format-Filter als reine Funktion. Matches ohne Format (Spezialevent) zählen unter jedem Format:
   * Sie haben keins, nach dem man sie aussortieren könnte, und ausblenden lassen sie sich über den
   * Modus-Filter. Früher zählten sie nur unter "Alle" - dann fehlte in der Standardansicht
   * (Commander) das Jahresabschluss-Event, und die Rangliste 2025 zeigte einen anderen Ersten als
   * die Meister-Krone (Rückmeldung des Users, 08.12.2026).
   */
  private applyFormatFilter(matches: Match[]): Match[] {
    const format = this.selectedFormat();
    if (format === 'Alle') return matches;
    return matches.filter((m) => m.format === format || m.format === null);
  }

  /**
   * Deck-/Commander-Vergleiche nur innerhalb eines Formats; sonst ein Hinweis
   * (stats.chooseFormatForDecksHint).
   */
  readonly deckComparisonAvailable = computed(() => this.selectedFormat() !== 'Alle');

  readonly filteredMatches = computed<Match[]>(() =>
    this.applyFormatFilter(this.applyModeFilter(this.yearFilteredMatches())),
  );

  /**
   * Für den Jahresrückblick: alle zählenden Partien der Gruppe, ohne Jahres-/Modusfilter - aber
   * ohne gesperrte Statistik-Jahre, sonst ließ sich dort die Winrate des gesperrten Jahres ablesen.
   */
  readonly reviewMatches = computed<Match[]>(() => {
    const years = this.mtg.statYears();
    return this.mtg
      .history()
      .filter(
        (m) => m.countsInGeneralStats !== false && this.isYearVisible(statYearOf(m.date, years)),
      );
  });

  // --- Gruppen-Wechsler im Stats-Tab ---
  //
  // Wechselt die echte aktive Gruppe (dieselbe wie im Gruppen-Tab). Früher war das eine nur
  // lokale Ansicht: Übersicht, Ranglisten und Farben sprangen um, Spieler-Details, Elo,
  // Head-to-Head und Spiel-Analysen blieben aber an der aktiven Gruppe hängen - wer die
  // Statistik einer anderen Gruppe sehen wollte, musste doch in den Gruppen-Tab (Wunsch des
  // Users, 06.10.2026: umstellbar direkt hier).
  readonly effectiveViewedGroupId = computed(() => this.groupService.groupId());

  setViewedGroup(groupId: string): void {
    this.selectedCommanderDetail.set(null);
    this.selectedDeckDetail.set(null);
    this.groupService.switchGroup(groupId);
  }

  /** Matches der lokal betrachteten Gruppe (Default: echte aktive Gruppe, kein Extra-Request). */
  private readonly viewedMatches = signal<Match[]>([]);

  private readonly viewedYearFilteredMatches = computed<Match[]>(() =>
    this.applyYearFilter(this.viewedMatches()),
  );
  readonly viewedFilteredMatches = computed<Match[]>(() =>
    this.applyFormatFilter(this.applyModeFilter(this.viewedYearFilteredMatches())),
  );

  /**
   * Echte Match-Zahl: der Excel-Import legt je Match mehrere Datensätze an (Sieger + je Verlierer
   * mit Platzhalter); diese Duplikate zählen nicht.
   */
  readonly totalGames = computed(
    () => this.viewedFilteredMatches().filter((m) => !isImportLossDuplicate(m)).length,
  );

  readonly playerStats = computed<PlayerStats[]>(() => {
    const stats = new Map<string, { games: number; wins: number }>();
    for (const match of this.viewedFilteredMatches()) {
      for (const p of match.players) {
        const entry = stats.get(p.name) ?? { games: 0, wins: 0 };
        entry.games++;
        if (this.isPlayerWinner(match, p.name)) entry.wins++;
        stats.set(p.name, entry);
      }
    }
    return [...stats.entries()]
      .map(([name, s]) => ({ name, ...s, winRate: s.games > 0 ? (s.wins / s.games) * 100 : 0 }))
      .sort((a, b) => b.wins - a.wins || b.winRate - a.winRate);
  });

  /** Vom Host eingestellte Mindestspielzahl für die aktuelle Modus-Auswahl, sonst null. */
  private readonly qualificationOverride = computed<number | null>(() => {
    const key = this.isSingleMode() ?? 'Alle';
    return this.mtg.qualificationSettings().get(key) ?? null;
  });

  /**
   * Mindestanzahl Spiele (im aktuellen Filter) für die Winrate-Rangliste; ohne Override bei "Alle
   * Modi" höher.
   */
  readonly qualificationThreshold = computed(
    () => this.qualificationOverride() ?? (this.isSingleMode() === null ? 10 : 3)
  );

  /** Rangliste: nur qualifizierte Spieler (>= Schwelle), sortiert nach Winrate statt nach Siegen. */
  readonly rankedPlayerStats = computed<PlayerStats[]>(() =>
    this.playerStats()
      .filter((p) => p.games >= this.qualificationThreshold())
      .sort(compareBySortMode(this.playerSortMode()))
  );

  /** Seitenweise Anzeige der Spieler-Rangliste (10 pro Seite). */
  readonly playerPage = signal(0);
  readonly playerTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.rankedPlayerStats().length / PAGE_SIZE))
  );
  readonly playerEffectivePage = computed(() =>
    Math.min(this.playerPage(), this.playerTotalPages() - 1)
  );
  readonly pagedPlayerStats = computed(() => {
    const start = this.playerEffectivePage() * PAGE_SIZE;
    return this.rankedPlayerStats().slice(start, start + PAGE_SIZE);
  });

  // Erste drei aufs Siegertreppchen (ui/podium), der Rest bleibt Liste - siehe rank-sort.ts.
  private readonly playerSplit = computed(() =>
    splitPodium(this.pagedPlayerStats(), this.playerEffectivePage())
  );
  readonly pagedPlayerStatsRest = computed(() => this.playerSplit().rest);
  readonly playerRestOffset = computed(() =>
    podiumRestOffset(this.playerEffectivePage(), PAGE_SIZE)
  );
  readonly playerPodium = computed<PodiumEntry[]>(() =>
    this.playerSplit().podium.map((p) => ({
      key: p.name,
      name: p.name,
      detail: this.rankDetail(p, this.playerSortMode()),
      value: this.rankValue(p, this.playerSortMode()),
      imageUrl: this.mtg.playerAvatars()[p.name] ?? null,
      ...(this.mtg.champion()?.name === p.name
        ? {
            icon: 'crown' as const,
            iconLabel: this.i18n.t('group.champion', { year: this.mtg.champion()!.year }),
          }
        : {}),
    }))
  );



  /** Spieler unterhalb der Schwelle, mit Anzeige wie viele Spiele noch bis zur Qualifikation fehlen. */
  readonly playersInQualification = computed(() =>
    this.playerStats()
      .filter((p) => p.games < this.qualificationThreshold())
      .map((p) => ({ ...p, gamesNeeded: this.qualificationThreshold() - p.games }))
      .sort((a, b) => a.gamesNeeded - b.gamesNeeded || a.name.localeCompare(b.name))
  );

  /** Seitenweise Anzeige der Spieler-Qualifikationsliste (10 pro Seite). */
  readonly playerQualPage = signal(0);
  readonly playerQualTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.playersInQualification().length / PAGE_SIZE))
  );
  readonly playerQualEffectivePage = computed(() =>
    Math.min(this.playerQualPage(), this.playerQualTotalPages() - 1)
  );
  readonly pagedPlayersInQualification = computed(() => {
    const start = this.playerQualEffectivePage() * PAGE_SIZE;
    return this.playersInQualification().slice(start, start + PAGE_SIZE);
  });



  /** Ob die Spielerliste in "Spiele bis zur Qualifikation" ausgeklappt ist - analog zu showPlayerDecks/showPlayerCommanders. */
  readonly showQualification = signal(false);

  toggleQualification(): void {
    this.showQualification.update((v) => !v);
  }

  /**
   * Commander-Spiele ohne eigenes (Nicht-Precon-)Deck, zusammengefasst je Commander - Precons sind
   * austauschbar. Eigene Decks laufen getrennt in deckStats().
   */
  readonly commanderStats = computed<CommanderStats[]>(() => {
    const stats = new Map<
      string,
      { games: number; wins: number; playedBy: Set<string>; isPrecon: boolean }
    >();
    for (const match of this.viewedFilteredMatches()) {
      for (const p of match.players) {
        if (!p.commander) continue;
        if (p.deckId && p.deckIsPrecon !== true) continue;
        const entry = stats.get(p.commander) ?? {
          games: 0,
          wins: 0,
          playedBy: new Set<string>(),
          isPrecon: false,
        };
        entry.games++;
        if (p.deckIsPrecon === true) entry.isPrecon = true;
        entry.playedBy.add(p.name);
        if (this.isPlayerWinner(match, p.name)) entry.wins++;
        stats.set(p.commander, entry);
      }
    }
    return [...stats.entries()]
      .map(([commander, s]) => ({
        commander,
        games: s.games,
        wins: s.wins,
        winRate: s.games > 0 ? (s.wins / s.games) * 100 : 0,
        playedBy: [...s.playedBy],
        isPrecon: s.isPrecon,
      }))
      .sort((a, b) => b.wins - a.wins || b.winRate - a.winRate);
  });

  /** Mindestanzahl Spiele für die Decks&Commander-Rangliste - Host-Override falls gesetzt, sonst Standard 5. */
  readonly commanderQualificationThreshold = computed(() => this.qualificationOverride() ?? 5);
  /** Gleiche Schwelle, ein Alias für Vorlagen, die noch den alten Deck-spezifischen Namen nutzen. */
  readonly deckQualificationThreshold = this.commanderQualificationThreshold;

  // --- Deck-Statistiken ---

  /** Findet zu einer Account-User-ID/players.id den Spielernamen in der aktuellen Gruppe (für "ausgeliehen von X"). */
  private deckOwnerName(ownerId: string | undefined, ownerPlayerId?: string): string | null {
    return this.mtg.deckOwnerName(ownerId, ownerPlayerId);
  }

  /**
   * Statistik je eigenem (Nicht-Precon-)Deck, egal wer es spielte. Precons siehe commanderStats().
   */
  readonly deckStats = computed<DeckStats[]>(() => {
    const stats = new Map<
      string,
      {
        deckName: string;
        isPrecon: boolean;
        ownerId?: string;
        ownerPlayerId?: string;
        games: number;
        wins: number;
        pilots: Set<string>;
        commander?: string;
      }
    >();
    for (const match of this.viewedFilteredMatches()) {
      for (const p of match.players) {
        if (!p.deckId || p.deckIsPrecon === true) continue;
        const entry = stats.get(p.deckId) ?? {
          deckName: p.deckName ?? 'Unbekanntes Deck',
          isPrecon: p.deckIsPrecon ?? false,
          ownerId: p.deckOwnerId,
          ownerPlayerId: p.deckOwnerPlayerId,
          games: 0,
          wins: 0,
          pilots: new Set<string>(),
        };
        entry.games++;
        entry.pilots.add(p.name);
        if (p.commander) entry.commander = p.commander;
        if (this.isPlayerWinner(match, p.name)) entry.wins++;
        stats.set(p.deckId, entry);
      }
    }
    const stored = this.storedDeckCommanders();
    const geloescht = this.deletedDeckIds();
    return [...stats.entries()]
      .map(([deckId, s]) => {
        const ownerName = this.deckOwnerName(s.ownerId, s.ownerPlayerId);
        const storedCommander = stored.get(deckId);
        return {
          deckId,
          deckName: s.deckName,
          isPrecon: s.isPrecon,
          isDeleted: geloescht.has(deckId),
          games: s.games,
          wins: s.wins,
          winRate: s.games > 0 ? (s.wins / s.games) * 100 : 0,
          pilots: [...s.pilots].map((name) => ({
            name,
            borrowed: ownerName !== null && name !== ownerName,
          })),
          commander: storedCommander?.name ?? s.commander,
          commanderImageUrl: storedCommander?.imageUrl ?? null,
        };
      })
      .sort((a, b) => b.wins - a.wins || b.winRate - a.winRate);
  });

  /**
   * Verschiedene Commander (eigene Decks + Precons/Unverlinkte), angezeigt an der "Decks &
   * Commander"-Rangliste.
   */
  readonly distinctCommanderCount = computed(() => {
    const names = new Set<string>();
    for (const d of this.deckStats()) {
      if (d.commander) names.add(d.commander);
    }
    for (const c of this.commanderStats()) names.add(c.commander);
    return names.size;
  });

  /**
   * Verschiedene gespielte Decks für die Übersicht = Zeilenzahl der "Decks & Commander"-Rangliste
   * (Precon/unverlinkter Commander zählt als ein Deck).
   */
  readonly distinctDeckCount = computed(() => this.combinedDeckCommanderStats().length);

  /**
   * Decks und Commander in einer Rangliste: eigene Decks einzeln, Precons/Unverlinkte je Commander.
   */
  readonly combinedDeckCommanderStats = computed<CombinedRankEntry[]>(() => [
    ...this.deckStats().map((d) => ({
      key: `d:${d.deckId}`,
      name: d.deckName,
      cardName: d.commander,
      cardImageUrl: d.commanderImageUrl,
      games: d.games,
      wins: d.wins,
      winRate: d.winRate,
      playedBy: d.pilots,
      deckId: d.deckId,
      isDeleted: d.isDeleted,
    })),
    ...this.commanderStats().map((c) => ({
      key: `c:${c.commander}`,
      name: c.commander,
      cardName: c.commander,
      cardImageUrl: this.storedCommanderImageByName().get(c.commander.toLowerCase()),
      games: c.games,
      wins: c.wins,
      winRate: c.winRate,
      playedBy: c.playedBy.map((name) => ({ name, borrowed: false })),
      isPrecon: c.isPrecon,
    })),
  ]);

  /** Öffnet ein Deck aus der Rangliste in der Deck-Detailansicht (root-level Overlay, funktioniert von jedem Tab aus). */
  async openDeckFromRanking(deckId: string): Promise<void> {
    const deck = await this.deckService.getDeckById(deckId);
    // Ein Grabstein hat keine Kartenliste mehr - die Ansicht bliebe leer. Der Knopf wird für solche
    // Einträge gar nicht erst angezeigt, das hier ist die Absicherung gegen veraltete Daten.
    if (deck && !deck.deletedAt) this.viewer.open(deck);
  }

  /** Commander-Name → hinterlegtes Bild, damit auch commanderStats() gewählte Artworks zeigt. */
  private readonly storedCommanderImageByName = computed(() => {
    const map = new Map<string, string>();
    for (const { name, imageUrl } of this.storedDeckCommanders().values()) {
      if (imageUrl && !map.has(name.toLowerCase())) map.set(name.toLowerCase(), imageUrl);
    }
    return map;
  });

  /** Rangliste: nur qualifizierte Decks/Commander (>= Schwelle), sortiert nach Winrate. */
  readonly rankedCombinedStats = computed<CombinedRankEntry[]>(() =>
    this.combinedDeckCommanderStats()
      .filter((e) => e.games >= this.commanderQualificationThreshold())
      .sort(compareBySortMode(this.deckSortMode()))
  );

  /** Seitenweise Anzeige der Decks&Commander-Rangliste (10 pro Seite). */
  readonly combinedPage = signal(0);
  readonly combinedTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.rankedCombinedStats().length / PAGE_SIZE))
  );
  readonly combinedEffectivePage = computed(() =>
    Math.min(this.combinedPage(), this.combinedTotalPages() - 1)
  );
  readonly pagedCombinedStats = computed(() => {
    const start = this.combinedEffectivePage() * PAGE_SIZE;
    return this.rankedCombinedStats().slice(start, start + PAGE_SIZE);
  });

  // Erste drei aufs Siegertreppchen (ui/podium), der Rest bleibt Liste - siehe rank-sort.ts.
  private readonly combinedSplit = computed(() =>
    splitPodium(this.pagedCombinedStats(), this.combinedEffectivePage())
  );
  readonly pagedCombinedStatsRest = computed(() => this.combinedSplit().rest);
  readonly combinedRestOffset = computed(() =>
    podiumRestOffset(this.combinedEffectivePage(), PAGE_SIZE)
  );
  readonly combinedPodium = computed<PodiumEntry[]>(() =>
    this.combinedSplit().podium.map((e) => ({
      key: e.key,
      icon: e.isPrecon ? 'package' : undefined,
      iconLabel: e.isPrecon ? this.i18n.t('deck.preconBadge') : undefined,
      name: e.name,
      detail: this.rankDetail(e, this.deckSortMode()),
      value: this.rankValue(e, this.deckSortMode()),
      imageUrl: this.commanderImage(e.cardName, e.cardImageUrl),
    }))
  );

  /** Klick auf einen Treppchen-Platz der Decks&Commander-Rangliste zeigt die Karte groß - dasselbe
   * wie ein Klick auf das Vorschaubild in der Liste darunter. */
  openPodiumCard(entry: PodiumEntry): void {
    if (entry.imageUrl) {
      this.cardPreview.open(entry.imageUrl, this.commanderBackImage(entry.name), entry.name);
    }
  }



  /** Decks/Commander unterhalb der Schwelle, mit Anzeige wie viele Spiele noch bis zur Qualifikation fehlen. */
  readonly combinedInQualification = computed(() =>
    this.combinedDeckCommanderStats()
      .filter((e) => e.games < this.commanderQualificationThreshold())
      .map((e) => ({ ...e, gamesNeeded: this.commanderQualificationThreshold() - e.games }))
      .sort((a, b) => a.gamesNeeded - b.gamesNeeded || a.name.localeCompare(b.name))
  );

  /** Seitenweise Anzeige der Decks&Commander-Qualifikationsliste (10 pro Seite). */
  readonly combinedQualPage = signal(0);
  readonly combinedQualTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.combinedInQualification().length / PAGE_SIZE))
  );
  readonly combinedQualEffectivePage = computed(() =>
    Math.min(this.combinedQualPage(), this.combinedQualTotalPages() - 1)
  );
  readonly pagedCombinedInQualification = computed(() => {
    const start = this.combinedQualEffectivePage() * PAGE_SIZE;
    return this.combinedInQualification().slice(start, start + PAGE_SIZE);
  });



  /** Ob die nicht-qualifizierten Decks/Commander (Qualifikations-Liste) eingeblendet sind. */
  readonly showDeckQualification = signal(false);

  toggleDeckQualification(): void {
    this.showDeckQualification.update((v) => !v);
  }

  // --- Gruppenweite Lieblingsfarben & Farbkombinationen ---

  /** Umschalter wie im Profil-Tab: "games" gewichtet nach tatsächlich gespielten Partien je Deck
   * (Standard), "decks" zählt jedes Deck nur 1x, unabhängig davon, wie oft es gespielt wurde. */
  readonly colorStatsWeightMode = signal<ColorStatsWeightMode>('games');

  setColorStatsWeightMode(mode: ColorStatsWeightMode): void {
    this.colorStatsWeightMode.set(mode);
  }

  /** Wählt je nach aktivem Modus den passenden Zählwert eines Eintrags aus - identisch zu countFor() im Profil-Tab. */
  readonly colorCountFor = (entry: { gameCount: number; deckCount: number }): number =>
    this.colorStatsWeightMode() === 'games' ? entry.gameCount : entry.deckCount;

  /**
   * Farben und Farbkombinationen aller Decks (auch Precons) der betrachteten Gruppe in den
   * gefilterten Matches, nach Partien und nach Decks gezählt. Ohne eigene DB-Abfrage: die
   * Farbidentität kommt aus deckColorIdentities(); nicht lesbare (private) Decks fehlen.
   */
  private readonly groupColorAndComboStats = computed(() => {
    const identities = this.deckColorIdentities();
    const colorCounts = new Map<
      string,
      { gameCount: number; deckCount: number; decks: Set<string> }
    >();
    const comboCounts = new Map<
      string,
      { colors: string[]; gameCount: number; deckCount: number; decks: Set<string> }
    >();

    for (const match of this.viewedFilteredMatches()) {
      for (const p of match.players) {
        if (!p.deckId) continue;
        const identity = identities.get(p.deckId);
        if (identity === undefined) continue;

        const colors = FILTER_COLORS.filter((c) => identity.includes(c));
        for (const color of colors.length > 0 ? colors : [COLORLESS]) {
          const entry = colorCounts.get(color) ?? {
            gameCount: 0,
            deckCount: 0,
            decks: new Set<string>(),
          };
          entry.gameCount++;
          entry.decks.add(p.deckId);
          entry.deckCount = entry.decks.size;
          colorCounts.set(color, entry);
        }

        const comboKey = colors.join('');
        const combo = comboCounts.get(comboKey) ?? {
          colors,
          gameCount: 0,
          deckCount: 0,
          decks: new Set<string>(),
        };
        combo.gameCount++;
        combo.decks.add(p.deckId);
        combo.deckCount = combo.decks.size;
        comboCounts.set(comboKey, combo);
      }
    }

    // Immer alle sechs Achsen, auch mit 0 - das Netzdiagramm braucht eine feste Achsenmenge.
    const colorRanking: GroupColorEntry[] = COLOR_AXES.map((color) => ({
      color,
      gameCount: colorCounts.get(color)?.gameCount ?? 0,
      deckCount: colorCounts.get(color)?.deckCount ?? 0,
    }));
    const colorComboRanking: GroupColorComboEntry[] = [...comboCounts.values()].map((c) => ({
      colors: c.colors,
      gameCount: c.gameCount,
      deckCount: c.deckCount,
    }));

    return { colorRanking, colorComboRanking };
  });

  /**
   * Meistgespielte Karten der Gruppe (Wunsch des Users, 08.12.2026): wie im Profil, aber über alle
   * Decks der gefilterten Partien. Eine Karte zählt je Deck einmal; "Nach Partien" gewichtet mit
   * den Partien dieses Decks, "Nach Decks" zählt die Decks. Precons zählen mit.
   */
  private readonly groupCardCounts = computed(() => {
    const cards = this.deckCardNames();
    const gamesPerDeck = new Map<string, number>();
    for (const match of this.viewedFilteredMatches()) {
      for (const p of match.players) {
        if (p.deckId) gamesPerDeck.set(p.deckId, (gamesPerDeck.get(p.deckId) ?? 0) + 1);
      }
    }
    const counts = new Map<string, { cardName: string; imageUrl: string | null; gameCount: number; deckCount: number }>();
    for (const [deckId, games] of gamesPerDeck) {
      for (const card of cards.get(deckId) ?? []) {
        const entry = counts.get(card.cardName) ?? {
          cardName: card.cardName,
          imageUrl: null,
          gameCount: 0,
          deckCount: 0,
        };
        entry.gameCount += games;
        entry.deckCount += 1;
        entry.imageUrl ??= card.imageUrl;
        counts.set(card.cardName, entry);
      }
    }
    return [...counts.values()];
  });

  /** Top 10 nach gewähltem Modus; bei Gleichstand der andere Wert, dann alphabetisch. */
  private readonly rankedGroupCards = computed(() => {
    const other = (e: { gameCount: number; deckCount: number }) =>
      this.colorStatsWeightMode() === 'games' ? e.deckCount : e.gameCount;
    return [...this.groupCardCounts()]
      .sort(
        (a, b) =>
          this.colorCountFor(b) - this.colorCountFor(a) ||
          other(b) - other(a) ||
          a.cardName.localeCompare(b.cardName),
      )
      .slice(0, 10);
  });

  private readonly groupCardsSplit = computed(() => splitPodium(this.rankedGroupCards(), 0));
  readonly groupCardsRest = computed(() => this.groupCardsSplit().rest);
  readonly groupCardsPodium = computed<PodiumEntry[]>(() =>
    this.groupCardsSplit().podium.map((c) => ({
      key: c.cardName,
      name: c.cardName,
      detail: '',
      value: `${this.colorCountFor(c)}×`,
      imageUrl: c.imageUrl,
    })),
  );
  readonly maxGroupCardCount = computed(() =>
    Math.max(1, ...this.rankedGroupCards().map((c) => this.colorCountFor(c))),
  );

  openGroupCard(entry: PodiumEntry): void {
    if (entry.imageUrl) this.cardPreview.open(entry.imageUrl, null, entry.name);
  }

  /** Farbverteilung als Netzdiagramm - feste Achsenreihenfolge, siehe COLOR_AXES. */
  readonly groupColorRadarChart = computed<RadarChartDatum[]>(() =>
    this.groupColorAndComboStats().colorRanking.map((stat) => ({
      label: this.colorLabel(stat.color),
      value: this.colorCountFor(stat),
      color: this.colorVar(stat.color),
      symbol: stat.color,
    })),
  );

  readonly rankedGroupColorCombos = computed(() =>
    [...this.groupColorAndComboStats().colorComboRanking].sort(
      (a, b) => this.colorCountFor(b) - this.colorCountFor(a),
    ),
  );

  /** Höchster Zählwert für die relative Balkenbreite in der Farbkombinations-Rangliste. */
  readonly maxGroupColorComboCount = computed(() =>
    Math.max(1, ...this.rankedGroupColorCombos().map((c) => this.colorCountFor(c))),
  );

  // Farb-Hilfen für die Vorlage, Logik in color-combo-names.ts.
  readonly colorVar = colorVar;
  readonly colorLabel = (color: string): string => colorLabel(this.i18n, color);
  readonly colorComboLabel = (colors: string[]): string => colorComboLabel(this.i18n, colors);
  readonly comboColors = (colors: string[]): string[] => sortColors(colors);

  /** Umschalter Gruppe/Global; "Global" rendert GlobalStats (funktioniert ohne Login). */
  readonly viewScope = signal<StatsScope>('group');

  setViewScope(scope: StatsScope): void {
    this.personTarget.set(null);
    this.viewScope.set(scope);
  }

  // --- Spieler-Details ---

  readonly selectedPlayer = signal<string | null>(null);
  readonly selectedCommanderDetail = signal<string | null>(null);
  readonly selectedDeckDetail = signal<string | null>(null);

  /** Suchfeld für die Spielerauswahl unten - ersetzt die frühere Chip-Wand mit einem Klick pro
   * Spieler, die bei großen Gruppen (50+ Leute) den halben Screen gefüllt hat. */
  readonly playerSearchQuery = signal('');

  readonly filteredPlayersForDetail = computed(() => {
    const query = this.playerSearchQuery().trim().toLowerCase();
    const all = this.mtg.allPlayers();
    if (!query) return all;
    return all.filter((p) => p.toLowerCase().includes(query));
  });

  selectPlayer(player: string): void {
    const isSame = this.selectedPlayer() === player;
    this.selectedPlayer.set(isSame ? null : player);
    this.playerSearchQuery.set('');
    this.selectedCommanderDetail.set(null);
    this.selectedDeckDetail.set(null);
    this.showPlayerDecks.set(false);
    this.showPlayerCommanders.set(false);
  }

  toggleCommanderDetail(commander: string): void {
    if (this.isSingleMode() !== null) return;
    this.selectedCommanderDetail.set(
      this.selectedCommanderDetail() === commander ? null : commander
    );
  }

  toggleDeckDetail(deckId: string): void {
    if (this.isSingleMode() !== null) return;
    this.selectedDeckDetail.set(this.selectedDeckDetail() === deckId ? null : deckId);
  }

  private readonly selectedPlayerMatches = computed<Match[]>(() => {
    const player = this.selectedPlayer();
    if (!player) return [];
    return this.filteredMatches().filter((m) => m.players.some((p) => p.name === player));
  });

  readonly playerTotalGames = computed(() => this.selectedPlayerMatches().length);

  /** Nur Matches, in denen für den gewählten Spieler eine Platzierung eingetragen wurde (rein optionale Zusatz-Info). */
  private readonly playerPlacements = computed<number[]>(() => {
    const player = this.selectedPlayer();
    if (!player) return [];
    return this.selectedPlayerMatches()
      .map((m) => m.players.find((p) => p.name === player)?.placement)
      .filter((v): v is number => v != null);
  });

  readonly playerPlacementCount = computed(() => this.playerPlacements().length);

  readonly playerAveragePlacement = computed(() => {
    const placements = this.playerPlacements();
    if (placements.length === 0) return null;
    return placements.reduce((sum, p) => sum + p, 0) / placements.length;
  });

  readonly playerTotalWins = computed(() => {
    const player = this.selectedPlayer();
    if (!player) return 0;
    return this.selectedPlayerMatches().filter((m) => this.isPlayerWinner(m, player)).length;
  });

  readonly playerWinRate = computed(() => {
    const games = this.playerTotalGames();
    return games > 0 ? (this.playerTotalWins() / games) * 100 : 0;
  });

  readonly playerModeStats = computed(() => {
    const player = this.selectedPlayer();
    if (!player) return [];

    const stats = new Map<GameMode, { games: number; wins: number }>();
    for (const match of this.selectedPlayerMatches()) {
      const entry = stats.get(match.mode) ?? { games: 0, wins: 0 };
      entry.games++;
      if (this.isPlayerWinner(match, player)) entry.wins++;
      stats.set(match.mode, entry);
    }

    return [...stats.entries()]
      .map(([mode, s]) => ({ mode, ...s, winRate: s.games > 0 ? (s.wins / s.games) * 100 : 0 }))
      .sort((a, b) => b.games - a.games);
  });

  readonly playerFormatStats = computed(() => {
    const player = this.selectedPlayer();
    if (!player) return [];

    const stats = new Map<DeckFormat, { games: number; wins: number }>();
    for (const match of this.selectedPlayerMatches()) {
      if (match.format === null) continue; // Spezialevent hat kein Format, zählt hier nicht mit
      const entry = stats.get(match.format) ?? { games: 0, wins: 0 };
      entry.games++;
      if (this.isPlayerWinner(match, player)) entry.wins++;
      stats.set(match.format, entry);
    }

    return [...stats.entries()]
      .map(([format, s]) => ({ format, ...s, winRate: s.games > 0 ? (s.wins / s.games) * 100 : 0 }))
      .sort((a, b) => b.games - a.games);
  });

  readonly playerCommanderStats = computed(() => {
    const player = this.selectedPlayer();
    if (!player) return [];

    const stats = new Map<string, { games: number; wins: number }>();
    for (const match of this.selectedPlayerMatches()) {
      const entry0 = match.players.find((p) => p.name === player);
      if (!entry0?.commander) continue;
      const entry = stats.get(entry0.commander) ?? { games: 0, wins: 0 };
      entry.games++;
      if (this.isPlayerWinner(match, player)) entry.wins++;
      stats.set(entry0.commander, entry);
    }

    return [...stats.entries()]
      .map(([commander, s]) => ({
        commander,
        ...s,
        winRate: s.games > 0 ? (s.wins / s.games) * 100 : 0,
      }))
      .sort(compareBySortMode(this.playerCommanderSortMode()));
  });

  /** Deck-Stats des ausgewählten Spielers (eigene + geliehene Decks, die er selbst gespielt hat). */
  readonly playerDeckStats = computed(() => {
    const player = this.selectedPlayer();
    if (!player) return [];

    const stats = new Map<
      string,
      {
        deckName: string;
        isPrecon: boolean;
        ownerId?: string;
        ownerPlayerId?: string;
        games: number;
        wins: number;
        commander?: string;
      }
    >();
    for (const match of this.selectedPlayerMatches()) {
      const entry0 = match.players.find((p) => p.name === player);
      if (!entry0?.deckId) continue;
      const entry = stats.get(entry0.deckId) ?? {
        deckName: entry0.deckName ?? 'Unbekanntes Deck',
        isPrecon: entry0.deckIsPrecon ?? false,
        ownerId: entry0.deckOwnerId,
        ownerPlayerId: entry0.deckOwnerPlayerId,
        games: 0,
        wins: 0,
      };
      entry.games++;
      if (entry0.commander) entry.commander = entry0.commander;
      if (this.isPlayerWinner(match, player)) entry.wins++;
      stats.set(entry0.deckId, entry);
    }

    const stored = this.storedDeckCommanders();
    const geloescht = this.deletedDeckIds();
    return [...stats.entries()]
      .map(([deckId, s]) => {
        const ownerName = this.deckOwnerName(s.ownerId, s.ownerPlayerId);
        const storedCommander = stored.get(deckId);
        return {
          deckId,
          deckName: s.deckName,
          isPrecon: s.isPrecon,
          isDeleted: geloescht.has(deckId),
          games: s.games,
          wins: s.wins,
          winRate: s.games > 0 ? (s.wins / s.games) * 100 : 0,
          borrowed: ownerName !== null && ownerName !== player,
          ownerName,
          commander: storedCommander?.name ?? s.commander,
          commanderImageUrl: storedCommander?.imageUrl ?? null,
        };
      })
      .sort(compareBySortMode(this.playerDeckSortMode()));
  });

  /** Ob die ausklappbaren "Decks"/"Gespielte Commander"-Bereiche in den Spieler-Details offen sind. */
  readonly showPlayerDecks = signal(false);
  readonly showPlayerCommanders = signal(false);

  togglePlayerDecks(): void {
    this.showPlayerDecks.update((v) => !v);
  }

  togglePlayerCommanders(): void {
    this.showPlayerCommanders.update((v) => !v);
  }

  readonly commanderDetailStats = computed(() => {
    const player = this.selectedPlayer();
    const commander = this.selectedCommanderDetail();
    if (!player || !commander) return [];

    const stats = new Map<GameMode, { games: number; wins: number }>();
    for (const match of this.filteredMatches()) {
      const entry0 = match.players.find((p) => p.name === player);
      if (!entry0 || entry0.commander !== commander) continue;
      const entry = stats.get(match.mode) ?? { games: 0, wins: 0 };
      entry.games++;
      if (this.isPlayerWinner(match, player)) entry.wins++;
      stats.set(match.mode, entry);
    }

    return [...stats.entries()]
      .map(([mode, s]) => ({ mode, ...s, winRate: s.games > 0 ? (s.wins / s.games) * 100 : 0 }))
      .sort((a, b) => b.games - a.games);
  });

  /** Wie commanderDetailStats(), aber für ein aufgeklapptes Deck statt einen Commander. */
  readonly deckDetailStats = computed(() => {
    const player = this.selectedPlayer();
    const deckId = this.selectedDeckDetail();
    if (!player || !deckId) return [];

    const stats = new Map<GameMode, { games: number; wins: number }>();
    for (const match of this.filteredMatches()) {
      const entry0 = match.players.find((p) => p.name === player);
      if (!entry0 || entry0.deckId !== deckId) continue;
      const entry = stats.get(match.mode) ?? { games: 0, wins: 0 };
      entry.games++;
      if (this.isPlayerWinner(match, player)) entry.wins++;
      stats.set(match.mode, entry);
    }

    return [...stats.entries()]
      .map(([mode, s]) => ({ mode, ...s, winRate: s.games > 0 ? (s.wins / s.games) * 100 : 0 }))
      .sort((a, b) => b.games - a.games);
  });

  // --- Head-to-Head ---

  /** Ob die Head-to-Head-Sektion ausgeklappt ist - standardmäßig eingeklappt, da nicht jeder das immer sehen will. */
  readonly showH2h = signal(false);

  toggleH2h(): void {
    this.showH2h.update((v) => !v);
  }

  readonly h2hPlayerA = signal<string | null>(null);
  readonly h2hPlayerB = signal<string | null>(null);

  setH2hPlayerA(player: string): void {
    this.h2hPlayerA.set(player || null);
  }

  setH2hPlayerB(player: string): void {
    this.h2hPlayerB.set(player || null);
  }

  /**
   * Head-to-Head (R4, docs/statistik-konsolidierung-2026-12.md): alle Partien der aktiven Gruppe,
   * in denen beide mitgespielt haben - auch Excel-Importe, ohne die frühere Grenze 17.07.2026.
   * Spiele ich selbst mit, ist es mein eigenes Duell: dann zählen auch gesperrte Jahre und Modi
   * (Jahr, gewählte Modi und Format der Auswahl gelten weiter). Ein Duell zweier anderer folgt
   * den Freigaben wie die übrige Gruppenstatistik.
   */
  private readonly h2hMatches = computed<Match[]>(() => {
    const a = this.h2hPlayerA();
    const b = this.h2hPlayerB();
    if (!a || !b || a === b) return [];
    const me = this.mtg.myPlayerName();
    let source: Match[];
    if (me && (a === me || b === me)) {
      const year = this.selectedYear();
      const years = this.mtg.statYears();
      const modes = this.selectedModes();
      source = this.applyFormatFilter(
        this.mtg
          .history()
          .filter(
            (m) =>
              m.countsInGeneralStats !== false &&
              (year === 'Alle' || statYearOf(m.date, years) === year) &&
              modes.has(m.mode),
          ),
      );
    } else {
      source = this.filteredMatches();
    }
    return source.filter(
      (m) => m.players.some((p) => p.name === a) && m.players.some((p) => p.name === b),
    );
  });

  readonly h2hGames = computed(() => this.h2hMatches().length);

  readonly h2hWinsA = computed(() => {
    const a = this.h2hPlayerA();
    if (!a) return 0;
    return this.h2hMatches().filter((m) => this.isPlayerWinner(m, a)).length;
  });

  readonly h2hWinsB = computed(() => {
    const b = this.h2hPlayerB();
    if (!b) return 0;
    return this.h2hMatches().filter((m) => this.isPlayerWinner(m, b)).length;
  });

  /** Spiele, die weder A noch B gewonnen hat (bei mehr als 2 Teilnehmern im Match möglich). */
  readonly h2hWinsOther = computed(
    () => this.h2hGames() - this.h2hWinsA() - this.h2hWinsB()
  );

  /**
   * Direktvergleich als ein geteilter Balken: zeigt auf einen Blick, wer wie deutlich vorn liegt.
   */
  readonly h2hSegments = computed<SplitSegment[]>(() => [
    { label: this.h2hPlayerA() ?? '', value: this.h2hWinsA(), color: 'var(--series-1)' },
    { label: this.h2hPlayerB() ?? '', value: this.h2hWinsB(), color: 'var(--series-2)' },
    {
      label: this.i18n.t('stats.h2h.otherWinner'),
      value: this.h2hWinsOther(),
      color: 'var(--series-neutral)',
    },
  ]);

  private h2hCommanderStatsFor(player: string): { commander: string; games: number; wins: number; winRate: number }[] {
    const stats = new Map<string, { games: number; wins: number }>();
    for (const match of this.h2hMatches()) {
      const entry0 = match.players.find((p) => p.name === player);
      if (!entry0?.commander) continue;
      const entry = stats.get(entry0.commander) ?? { games: 0, wins: 0 };
      entry.games++;
      if (this.isPlayerWinner(match, player)) entry.wins++;
      stats.set(entry0.commander, entry);
    }
    return [...stats.entries()]
      .map(([commander, s]) => ({ commander, ...s, winRate: s.games > 0 ? (s.wins / s.games) * 100 : 0 }))
      .sort((a, b) => b.games - a.games);
  }

  readonly h2hCommanderStatsA = computed(() => {
    const a = this.h2hPlayerA();
    return a ? this.h2hCommanderStatsFor(a) : [];
  });

  readonly h2hCommanderStatsB = computed(() => {
    const b = this.h2hPlayerB();
    return b ? this.h2hCommanderStatsFor(b) : [];
  });

  private isPlayerWinner(match: Match, playerName: string): boolean {
    const player = match.players.find((p) => p.name === playerName);
    return isMatchWinner(match.mode, match.winner, playerName, player?.team, player?.isArchenemy);
  }

  readonly medal = medalFor;

  // --- Hard-Reset (Danger Zone) ---

  readonly showResetConfirm = signal(false);
  readonly resetConfirmText = signal('');

  openResetConfirm(): void {
    this.showResetConfirm.set(true);
    this.resetConfirmText.set('');
  }

  closeResetConfirm(): void {
    this.showResetConfirm.set(false);
    this.resetConfirmText.set('');
    this.resetError.set('');
  }

  updateResetConfirmText(value: string): void {
    this.resetConfirmText.set(value);
  }

  readonly canConfirmReset = computed(() => this.i18n.isDeleteConfirmed(this.resetConfirmText()));
  readonly resetError = signal('');
  readonly resetBusy = signal(false);

  async confirmReset(): Promise<void> {
    if (!this.canConfirmReset()) return;

    this.resetBusy.set(true);
    this.resetError.set('');

    const result = await this.mtg.resetAllData();

    this.resetBusy.set(false);

    if (!result.success) {
      this.resetError.set(result.error ?? this.i18n.t('stats.msg.unknownDeleteError'));
      return;
    }

    this.closeResetConfirm();
    this.selectedPlayer.set(null);
    this.selectedCommanderDetail.set(null);
    this.selectedDeckDetail.set(null);
  }
}
