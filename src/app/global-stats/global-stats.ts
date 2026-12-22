import { Component, Signal, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  DeckService,
  GlobalDeckStat,
  GlobalCommanderStat,
  GlobalOverviewStats,
  ColorStat,
  ColorComboStat,
  GlobalGameStats,
} from '../deck.service';
import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { WIN_CONDITIONS } from '../models';
import { COLOR_AXES } from '../color-filter-match';
import { BarChart, BarChartDatum } from '../ui/bar-chart/bar-chart';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import { GameMode } from '../models';
import { DeckViewerService } from '../deck-viewer.service';
import { AuthService } from '../auth.service';
import { CardImageLookupService } from '../card-image-lookup.service';
import { CardPreviewService } from '../card-preview.service';
import { I18nService } from '../i18n.service';
import { CardImage } from '../card-image/card-image';
import { LoginRequired } from '../login-required/login-required';
import { Meter } from '../ui/meter/meter';
import { Pager } from '../ui/pager/pager';
import { RadarChart, RadarChartDatum } from '../ui/radar-chart/radar-chart';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';
import { StatsFilterBar } from '../ui/stats-filter-bar/stats-filter-bar';
import { StatsFilterService } from '../stats-filter.service';
import { colorComboLabel, colorLabel, colorRadarData, colorVar, sortColors } from '../color-combo-names';
import {
  RankSortMode,
  compareBySortMode,
  barValue,
  rankValueText,
  rankDetailText,
  barMax,
  splitPodium,
  sharedPlaces,
} from '../rank-sort';
import { Podium, PodiumEntry } from '../ui/podium/podium';

const PAGE_SIZE = 10;

/**
 * Mindestanzahl Partien, ab der ein Deck/Commander in der Winrate-Sortierung auftaucht - fix, nicht
 * wie im Gruppen-Scope vom Host konfigurierbar (Global hat keinen einzelnen Host). Gilt bewusst NUR
 * für "Nach Winrate": nach Siegen/Spielen sortiert bliebe sonst die ursprüngliche Absicht ("Global
 * zeigt alle") ohne den verzerrenden Effekt (ein 1x gespielter Commander mit 100% Winrate würde die
 * Winrate-Liste sonst anführen).
 */
const QUALIFICATION_THRESHOLD = 10;

/**
 * Bündelt Sortierung, Winrate-Qualifikation und Pagination für EINE Rangliste (Decks oder
 * Commander) - beide brauchen exakt dieselbe Logik, nur mit unterschiedlichen Rohdaten. Eine
 * einfache Klasse aus Signalen/Computeds statt zweimal denselben Satz Felder in der Komponente,
 * genau wie bei den bestehenden Ranglisten im Stats-Tab (dort aber nicht extrahiert, weil es dort
 * nur je eine Instanz pro Feld gab - hier bräuchte es sie doppelt).
 */
class QualifiedRanking<T extends { name: string; games: number; wins: number; winRate: number }> {
  readonly sortMode = signal<RankSortMode>('winRate');
  readonly page = signal(0);
  readonly qualPage = signal(0);
  readonly showQualification = signal(false);

  readonly ranked: Signal<T[]>;
  readonly inQualification: Signal<(T & { gamesNeeded: number })[]>;
  readonly totalPages: Signal<number>;
  readonly effectivePage: Signal<number>;
  readonly paged: Signal<T[]>;
  /** Die ersten drei der ersten Seite - stehen auf dem Treppchen statt in der Liste. */
  readonly podium: Signal<T[]>;
  /** Die Zeilen der aktuellen Seite ohne die, die schon auf dem Treppchen stehen. */
  readonly pagedRest: Signal<T[]>;
  /** Platz je Eintrag - bei Gleichstand derselbe. */
  readonly places: Signal<Map<T, number>>;
  readonly qualTotalPages: Signal<number>;
  readonly qualEffectivePage: Signal<number>;
  readonly pagedQualification: Signal<(T & { gamesNeeded: number })[]>;

