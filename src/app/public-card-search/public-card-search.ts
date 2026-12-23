import { Component, computed, inject, signal } from '@angular/core';
import { FilterPanel } from '../ui/filter-panel/filter-panel';
import { FormsModule } from '@angular/forms';
import {
  EMPTY_PRINT_SEARCH,
  PrintSearch as PrintSearchValue,
  printSearchActive,
  ScryfallCard,
  ScryfallService,
} from '../scryfall.service';
import { CardDataService, GameChangerCategory } from '../card-data.service';
import { foldCardText } from '../card-search-text';
import { CardPreviewService } from '../card-preview.service';
import { I18nService } from '../i18n.service';
import { EffectFilter } from '../ui/effect-filter/effect-filter';
import { CardImage } from '../card-image/card-image';
import {
  CARD_EFFECT_FILTERS,
  EMPTY_EFFECT_SELECTION,
  EffectSelection,
  effectSelectionActive,
} from '../card-effect-filters';
import { ColorFilter } from '../ui/color-filter/color-filter';
import { ColorSelection, EMPTY_COLOR_SELECTION } from '../color-filter-match';
import { CmcFilter, CmcFilterValue } from '../ui/cmc-filter/cmc-filter';
import { RarityFilter } from '../ui/rarity-filter/rarity-filter';
import { TypeFilter } from '../ui/type-filter/type-filter';
import { StatFilter } from '../ui/stat-filter/stat-filter';
import { PrintSearch } from '../ui/print-search/print-search';

/**
 * Öffentliche Kartensuche - ohne Account nutzbar (Fan-Content-Policy). Schon beim Tippen
 * erscheinen die Kartenbilder, ohne Umweg über eine Namensliste (Wunsch des Users, 23.12.2026).
 * Sucht ohne Commander-Legalität (commanderOnly: false), da hier jede
 * Karte gefunden werden soll, nicht nur Commander-legale. Filter-Optionen/Labels sind bewusst
 * unabhängig von DeckViewerService kopiert (nicht injiziert - viel zu groß, an Deck-Schreib-
 * Operationen gebunden, unpassend für diese anonyme Route), siehe deck-viewer.service.ts für die
 * ursprünglichen Listen.
 */
@Component({
  selector: 'app-public-card-search',
  imports: [FormsModule, CardImage, ColorFilter, CmcFilter, RarityFilter, TypeFilter, StatFilter, EffectFilter, PrintSearch, FilterPanel],
  templateUrl: './public-card-search.html',
  styleUrl: './public-card-search.scss',
})
export class PublicCardSearch {
  private readonly cardData = inject(CardDataService);
  private readonly scryfall = inject(ScryfallService);
  private readonly cardPreview = inject(CardPreviewService);
  readonly i18n = inject(I18nService);

  /**
   * Eigene Game-Changer-Liste (Tabelle game_changers) fürs GC-Abzeichen auf den Treffern. Die
   * Treffer kommen live von Scryfall, dessen Kennzeichen nach einem Bracket-Update hinterherhängt;
   * ohne Tabelle (leer) gilt Scryfalls Kennzeichen.
   */
  private readonly gameChangerList = signal<Map<string, GameChangerCategory>>(new Map());

  constructor() {
    void this.cardData.gameChangers().then((list) => this.gameChangerList.set(list));
  }

  isGameChanger(card: { name: string; gameChanger?: boolean }): boolean {
    const list = this.gameChangerList();
    if (list.size === 0) return card.gameChanger === true;
    return this.cardData.gameChangerCategory(list, card.name) !== null;
  }

  readonly query = signal('');
  /** Ab zwei Zeichen oder mit einem Filter wird gesucht. */
  readonly searchable = computed(() => this.hasActiveFilters() || this.query().trim().length >= 2);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Zählt jede Suche hoch; eine Antwort zählt nur, wenn danach keine neuere gestartet wurde. Die
   * Antworten kommen nicht in der Reihenfolge der Anfragen zurück - sonst überschrieb die späte
   * Antwort auf "ch" die Treffer für "chameleon".
   */
  private searchRun = 0;
  /** Bricht die vorige Suche ab, sobald weitergetippt wird - sonst drosselt Scryfall die neue. */
  private searchAbort: AbortController | null = null;

  private startSearch(): { run: number; signal: AbortSignal } {
    this.searchAbort?.abort();
    this.searchAbort = new AbortController();
    return { run: ++this.searchRun, signal: this.searchAbort.signal };
  }

  // --- Filter (wirken auf ALLE Karten, keine Commander-Legalitätsprüfung) ---

