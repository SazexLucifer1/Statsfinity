import { CardPreviewService } from '../card-preview.service';
import { PrintBasketService } from '../print-basket.service';
import { CustomCommanderService } from '../custom-commander.service';
import { CardImageLookupService } from '../card-image-lookup.service';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { CurrencyPipe, DatePipe, DecimalPipe, NgTemplateOutlet, PercentPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  AnalysisCombo,
  ComboFinderCombo,
  ComboFinderSuggestion,
  DeckViewerService,
  DeckChangeGroup,
  GameChangerEntry,
} from '../deck-viewer.service';
import { BracketReason } from '../bracket';
import { DeckService, DeckCard, DeckOwner, deckListAsText } from '../deck.service';
import { DeckImportService } from '../deck-import.service';
import { DeckPdfService } from '../deck-pdf.service';
import { EdhrecCardlist } from '../edhrec.service';
import { CardImage } from '../card-image/card-image';
import { DeckComments } from '../deck-comments/deck-comments';
import { DeckManualRecord } from '../deck-manual-record/deck-manual-record';
import { DeckPerformance } from '../deck-performance/deck-performance';
import { DeckCollection } from '../deck-collection/deck-collection';
import { DeckVariants } from '../deck-variants/deck-variants';
import { DeckVariantCompare } from '../deck-variant-compare/deck-variant-compare';
import { DeckVariantService } from '../deck-variant.service';
import { DeckSectionCollapseService } from '../deck-section-collapse.service';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { DeckCheck } from '../deck-check/deck-check';
import { DeckPrimer } from '../deck-primer/deck-primer';
import { DeckSteckbrief } from '../deck-steckbrief/deck-steckbrief';
import { BarChart } from '../ui/bar-chart/bar-chart';
import { OverflowMenu } from '../ui/overflow-menu/overflow-menu';
import { ColorFilter } from '../ui/color-filter/color-filter';
import { CmcFilter } from '../ui/cmc-filter/cmc-filter';
import { RarityFilter } from '../ui/rarity-filter/rarity-filter';
import { TypeFilter } from '../ui/type-filter/type-filter';
import { StatFilter } from '../ui/stat-filter/stat-filter';
import { PrintSearch } from '../ui/print-search/print-search';
import { BracketBadge } from '../ui/bracket-badge/bracket-badge';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';
import { DeckExtraCharts } from '../deck-extra-charts/deck-extra-charts';
import { Icon } from '../ui/icon/icon';
import { FilterPanel } from '../ui/filter-panel/filter-panel';
import { EffectFilter } from '../ui/effect-filter/effect-filter';
import { CARD_EFFECT_FILTERS, EMPTY_EFFECT_SELECTION, EffectSelection } from '../card-effect-filters';
import { EMPTY_COLOR_SELECTION } from '../color-filter-match';
import { EMPTY_PRINT_SEARCH } from '../scryfall.service';
import { DeckSocial } from '../deck-social/deck-social';
import { BanlistService } from '../banlist.service';
import { DeckViewerState } from '../deck-viewer-state.service';

type DeckViewTab = 'cards' | 'analysis' | 'stats' | 'primer';

@Component({
  selector: 'app-deck-detail-view',
  imports: [CurrencyPipe, DatePipe, DecimalPipe, NgTemplateOutlet, PercentPipe, FormsModule, CardImage, DeckCheck, DeckComments, DeckManualRecord, DeckPerformance, DeckCollection, DeckVariants, DeckVariantCompare, CardThumb, DeckPrimer, DeckSocial, DeckSteckbrief, BarChart, OverflowMenu, ColorFilter, CmcFilter, RarityFilter, TypeFilter, StatFilter, EffectFilter, PrintSearch, BracketBadge, ManaSymbol, Icon, FilterPanel, DeckExtraCharts],
  templateUrl: './deck-detail-view.html',
  styleUrls: [
    './deck-detail-view.scss',
    './deck-detail-view.bracket.scss',
    './deck-detail-view.artwork.scss',
    './deck-detail-view.add-card.scss',
    './deck-detail-view.head.scss',
    './deck-detail-view.sections.scss',
  ],
})
export class DeckDetailView {
  readonly viewer = inject(DeckViewerService);
  /** Große Vorschau für die Treffer beim Karten-Hinzufügen (Suche und EDHREC). */
  readonly cardPreview = inject(CardPreviewService);
  /** Druckliste: neue Karten mehrerer Bearbeitungen/Decks in einem PDF (print-basket.service.ts). */
  readonly printBasket = inject(PrintBasketService);