  constructor(source: () => T[]) {
    this.ranked = computed(() => {
      const mode = this.sortMode();
      const all = source();
      const list = mode === 'winRate' ? all.filter((e) => e.games >= QUALIFICATION_THRESHOLD) : all;
      return [...list].sort(compareBySortMode(mode));
    });

    this.inQualification = computed(() => {
      if (this.sortMode() !== 'winRate') return [];
      return source()
        .filter((e) => e.games < QUALIFICATION_THRESHOLD)
        .map((e) => ({ ...e, gamesNeeded: QUALIFICATION_THRESHOLD - e.games }))
        .sort((a, b) => a.gamesNeeded - b.gamesNeeded || a.name.localeCompare(b.name));
    });

    this.totalPages = computed(() => Math.max(1, Math.ceil(this.ranked().length / PAGE_SIZE)));
    this.effectivePage = computed(() => Math.min(this.page(), this.totalPages() - 1));
    this.paged = computed(() => {
      const start = this.effectivePage() * PAGE_SIZE;
      return this.ranked().slice(start, start + PAGE_SIZE);
    });

    const split = computed(() => splitPodium(this.paged(), this.effectivePage()));
    this.podium = computed(() => split().podium);
    this.pagedRest = computed(() => split().rest);
    this.places = computed(() => sharedPlaces(this.ranked(), this.sortMode()));

    this.qualTotalPages = computed(() =>
      Math.max(1, Math.ceil(this.inQualification().length / PAGE_SIZE)),
    );
    this.qualEffectivePage = computed(() => Math.min(this.qualPage(), this.qualTotalPages() - 1));
    this.pagedQualification = computed(() => {
      const start = this.qualEffectivePage() * PAGE_SIZE;
      return this.inQualification().slice(start, start + PAGE_SIZE);
    });
  }

  toggleQualification(): void {
    this.showQualification.update((v) => !v);
  }
}

/**
 * Weltweite Statistik über ALLE Spieler der Website hinweg - Decks, Commander, Lieblingsfarben und
 * Farbkombinationen. Bewusst eine eigenständige, schlanke Komponente statt Teil von StatsTab: die
 * ist komplett auf einen eingeloggten Account ausgelegt (Excel-Import, Danger Zone, Reparatur-
 * Tools, Berechtigungsprüfungen), hier soll aber - wie beim öffentlichen Deck-Browser/der
 * öffentlichen Kartensuche (public-deck-browser.ts/public-card-search.ts, dieselbe Begründung in
 * deren Doc-Kommentar) - auch ganz ohne Login etwas Sinnvolles zu sehen sein. app.html rendert
 * diese Komponente direkt für abgemeldete Besucher im Stats-Tab, und StatsTab selbst benutzt sie
 * für ihren eigenen "Global"-Umschalter (siehe stats-tab.html) - eine Implementierung für beide
 * Fälle, kein doppelter Code.
 *
 * RLS beschränkt einen normalen Query strikt auf die eigenen Gruppen (is_group_member(group_id)) -
 * die Daten kommen deshalb aus drei SECURITY DEFINER-Funktionen
 * (sql/global-stats-functions-2026-09-03.sql, sql/global-overview-stats-2026-09-04.sql), die NUR
 * aggregierte Zahlen liefern, keine Spielernamen (siehe
 * DeckService.getGlobalDeckCommanderStats()).
 */
@Component({
  selector: 'app-global-stats',
  imports: [
    FormsModule,
    NgTemplateOutlet,
    CardImage,
    LoginRequired,
    Meter,
    Pager,
    RadarChart,
    ManaSymbol,
    StatsFilterBar,
    Podium,
    BarChart,
    InfoToggle,
    DatePipe,
    DecimalPipe,
  ],
  templateUrl: './global-stats.html',
  styleUrl: './global-stats.scss',
})
export class GlobalStats {
  private readonly deckService = inject(DeckService);
  private readonly viewer = inject(DeckViewerService);
  private readonly cardImages = inject(CardImageLookupService);
  readonly auth = inject(AuthService);
  readonly cardPreview = inject(CardPreviewService);
  readonly i18n = inject(I18nService);

  readonly barValue = barValue;
  readonly rankValue = rankValueText;
  readonly rankDetail = (e: { wins: number; games: number; winRate: number }, mode: RankSortMode) =>
    rankDetailText(e, mode, this.i18n.t('stats.wins'));
  readonly barMax = barMax;
  readonly qualificationThreshold = QUALIFICATION_THRESHOLD;

  readonly loading = signal(true);

  /** Unterreiter, immer nur einer sichtbar (Wunsch des Users, 22.12.2026). */
  readonly chapters = ['overview', 'decks', 'commanders', 'colors'] as const;
  readonly chapter = signal<(typeof this.chapters)[number]>('overview');