  /** Kartentypen, alle müssen zutreffen (ui/type-filter). */
  readonly typeFilter = signal<ReadonlySet<string>>(new Set());
  readonly powerFilter = signal<ReadonlySet<number>>(new Set());
  readonly toughnessFilter = signal<ReadonlySet<number>>(new Set());
  readonly creatureTypeFilter = signal('');
  /** Künstler, Artwork, Flavortext und Lore - siehe PrintSearch in scryfall.service.ts. */
  readonly printSearch = signal<PrintSearchValue>(EMPTY_PRINT_SEARCH);
  readonly cmcFilter = signal<CmcFilterValue>('all');
  readonly rarityFilter = signal<ReadonlySet<string>>(new Set());
  readonly colorFilter = signal<ColorSelection>(EMPTY_COLOR_SELECTION);
  readonly effectFilter = signal<EffectSelection>(EMPTY_EFFECT_SELECTION);
  readonly keywordFilter = signal<'all' | string>('all');
  readonly sortMode = signal<'name' | 'cmc'>('name');

  readonly gridResults = signal<ScryfallCard[]>([]);
  readonly gridBusy = signal(false);
  readonly gridPage = signal(0);

  private static readonly PAGE_SIZE = 30;
  /** So viele Treffer liefert eine Suche höchstens. */
  private static readonly RESULT_LIMIT = 175;