  /** Gewählter Bereich der Kartenansicht (Reiter Karten | Analyse | Statistik). */
  readonly tab = signal<Exclude<DeckViewTab, 'primer'>>('cards');
  /** Steckbrief-Popup aus dem Deck-Kopf. */
  readonly steckbriefOpen = signal(false);
  readonly tabs = computed(() => {
    const t = (key: string) => this.viewer.i18n.t(key);
    const tabs: { key: DeckViewTab; label: string }[] = [
      { key: 'cards', label: t('deckView.tabCards') },
      { key: 'analysis', label: t('deckView.tabAnalysis') },
      { key: 'stats', label: t('deckView.tabStats') },
    ];
    if (this.viewer.primer.verfuegbar() && (this.viewer.state.canEditViewingDeck() || this.viewer.primer.hatPrimer())) {
      tabs.push({ key: 'primer', label: t('deckPrimer.tabPrimer') });
    }
    return tabs;
  });
  /** Artwork des (ersten) Commanders für den Deck-Kopf. */
  readonly heroArt = computed(() => {
    const url = this.viewer.state
      .viewingDeckCards()
      .find((c) => c.isCommander && !c.isMaybeboard && c.imageUrl)?.imageUrl;
    return url ? url.replace(/\/(normal|large|png|small)\//, '/art_crop/') : null;
  });

  tabActive(t: DeckViewTab): boolean {
    const tab = this.viewer.deckTab();
    if (t === 'primer') return tab === 'primer';
    return tab === 'cards' && this.tab() === t;
  }

  setTab(t: DeckViewTab): void {
    if (t === 'primer') {
      this.viewer.deckTab.set('primer');
      return;
    }
    this.viewer.deckTab.set('cards');
    this.tab.set(t);
  }
  /** Karten hinzufügen sucht live bei Scryfall - dort gibt es nur Kategorien mit Abfrage. */
  readonly scryfallEffectFilters = CARD_EFFECT_FILTERS;

  /** Eigene Effekt-Kacheln des Decks als Auswahl fürs Popup (ohne eigene: die Standard-Kacheln). */
  readonly tileSelection = computed<EffectSelection>(() => ({
    keys: new Set(this.viewer.effects.customTiles() ?? this.viewer.effects.defaultTileKeys()),
    mode: 'all',
  }));

  setTiles(selection: EffectSelection): void {
    const deck = this.viewer.state.viewingDeck();
    if (deck) void this.viewer.effects.saveTiles(deck.id, [...selection.keys]);
  }

  private readonly deckService = inject(DeckService);
  private readonly importService = inject(DeckImportService);
  private readonly pdfService = inject(DeckPdfService);
  private readonly banlist = inject(BanlistService);
  private readonly variantService = inject(DeckVariantService);
  readonly sectionCollapse = inject(DeckSectionCollapseService);
  readonly customCommanders = inject(CustomCommanderService);
  private readonly imageLookup = inject(CardImageLookupService);

  /**
   * Eigenen Commander bearbeiten (Ersteller oder Developer, CustomCommanderService). Die Datenbank
   * zieht das neue Bild in alle Decks nach, die noch das alte zeigen - hier wird nur das offene Deck
   * gleich mitgezogen, damit man das Ergebnis ohne Neuladen sieht.
   */
  editCustomCommander(cardName: string): void {
    const oldImage = this.customCommanders.find(cardName)?.imageUrl ?? null;
    this.customCommanders.openEdit(cardName, (name) => {
      this.imageLookup.refresh(name);
      const updated = this.customCommanders.find(name);
      if (!updated) return;
      const key = name.toLowerCase();
      this.viewer.state.viewingDeckCards.update((cards) =>
        cards.map((c) =>
          c.cardName.toLowerCase() === key && (c.imageUrl ?? null) === oldImage
            ? { ...c, imageUrl: updated.imageUrl }
            : c,
        ),
      );
      this.viewer.state.viewingCardDetails.update((details) => {
        const card = details.get(key);
        if (!card) return details;
        const next = new Map(details);
        next.set(key, { ...card, imageUrl: updated.imageUrl ?? undefined, colorIdentity: [...updated.colorIdentity] });
        return next;
      });
    });
  }

  /**
   * Umschalter zwischen verknüpften Varianten oben in der Ansicht (Wunsch des Users, 26.10.2026):
   * In der Deckliste stehen Varianten als eine Kachel, hier wechselt man zwischen ihnen. Die
   * Liste lädt deck-variants/ weiter unten; loadedFor verhindert, dass kurz die Varianten des
   * vorigen Decks erscheinen.
   */
  readonly variantOptions = computed(() => {
    const deck = this.viewer.state.viewingDeck();
    if (!deck || this.variantService.loadedFor() !== deck.id) return [];
    const others = this.variantService.variants();
    if (others.length === 0) return [];
    return [{ id: deck.id, name: deck.name }, ...others].sort((a, b) => a.name.localeCompare(b.name));
  });
  readonly variantSwitchBusy = signal(false);

  /**
   * Varianten nebeneinander bearbeiten (deck-variant-compare/) - nur ab --bp-lg, auf dem Handy ist
   * für drei Fenster kein Platz. Ein- und ausgeblendet über einen Knopf in der Bearbeiten-Leiste.
   */
  readonly wideViewport = signal(false);
  readonly variantCompareOpen = signal(false);
  readonly canCompareVariants = computed(() => this.wideViewport() && this.variantOptions().length > 1);

  async openVariant(deckId: string): Promise<void> {
    if (deckId === this.viewer.state.viewingDeck()?.id || this.variantSwitchBusy()) return;
    this.variantSwitchBusy.set(true);
    try {
      const deck = await this.deckService.getDeckById(deckId);
      if (deck) await this.viewer.open(deck);
    } finally {
      this.variantSwitchBusy.set(false);
    }
  }

  /**
   * Bannliste und Bauregeln (Kartenzahl, Kopien) für das angezeigte Deck: rot markierte Karten und
   * Hinweiszeilen. Geprüft wird im Browser gegen die BEARBEITETE Kartenliste und das Format aus dem
   * Bearbeiten-Feld - so stimmt die Anzeige schon vor dem Speichern.
   */
  readonly pruefung = computed(() => {
    const format = this.viewer.state.editMode()
      ? this.viewer.state.deckFormatDraft()
      : (this.viewer.state.viewingDeck()?.format ?? null);
    const details = this.viewer.state.viewingCardDetails();
    return this.banlist.pruefe(
      format,
      this.viewer.state.editedDeckCards().map((c) => {
        const d = details.get(c.cardName.toLowerCase());
        return {
          ...c,
          oracleText: d?.oracleText,
          // Für die Companion-Bedingung und die Farbidentität des Companions.
          manaCost: d?.manaCost,
          colorIdentity: d?.colorIdentity,
        };
      }),
    );
  });

  /**
   * Die beiden Karten einer Combo in der Form, die das Karten-Raster der Analyse erwartet - so
   * zeigt das Combo-Fenster dieselben anklickbaren Vorschaubilder wie die Abschnitte darüber.
   * Anzahl immer 1: eine Combo nennt jede Karte genau einmal, die Deck-Anzahl spielt hier keine
   * Rolle.
   */
  comboCardEntries(combo: AnalysisCombo): GameChangerEntry[] {
    return combo.cardNames.map((cardName) => ({ cardName, quantity: 1 }));
  }

  /** ⓘ am Bracket-Feld: dass die Automatik B1 und B5 nie vergibt. */
  readonly bracketNoteOpen = signal(false);

  /** Rechenhilfe für die Prozentzahl des Flavor-Themas im Template. */
  readonly Math = Math;

  /** Flavor-Thema aus Auswahl und Feld speichern (leer = entfernen). */
  saveFlavorTheme(kind: string, term: string): void {
    void this.viewer.bracket.setFlavorTheme(kind === 'ft' ? 'ft' : 'art', term);
  }

  /** Filter der Kartenliste aufgeklappt? (ui/filter-panel) */
  readonly cardFiltersOpen = signal(false);

  readonly cardFilterCount = computed(() => {
    const v = this.viewer;
    return [
      v.cmcFilter() !== 'all',
      v.typeFilterValue() !== 'all',
      v.creatureTypeFilter() !== 'all',
      v.colorFilter().colors.length > 0,
      v.keywordFilter() !== 'all',
      v.effectFilter().keys.size > 0,
    ].filter(Boolean).length;
  });

  /** Wie resetCardFilters(), lässt aber den Suchtext stehen - der steht außerhalb der Filter. */
  resetCardListFilters(): void {
    const query = this.viewer.cardSearchQuery();
    this.viewer.resetCardFilters();
    this.viewer.cardSearchQuery.set(query);
  }

  /** Filter der Kartensuche aufgeklappt? Standard zu - aufgeklappt wirkte das Panel überladen. */
  readonly addCardFiltersOpen = signal(false);

  /** Wie viele Filter der Kartensuche gerade greifen - steht als Zahl am Filter-Knopf. */
  readonly addCardFilterCount = computed(() => {
    const e = this.viewer.edit;
    const print = e.addCardPrintSearch();
    return [
      e.addCardTypeFilter().size > 0,
      e.addCardCreatureTypeFilter().trim() !== '',
      e.addCardCmcFilter() !== 'all',
      e.addCardColorFilter().colors.length > 0,
      e.addCardRarityFilter().size > 0,
      e.addCardPowerFilter().size > 0,
      e.addCardToughnessFilter().size > 0,
      e.addCardEffectFilter().keys.size > 0,
      e.addCardKeywordFilter() !== 'all',
      Object.values(print).some((v) => !!v?.trim()),
    ].filter(Boolean).length;
  });

  resetAddCardFilters(): void {
    const e = this.viewer.edit;
    e.setAddCardTypeFilter(new Set());
    e.onAddCardCreatureTypeInput('');
    e.setAddCardCmcFilter('all');
    e.setAddCardColorFilter(EMPTY_COLOR_SELECTION);
    e.setAddCardRarityFilter(new Set());
    e.setAddCardPowerFilter(new Set());
    e.setAddCardToughnessFilter(new Set());
    e.setAddCardEffectFilter(EMPTY_EFFECT_SELECTION);
    e.setAddCardKeywordFilter('all');
    e.onAddCardPrintSearchInput(EMPTY_PRINT_SEARCH);
  }

  /**
   * Änderungen aus Combo-Finder und Kategorie-Fenster landen wie jede Bearbeitung erst in den
   * ungespeicherten Änderungen - dafür muss der Bearbeiten-Modus an sein. Gespeichert wird wie
   * immer über die Bearbeiten-Leiste.
   */
  private ensureEditMode(): void {
    if (!this.viewer.state.editMode()) this.viewer.toggleEditMode();
  }

  /** Fehlende Combo-Karte direkt ins Deck legen (Wunsch des Users, 09.12.2026). */
  readonly comboAddBusy = signal<string | null>(null);

  async addComboCard(cardName: string): Promise<void> {
    if (!this.viewer.state.canEditViewingDeck() || this.comboAddBusy()) return;
    this.ensureEditMode();
    this.comboAddBusy.set(cardName);
    await this.viewer.edit.addCardByName(cardName);
    this.comboAddBusy.set(null);
  }

  /** Die Deck-Karte zu einem Namen aus dem Kategorie-Fenster (Stand der Bearbeitung). */
  private editedCard(cardName: string): DeckCard | undefined {
    const key = DeckViewerState.frontFaceKey(cardName);
    return this.viewer.state
      .editedDeckCards()
      .find((c) => DeckViewerState.frontFaceKey(c.cardName) === key);
  }

  isCardInMaybeboard(cardName: string): boolean {
    return this.editedCard(cardName)?.isMaybeboard ?? false;
  }

  /** Karte aus dem Kategorie-Fenster (z. B. Rampe) ins Maybeboard schieben bzw. zurück ins Deck. */
  toggleCardMaybeboardByName(cardName: string): void {
    if (!this.viewer.state.canEditViewingDeck()) return;
    this.ensureEditMode();
    const card = this.editedCard(cardName);
    if (card) this.viewer.edit.toggleCardMaybeboard(card);
  }

  /**
   * Eine ganze Combo als eine Kartenreihe: erst die Karten, die schon im Deck liegen, ganz rechts
   * die fehlende. Genau diese letzte umrandet das Raster rot (Kontext "highlightName").
   *
   * Anzahl immer 1: eine Combo nennt jede Karte genau einmal, die Deck-Anzahl spielt hier keine
   * Rolle.
   */
  comboCardRow(suggestion: ComboFinderSuggestion, combo: ComboFinderCombo): GameChangerEntry[] {
    return [...combo.presentCardNames, suggestion.cardName].map((cardName) => ({
      cardName,
      quantity: 1,
    }));
  }

  /**
   * Die Karten eines Bracket-Befunds als Gruppen für den Bild-Streifen in der Begründung.
   *
   * Combo-Befunde nennen ihre Karten als Paar in einem einzigen Eintrag ("A + B", siehe
   * comboNamen() in bracket.ts) - würde man alle Namen flach auflösen, stünden bei mehreren Combos
   * lauter Einzelbilder nebeneinander und niemand sähe mehr, welche zwei zusammen die Combo
   * bilden. Jede Gruppe ist deshalb genau ein Befundeintrag: eine Karte oder ein Combo-Paar.
   */
  bracketReasonCardGroups(reason: BracketReason): string[][] {
    return reason.cards.map((entry) => entry.split(' + '));
  }

  /**
   * Öffnet den bestehenden Import-Dialog wieder (Copy-Paste einer kompletten Liste inkl.
   * Diff-Erkennung) - jetzt als Zusatzaktion direkt aus der Detailansicht statt über einen
   * eigenen Bearbeiten-Button in der Deckliste. Lädt das Deck nach dem Speichern frisch aus der DB
   * nach, da der Dialog dabei auch Name/Tag mitändern kann.
   */
  async reimportDecklist(): Promise<void> {
    const deck = this.viewer.state.viewingDeck();
    if (!deck || !this.viewer.state.canEditViewingDeck()) return;
    const owner: DeckOwner = deck.playerId
      ? { kind: 'player', playerId: deck.playerId }
      : { kind: 'user', userId: deck.userId! };
    await this.importService.openEditDeckDialog(owner, deck, async () => {
      const decks = await this.deckService.loadDecksForOwner(owner);
      const fresh = decks.find((d) => d.id === deck.id) ?? deck;
      await this.viewer.open(fresh);
    });
  }

  /** Text-Export (siehe deckListAsText()): null = Fenster zu. */
  readonly exportText = signal<string | null>(null);
  readonly exportCopied = signal(false);

  openTextExport(): void {
    this.exportCopied.set(false);
    this.exportText.set(deckListAsText(this.viewer.state.viewingDeckCards()));
  }

  async copyExportText(): Promise<void> {
    const text = this.exportText();
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(text);
      this.exportCopied.set(true);
    } catch {
      // Ohne Zugriff auf die Zwischenablage bleibt das Textfeld zum Markieren von Hand.
      this.exportCopied.set(false);
    }
  }