  openChapter(c: (typeof this.chapters)[number], event: Event): void {
    this.chapter.set(c);
    (event.currentTarget as HTMLElement | null)?.scrollIntoView({
      inline: 'center',
      block: 'nearest',
      behavior: 'smooth',
    });
  }

  /** null = Übersichtszahlen nicht verfügbar (SQL-Migration noch nicht gelaufen) -> Kacheln aus. */
  private readonly overviewRaw = signal<GlobalOverviewStats | null>(null);
  readonly overview = this.overviewRaw.asReadonly();

  private readonly deckStatsRaw = signal<GlobalDeckStat[]>([]);
  private readonly commanderStatsRaw = signal<GlobalCommanderStat[]>([]);
  private readonly colorAndCombo = signal<{
    colorRanking: ColorStat[];
    colorComboRanking: ColorComboStat[];
  }>({ colorRanking: [], colorComboRanking: [] });

  readonly decks = new QualifiedRanking<GlobalDeckStat>(() => this.deckStatsRaw());
  /** Ohne Bild vom Server (kein öffentliches Deck mit diesem Commander) das Bild zum Namen. */
  private readonly commanderStats = computed(() => {
    const images = this.cardImages.entries();
    return this.commanderStatsRaw().map((e) =>
      e.commanderImageUrl
        ? e
        : {
            ...e,
            commanderImageUrl: images.get(CardImageLookupService.key(e.name))?.imageUrl ?? null,
          },
    );
  });
  readonly commanders = new QualifiedRanking<GlobalCommanderStat>(() => this.commanderStats());

  /**
   * Verschiedene Commander weltweit - bewusst NUR hier, direkt an der Commander-Rangliste, und
   * nicht in den Übersichts-Kacheln: dort steht die Deck-Anzahl. Zählt alle Commander der
   * Rangliste inkl. der noch nicht qualifizierten, ist also unabhängig von der Sortierung.
   */
  readonly distinctCommanderCount = computed(() => this.commanderStatsRaw().length);

  // --- Siegertreppchen (ui/podium) für die ersten drei Plätze der beiden Ranglisten. Die Liste
  // darunter läuft ab Platz 4 weiter, siehe splitPodium()/sharedPlaces() in rank-sort.ts. ---

  private podiumFields(e: {
    name: string;
    games: number;
    wins: number;
    winRate: number;
    commanderImageUrl: string | null;
  }, mode: RankSortMode) {
    return {
      name: e.name,
      detail: rankDetailText(e, mode, this.i18n.t('stats.wins')),
      value: rankValueText(e, mode),
      imageUrl: e.commanderImageUrl,
    };
  }

  /** Bild des zweiten Commanders je Deck auf dem Treppchen (Partner) - nachgeladen, die globale
   * Statistik kennt nur den ersten (Design-Audit 16.12.2026). */
  private readonly podiumPartnerImages = signal<ReadonlyMap<string, string | null>>(new Map());

  readonly deckPodium = computed<PodiumEntry[]>(() =>
    this.decks.podium().map((e) => ({
      key: e.deckId,
      place: this.decks.places().get(e),
      ...this.podiumFields(e, this.decks.sortMode()),
      secondImageUrl: this.podiumPartnerImages().get(e.deckId) ?? null,
    })),
  );

  readonly commanderPodium = computed<PodiumEntry[]>(() =>
    this.commanders.podium().map((e) => ({
      key: e.name,
      place: this.commanders.places().get(e),
      ...this.podiumFields(e, this.commanders.sortMode()),
    })),
  );

  /** Klick auf einen Treppchen-Platz zeigt die Karte groß - dasselbe wie ein Klick auf das
   * Vorschaubild in der Liste darunter. */
  openPodiumEntry(entry: PodiumEntry): void {
    if (entry.imageUrl) this.cardPreview.open(entry.imageUrl, null, entry.name);
  }

  // --- Kategorie-/Format-Filter (eigenständig, kein Bezug zu MtgService.statVisibility - Global
  // hat keinen Host, der Sichtbarkeit pro Account einschränken könnte, also auch keine Sperr-Chips
  // wie im Stats-Tab). Jede Änderung löst über den Effect unten einen Neu-Abruf der beiden
  // RPC-Funktionen aus - anders als im Stats-Tab (dort clientseitiger Filter auf bereits geladenen
  // Matches) müssen hier die Filter als Parameter an die serverseitige Aggregation gehen, da
  // einzelne Match-Zeilen die Datenbank nie verlassen. ---