  readonly gridTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.gridResults().length / PublicCardSearch.PAGE_SIZE))
  );
  readonly gridEffectivePage = computed(() => Math.min(this.gridPage(), this.gridTotalPages() - 1));
  readonly pagedGridResults = computed(() => {
    const start = this.gridEffectivePage() * PublicCardSearch.PAGE_SIZE;
    return this.gridResults().slice(start, start + PublicCardSearch.PAGE_SIZE);
  });

  readonly effectFilters = CARD_EFFECT_FILTERS;

  readonly keywordFilters: string[] = [
    'lifelink',
    'deathtouch',
    'flying',
    'trample',
    'vigilance',
    'haste',
    'hexproof',
    'indestructible',
    'menace',
    'reach',
    'first strike',
    'double strike',
    'ward',
    'flash',
    'defender',
  ];

  effectFilterLabel(value: string): string {
    return this.i18n.t(`effectFilter.${value}`);
  }

  keywordFilterLabel(value: string): string {
    return this.i18n.t(`keywordFilter.${value}`);
  }

  /** Filter aufgeklappt? Am Desktop stehen sie in der Seitenspalte und sind von Anfang an offen. */
  readonly filtersOpen = signal(
    typeof window !== 'undefined' && window.matchMedia('(min-width: 1000px)').matches,
  );

  /** Zahl der aktiven Filter - steht am Filter-Knopf (ui/filter-panel). */
  readonly filterCount = computed(
    () =>
      [
        this.typeFilter().size > 0,
        this.creatureTypeFilter().trim() !== '',
        this.cmcFilter() !== 'all',
        this.colorFilter().colors.length > 0,
        this.rarityFilter().size > 0,
        this.powerFilter().size > 0,
        this.toughnessFilter().size > 0,
        effectSelectionActive(this.effectFilter()),
        this.keywordFilter() !== 'all',
        printSearchActive(this.printSearch()),
      ].filter(Boolean).length,
  );

  hasActiveFilters(): boolean {
    return (
      this.typeFilter().size > 0 ||
      this.powerFilter().size > 0 ||
      this.toughnessFilter().size > 0 ||
      this.creatureTypeFilter().trim() !== '' ||
      printSearchActive(this.printSearch()) ||
      this.cmcFilter() !== 'all' ||
      this.rarityFilter().size > 0 ||
      this.colorFilter().colors.length > 0 ||
      effectSelectionActive(this.effectFilter()) ||
      this.keywordFilter() !== 'all'
    );
  }

  resetFilters(): void {
    this.typeFilter.set(new Set());
    this.powerFilter.set(new Set());
    this.toughnessFilter.set(new Set());
    this.creatureTypeFilter.set('');
    this.printSearch.set(EMPTY_PRINT_SEARCH);
    this.cmcFilter.set('all');
    this.rarityFilter.set(new Set());
    this.colorFilter.set(EMPTY_COLOR_SELECTION);
    this.effectFilter.set(EMPTY_EFFECT_SELECTION);
    this.keywordFilter.set('all');
    // Der getippte Name gilt weiter, nur eben ohne Filter.
    void this.runFilterSearch();
  }

  setTypeFilter(value: ReadonlySet<string>): void {
    this.typeFilter.set(value);
    this.runFilterSearch();
  }

  setPowerFilter(value: ReadonlySet<number>): void {
    this.powerFilter.set(value);
    this.runFilterSearch();
  }

  setToughnessFilter(value: ReadonlySet<number>): void {
    this.toughnessFilter.set(value);
    this.runFilterSearch();
  }

  onCreatureTypeInput(value: string): void {
    this.creatureTypeFilter.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.runFilterSearch(), 300);
  }

  onPrintSearchInput(value: PrintSearchValue): void {
    this.printSearch.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.runFilterSearch(), 400);
  }

  setCmcFilter(value: CmcFilterValue): void {
    this.cmcFilter.set(value);
    this.runFilterSearch();
  }

  setRarityFilter(value: ReadonlySet<string>): void {
    this.rarityFilter.set(value);
    this.runFilterSearch();
  }

  setColorFilter(value: ColorSelection): void {
    this.colorFilter.set(value);
    this.runFilterSearch();
  }

  setEffectFilter(value: EffectSelection): void {
    this.effectFilter.set(value);
    this.runFilterSearch();
  }

  setKeywordFilter(value: string): void {
    this.keywordFilter.set(value);
    this.runFilterSearch();
  }

  setSortMode(value: 'name' | 'cmc'): void {
    this.sortMode.set(value);
    this.runFilterSearch();
  }

  private async runFilterSearch(): Promise<void> {
    const { run, signal } = this.startSearch();
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (!this.searchable()) {
      this.gridBusy.set(false);
      this.gridResults.set([]);
      return;
    }
    this.gridBusy.set(true);
    const results = await this.cardData.searchCards(this.query(), {
      types: this.typeFilter(),
      power: this.powerFilter(),
      toughness: this.toughnessFilter(),
      creatureType: this.creatureTypeFilter().trim() || undefined,
      colors: this.colorFilter(),
      cmc: this.cmcFilter() === 'all' ? null : (this.cmcFilter() as number),
      effects: this.effectFilter(),
      keyword: this.keywordFilter() === 'all' ? undefined : this.keywordFilter(),
      rarities: this.rarityFilter(),
      print: this.printSearch(),
      order: this.sortMode(),
      commanderOnly: false,
    }, {
      signal,
      onPartial: (cards) => {
        if (run !== this.searchRun) return;
        if (this.gridBusy()) this.gridPage.set(0);
        this.gridResults.set(this.bestFirst(cards));
        this.gridBusy.set(false);
      },
    });
    if (run !== this.searchRun) return;
    if (this.gridBusy()) this.gridPage.set(0);
    this.gridResults.set(this.bestFirst(results));
    this.gridBusy.set(false);
    if (results.length >= PublicCardSearch.RESULT_LIMIT && !this.hasActiveFilters()) {
      await this.addNameHits(results, run, signal);
    }
  }

  /**
   * Eine volle Trefferliste ist alphabetisch abgeschnitten - "sol" endete vor Sol Ring. Karten,
   * deren Name mit dem Suchtext beginnt, kommen deshalb aus der Namenssuche dazu.
   */
  private async addNameHits(
    results: ScryfallCard[],
    run: number,
    signal: AbortSignal,
  ): Promise<void> {
    const known = new Set(results.map((card) => card.name));
    const names = (await this.scryfall.autocompleteAnyCard(this.query(), { signal }))
      .map((hit) => hit.name)
      .filter((name) => !known.has(name));
    if (run !== this.searchRun || names.length === 0) return;
    const cards = await this.cardData.findCardsBulk(names);
    if (run !== this.searchRun) return;
    this.gridResults.set(this.bestFirst([...cards.values(), ...results]));
  }

  prevGridPage(): void {
    this.gridPage.update((p) => Math.max(0, p - 1));
  }

  nextGridPage(): void {
    this.gridPage.update((p) => Math.min(this.gridTotalPages() - 1, p + 1));
  }

  onQueryInput(value: string): void {
    this.query.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    // Zum Leeren nicht warten, sonst blitzen die alten Treffer noch kurz nach.
    if (!this.searchable()) {
      void this.runFilterSearch();
      return;
    }
    this.searchTimer = setTimeout(() => this.runFilterSearch(), 250);
  }

  /**
   * Bei Sortierung nach Name: zuerst Karten, deren Name mit dem Suchtext beginnt (ganze Wörter
   * vorneweg, "sol" zeigt Sol Ring vor Solarion), dann die mit einem passenden Wortanfang,
   * zuletzt Treffer mitten im Wort ("ty lee" in "Starfleet Security").
   */
  private bestFirst(cards: ScryfallCard[]): ScryfallCard[] {
    const text = foldCardText(this.query());
    if (!text || this.sortMode() !== 'name') return cards;
    const words = text.split(' ');
    const rank = (card: ScryfallCard) =>
      Math.min(
        ...[card.name, card.printedName ?? ''].map((name) => {
          const folded = foldCardText(name);
          if (folded === text) return 0;
          if (folded.startsWith(`${text} `)) return 1;
          if (folded.startsWith(text)) return 2;
          return words.every((word) => ` ${folded}`.includes(` ${word}`)) ? 3 : 4;
        }),
      );
    return cards
      .map((card) => ({ card, rank: rank(card) }))
      .sort((a, b) => a.rank - b.rank || a.card.name.localeCompare(b.card.name))
      .map(({ card }) => card);
  }

  /** Enter sucht sofort; ohne Treffer noch einmal tippfehlertolerant ("Lightnig Bolt"). */
  async submit(): Promise<void> {
    await this.runFilterSearch();
    const query = this.query().trim();
    if (!query || this.hasActiveFilters() || this.gridBusy() || this.gridResults().length) return;
    const run = this.searchRun;
    const card = await this.cardData.findCard(query);
    if (card && run === this.searchRun) this.gridResults.set([card]);
  }

  openPreview(card: ScryfallCard): void {
    if (!card.imageUrl) return;
    this.cardPreview.open(card.imageUrl, card.backImageUrl, card.name);
  }
}