  async openPdfExport(): Promise<void> {
    const deck = this.viewer.state.viewingDeck();
    if (!deck) return;
    // Ohne dieses Warten könnten die Scryfall-Zusatzdaten (u.a. Rückseiten-Bilder) noch nicht
    // geladen sein, wenn direkt nach dem Öffnen eines Decks exportiert wird - Rückseiten würden
    // dann im PDF fehlen, obwohl die Karte im Deck korrekt doppelseitig ist.
    await this.viewer.state.ensureCardDetailsLoaded();
    const orderedCards = this.viewer
      .groupedDeckCards()
      .filter((section) => section.label !== 'Maybeboard')
      .flatMap((section) => section.cards);
    this.pdfService.open(
      deck.name,
      orderedCards.map((c) => ({
        cardName: c.cardName,
        quantity: c.quantity,
        imageUrl: this.viewer.resolvedCardPrintImage(c),
        backImageUrl: this.viewer.resolvedCardBackPrintImage(c),
        isToken: c.isToken,
        oracleId: c.scryfallOracleId,
      })),
      { deckId: deck.id, canSave: this.viewer.state.canEditViewingDeck() }
    );
  }

  /**
   * Druckt genau die Karten, die in EINER Bearbeitung (dem offenen Verlaufs-Reiter) ins Deck
   * gekommen sind - der Dateiname bekommt das Datum der Bearbeitung angehängt, damit sich mehrere
   * gedruckte Bögen desselben Decks auseinanderhalten lassen.
   */
  async printChangeGroup(group: DeckChangeGroup): Promise<void> {
    const deck = this.viewer.state.viewingDeck();
    if (!deck) return;
    const cards = await this.viewer.addedCardsForPrint(group);
    if (cards.length === 0) return;
    // ISO-Datum (2026-09-05) statt lokalem Format: DeckPdfService.generatePdf() wirft beim Bauen des
    // Dateinamens alles ausser Wortzeichen, Bindestrich, Klammern und Leerzeichen weg - aus "5.9.2026"
    // würde damit "592026".
    this.pdfService.open(`${deck.name} ${group.changedAt.slice(0, 10)}`, cards, {
      deckId: deck.id,
      canSave: this.viewer.state.canEditViewingDeck(),
    });
  }