  /**
   * Format und Modus aus der gemeinsamen Auswahl des Statistik-Tabs (StatsFilterService); ein Jahr
   * kennen die Server-Zahlen nicht. Startformat Commander: diese Ansicht besteht fast nur aus
   * Deck-/Commander-Ranglisten, und die sind über alle Formate hinweg nicht vergleichbar.
   */
  readonly filter = inject(StatsFilterService);
  readonly selectedFormat = computed(() => this.filter.format());

  /** Deck-/Commander-Ranglisten sind nur innerhalb eines Formats vergleichbar - siehe Stats-Tab. */
  readonly deckComparisonAvailable = computed(() => this.selectedFormat() !== 'Alle');

  constructor() {
    // Nur für die gerade sichtbaren Zeilen nachladen.
    effect(() => {
      const visible = [
        ...this.commanders.paged(),
        ...(this.commanders.showQualification() ? this.commanders.pagedQualification() : []),
      ];
      for (const e of visible) if (!e.commanderImageUrl) this.cardImages.request(e.name);
    });

    effect(() => {
      const ids = this.decks.podium().map((e) => e.deckId).filter((id) => !this.podiumPartnerImages().has(id));
      if (ids.length === 0) return;
      void this.deckService.getStoredCommanders(ids).then((found) => {
        this.podiumPartnerImages.update((current) => {
          const next = new Map(current);
          for (const id of ids) next.set(id, found.get(id)?.partner?.imageUrl ?? null);
          return next;
        });
      });
    });

    effect(() => {
      // "Alles ausgewählt" wird als null (= kein Filter) durchgereicht statt als volle Liste - das
      // ist der unveränderte Default-Aufruf von vorher und spart der DB die Filterprüfung.
      const mode = this.filter.mode();
      const modes = mode === 'Alle' ? null : [mode];
      const format = this.selectedFormat();
      const formats = format === 'Alle' ? null : [format];

      this.loading.set(true);
      Promise.all([
        this.deckService.getGlobalDeckCommanderStats(modes, formats),
        this.deckService.getGlobalColorAndComboStats(modes, formats),
        this.deckService.getGlobalOverviewStats(modes, formats),
        this.deckService.getGlobalGameStats(modes, formats),
      ]).then(([deckCommander, colors, overview, games]) => {
        this.gameStats.set(games);
        this.deckStatsRaw.set(deckCommander.decks);
        this.commanderStatsRaw.set(deckCommander.commanders);
        this.colorAndCombo.set(colors);
        this.overviewRaw.set(overview);
        this.loading.set(false);
      });
    });
  }

  /** Öffnet ein Deck aus der Rangliste in der Deck-Detailansicht - nur für eingeloggte Nutzer im
   * Template verlinkt (DeckViewerService ist auf einen Account ausgelegt, siehe Klassen-Kommentar). */
  async openDeck(deckId: string): Promise<void> {
    const deck = await this.deckService.getDeckById(deckId);
    if (deck) this.viewer.open(deck);
  }

  // --- Lieblingsfarben & Farbkombinationen - dieselbe Darstellung wie im Stats-Tab (Gruppen-Scope)
  // und im Profil-Tab, hier lokal dupliziert (Komponenten-Logik ist nicht wie ein Service
  // gemeinsam nutzbar, ohne die Klassen eigens dafür umzubauen - das wäre eine größere,
  // fachfremde Umstrukturierung).

  readonly colorStatsWeightMode = signal<'games' | 'decks'>('games');

  setColorStatsWeightMode(mode: 'games' | 'decks'): void {
    this.colorStatsWeightMode.set(mode);
  }

  readonly colorCountFor = (entry: { gameCount: number; deckCount: number }): number =>
    this.colorStatsWeightMode() === 'games' ? entry.gameCount : entry.deckCount;

  // Farb-Hilfen für die Vorlage, Logik in color-combo-names.ts.
  readonly colorVar = colorVar;
  readonly colorLabel = (color: string): string => colorLabel(this.i18n, color);
  readonly colorComboLabel = (colors: string[]): string => colorComboLabel(this.i18n, colors);
  readonly comboColors = (colors: string[]): string[] => sortColors(colors);

  readonly colorRadarChart = computed<RadarChartDatum[]>(() =>
    colorRadarData(this.i18n, this.colorAndCombo().colorRanking, this.colorCountFor),
  );