  /** Legt die neuen Karten einer Bearbeitung in die Druckliste bzw. nimmt sie wieder heraus. */
  async toggleChangeGroupInBasket(group: DeckChangeGroup): Promise<void> {
    const deck = this.viewer.state.viewingDeck();
    if (!deck) return;
    if (this.printBasket.has(deck.id, group.changedAt)) {
      this.printBasket.remove(deck.id, group.changedAt);
      return;
    }
    const cards = await this.viewer.addedCardsForPrint(group);
    if (cards.length === 0) return;
    this.printBasket.add({ deckId: deck.id, deckName: deck.name, changedAt: group.changedAt, cards });
  }

  printBasketPdf(): void {
    // ISO-Datum aus demselben Grund wie in printChangeGroup().
    this.printBasket.openPdf(`${this.viewer.i18n.t('deckView.printBasket.title')} ${new Date().toISOString().slice(0, 10)}`);
  }

  basketEntryCount(cards: { quantity: number }[]): number {
    return cards.reduce((sum, c) => sum + c.quantity, 0);
  }

  async onCustomArtworkSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    await this.viewer.edit.uploadCustomArtwork(file);
  }

  /** Summe der Kartenanzahl (nicht Anzahl unterschiedlicher Kartennamen) für den Zähler in der Abschnitts-Überschrift, z.B. "Land (12)" bei 7 Forest + 5 Island statt fälschlich nur 2 (Zeilenanzahl). */
  /**
   * Steht die Karte auf der offiziellen Game-Changer-Liste? Markiert in Kartenliste und Kartensuche,
   * damit man beim Bauen sieht, was das Bracket hebt (Wunsch des Users, 10.12.2026).
   */
  isGameChanger(cardName: string): boolean {
    return this.viewer.state.viewingCardDetails().get(cardName.toLowerCase())?.gameChanger === true;
  }

  /**
   * GC-Abzeichen eines Treffers der Kartensuche: Die Treffer kommen live von Scryfall, dessen
   * Kennzeichen nach einem Bracket-Update tagelang die alte Liste führt. Deshalb zählt die eigene
   * Tabelle game_changers, Scryfall nur, solange sie fehlt.
   */
  isSearchResultGameChanger(card: { name: string; gameChanger?: boolean }): boolean {
    const list = this.viewer.analysis.gameChangerList();
    if (list.size === 0) return card.gameChanger === true;
    return this.viewer.analysis.isOnGameChangerList(card.name);
  }

  sectionCardCount(cards: DeckCard[]): number {
    return cards.reduce((sum, c) => sum + c.quantity, 0);
  }




  private readonly expandedEdhrecCategories = new Set<string>();

  constructor() {
    // Die Analyse ist ein eigener Reiter: beim ersten Öffnen aufklappen (und damit laden) -
    // vorher kostet sie nichts.
    effect(() => {
      if (this.tab() === 'analysis' && this.viewer.state.viewingDeck() && !this.viewer.showDeckAnalysis()) {
        untracked(() => this.viewer.toggleDeckAnalysis());
      }
    });
    // Bearbeiten findet in der Kartenliste statt - dorthin wechseln.
    effect(() => {
      if (this.viewer.state.editMode()) this.tab.set('cards');
    });

    const px = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bp-lg'));
    const query = window.matchMedia(`(min-width: ${px || 1000}px)`);
    this.wideViewport.set(query.matches);
    query.addEventListener('change', (e) => this.wideViewport.set(e.matches));

    // Bannliste des Deck-Formats nachladen (einmal je Format und Sitzung).
    effect(() =>
      void this.banlist.loadFormat(
        this.viewer.state.editMode() ? this.viewer.state.deckFormatDraft() : (this.viewer.state.viewingDeck()?.format ?? null)
      )
    );

    // Einzelpreise auch für Maybeboard, Marken, beim Bearbeiten hinzugefügte Karten und die
    // Treffer der Kartensuche (Suche und EDHREC) - immer der günstigste Druck.
    // Auch ohne "Preise", sobald der Gesamtpreis steht - sonst zählte eine beim Bearbeiten
    // hinzugefügte Karte darin erst nach dem Neuladen.
    effect(() => {
      const showPrices = this.viewer.showCardPrices();
      if (!showPrices && !this.viewer.analysis.pricesLoaded()) return;
      const names = this.viewer.state.editedDeckCards().map((c) => c.cardName);
      if (showPrices && this.viewer.state.editMode()) {
        names.push(...this.viewer.edit.pagedAddCardResults().map((c) => c.name));
        for (const list of this.viewer.edhrecPanel.edhrecLists() ?? []) names.push(...list.cards.map((c) => c.name));
      }
      void this.viewer.analysis.loadMissingCardPrices(names);
    });

    // Umgeschaltet auf "gewähltes Artwork": Preise genau dieser Drucke nachladen.
    effect(() => {
      if (this.viewer.analysis.priceMode() === 'selected')
        void this.viewer.analysis.loadSelectedPrintPrices(this.viewer.state.editedDeckCards());
    });

    // Sobald sich die EDHREC-Vorschlagsliste ändert (Tag gewechselt, Commander gewechselt, erneutes
    // Bearbeiten nach dem Speichern, ...), für bereits aufgeklappte Kategorien die Bilder direkt neu
    // nachladen - sonst zeigen sie weiterhin nur die (jetzt zu den neuen Karten nicht mehr
    // passenden) alten Bilder oder gar keine, bis man von Hand ein-/wieder ausklappt.
    // loadEdhrecCategoryImages() lädt intern ohnehin nur Karten nach, die noch nicht im Cache sind.
    effect(() => {
      const lists = this.viewer.edhrecPanel.edhrecLists();
      if (!lists) return;
      for (const list of lists) {
        if (this.expandedEdhrecCategories.has(list.tag)) {
          this.viewer.edhrecPanel.loadEdhrecCategoryImages(
            list.tag,
            list.cards.map((c) => c.name)
          );
        }
      }
    });
  }

  isEdhrecCategoryExpanded(tag: string): boolean {
    return this.expandedEdhrecCategories.has(tag);
  }

  toggleEdhrecCategory(list: EdhrecCardlist): void {
    if (this.expandedEdhrecCategories.has(list.tag)) {
      this.expandedEdhrecCategories.delete(list.tag);
    } else {
      this.expandedEdhrecCategories.add(list.tag);
      this.viewer.edhrecPanel.loadEdhrecCategoryImages(
        list.tag,
        list.cards.map((c) => c.name)
      );
    }
  }
}