  readonly rankedColorCombos = computed(() =>
    [...this.colorAndCombo().colorComboRanking].sort(
      (a, b) => this.colorCountFor(b) - this.colorCountFor(a),
    ),
  );

  readonly maxColorComboCount = computed(() =>
    Math.max(1, ...this.rankedColorCombos().map((c) => this.colorCountFor(c))),
  );

  // --- Allgemeine Spiel-Statistik (Wunsch des Users, 17.12.2026): Spieldauer, Siegzug, Siegarten,
  // Zugreihenfolge, Winrate je Farbe/Farbkombination - gerechnet auf dem Server
  // (sql/global-spiel-statistik-2026-12-17.sql), dieselben Regeln wie match-insights.ts. ---

  /** null = Migration fehlt, dann bleiben die Kästen aus. */
  readonly gameStats = signal<GlobalGameStats | null>(null);

  /** Farbkombinationen erst ab so vielen Partien - eine Winrate aus drei Partien sagt nichts. */
  readonly comboMinGames = 10;

  formatMinutes(minutes: number): string {
    if (minutes < 60) return this.i18n.t('match.durationMinutes', { min: minutes });
    return this.i18n.t('match.durationHours', { h: Math.floor(minutes / 60), min: minutes % 60 });
  }

  readonly durationChart = computed<BarChartDatum[]>(() =>
    (this.gameStats()?.duration.buckets ?? []).map((value, i) => ({
      label: this.i18n.t('stats.insights.durationBucket' + i),
      value,
    })),
  );

  readonly winTurnChart = computed<BarChartDatum[]>(() =>
    (this.gameStats()?.winTurn.byTurn ?? []).map((t) => ({
      label:
        t.turn >= 12
          ? this.i18n.t('stats.global.turnLabelLast')
          : this.i18n.t('stats.global.turnLabel', { turn: t.turn }),
      value: t.count,
    })),
  );

  readonly commonWinTurn = computed(() => {
    const byTurn = this.gameStats()?.winTurn.byTurn ?? [];
    return byTurn.reduce<{ turn: number; count: number } | null>(
      (best, t) => (!best || t.count > best.count ? t : best),
      null,
    );
  });

  readonly winConditionChart = computed<BarChartDatum[]>(() => {
    const counts = new Map<string, number>();
    for (const w of this.gameStats()?.winConditions ?? []) {
      const key = (WIN_CONDITIONS as readonly string[]).includes(w.condition) ? w.condition : 'other';
      counts.set(key, (counts.get(key) ?? 0) + w.count);
    }
    return WIN_CONDITIONS.filter((c) => (counts.get(c) ?? 0) > 0)
      .map((c) => ({ label: this.i18n.t('stats.winCondition.' + c), value: counts.get(c) ?? 0 }))
      .sort((a, b) => b.value - a.value);
  });

  readonly seatChart = computed<BarChartDatum[]>(() =>
    (this.gameStats()?.seats ?? []).map((s) => ({
      label: this.i18n.t('stats.insights.seatLabel', { seat: s.seat }),
      value: Math.round((s.wins / s.games) * 100),
      detail: this.i18n.t('stats.insights.winsOfGames', { wins: s.wins, games: s.games }),
    })),
  );

  readonly seatGames = computed(() =>
    (this.gameStats()?.seats ?? []).reduce((sum, s) => sum + s.games, 0),
  );

  /** Winrate des Startspielers (Platz 1) - die Kachel über der Zugreihenfolge. */
  readonly starterWinRate = computed(() => {
    const first = this.gameStats()?.seats.find((s) => s.seat === 1);
    return first && first.games > 0 ? (first.wins / first.games) * 100 : null;
  });

  readonly colorWinRates = computed(() => {
    const byColor = new Map((this.gameStats()?.colors ?? []).map((c) => [c.color, c]));
    return COLOR_AXES.filter((c) => (byColor.get(c)?.games ?? 0) > 0).map((color) => {
      const s = byColor.get(color)!;
      return { ...s, label: this.colorLabel(color), winRate: (s.wins / s.games) * 100 };
    });
  });

  readonly comboWinRates = computed(() =>
    (this.gameStats()?.combos ?? [])
      .filter((c) => c.games >= this.comboMinGames)
      .map((c) => ({ ...c, winRate: (c.wins / c.games) * 100 }))
      .sort((a, b) => b.games - a.games),
  );
}
