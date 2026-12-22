import { Component, ElementRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DeckService, Deck, DeckGameStats, DeckOwner, DeckStatsMatchRef, StoredCommander, deckKopieName } from '../deck.service';
import { StatsAccessService } from '../stats-access.service';
import { AuthService } from '../auth.service';
import { DeckViewerService } from '../deck-viewer.service';
import { DeckImportService } from '../deck-import.service';
import { ScryfallCard } from '../scryfall.service';
import { CardDataService } from '../card-data.service';
import { I18nService } from '../i18n.service';
import { DialogService } from '../dialog.service';
import { GoldfishService } from '../goldfish.service';
import { PartnerCardImage } from '../partner-card-image/partner-card-image';
import { OverflowMenu } from '../ui/overflow-menu/overflow-menu';
import { Pager } from '../ui/pager/pager';
import { BracketBadge } from '../ui/bracket-badge/bracket-badge';
import { storedDeckBracket } from '../bracket';
import { DECK_FORMATS, DeckFormat } from '../models';
import { Icon } from '../ui/icon/icon';
import { DeckSocial } from '../deck-social/deck-social';
import { DeckSocialService } from '../deck-social.service';
import { BanlistService } from '../banlist.service';
import { DeckVariantService } from '../deck-variant.service';
import { variantLabel } from '../deck-variants';
import { CardPreviewService } from '../card-preview.service';
import { ManaSymbol, farbSymbole } from '../ui/mana-symbol/mana-symbol';

export type DeckSortMode = 'alpha' | 'winRate' | 'games' | 'bracket';

/** Eine Kachel der Liste - ein Deck oder mehrere verknüpfte Varianten mit Umschalter. */
interface DeckRow {
  key: string;
  variants: DeckWithStats[];
  selected: DeckWithStats;
}

interface DeckWithStats extends Deck {
  games: number;
  wins: number;
  winRate: number;
  commander?: string;
  /** Individuell gewähltes Artwork des markierten Commanders (deck_cards.image_url) - hat Vorrang vor dem generischen Scryfall-Bild zum Namen. */
  commanderImageUrl?: string | null;
  /** Zweiter Commander (Partner, Hintergrund ...) - dann zeigt die Liste beide Bilder. */
  partnerCommander?: string;
  partnerImageUrl?: string | null;
}

/** Obergrenze für die Seitengröße - auf dem Handy (1 Spalte) weiterhin genau dieser Wert. */
const PAGE_SIZE_CAP = 10;
/** Muss zu deck-list.scss (.deck-list Grid) passen: grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px. */
const GRID_MIN_COLUMN_PX = 300;
const GRID_GAP_PX = 12;

/**
 * Breite, ab der deck-list.scss auf das mehrspaltige Karten-Grid umschaltet.
 *
 * Wird aus der CSS-Custom-Property --bp-md gelesen (gesetzt in styles/_breakpoints.scss), damit
 * hier NICHT dieselbe Zahl ein zweites Mal steht: vorher war das ein hartkodiertes
 * '(min-width: 640px)', das still auseinanderlaufen konnte, sobald jemand nur das SCSS anfasst.
 * Der Fallback greift nur, wenn das Stylesheet noch nicht geladen ist.
 */
function gridBreakpointPx(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--bp-md');
  return Number.parseFloat(raw) || 700;
}

@Component({
  selector: 'app-deck-list',
  imports: [DecimalPipe, FormsModule, PartnerCardImage, OverflowMenu, Pager, BracketBadge, Icon, DeckSocial, ManaSymbol],
  templateUrl: './deck-list.html',
  styleUrl: './deck-list.scss',
})
export class DeckList {
  readonly owner = input.required<DeckOwner>();
  /** Wenn true, sind Import/Bearbeiten/Löschen ausgeblendet - reine Ansicht fremder Decks. */
  readonly readonlyMode = input(false);
  /** Wenn true, werden Winrate/Spiele-Hinweis und die entsprechenden Sortier-Chips ausgeblendet (z.B. während einer aktiven Gruppen-Stats-Sperre). */
  readonly hideStats = input(false);

  private readonly deckService = inject(DeckService);
  readonly viewer = inject(DeckViewerService);
  readonly goldfish = inject(GoldfishService);
  readonly importService = inject(DeckImportService);
  private readonly cardData = inject(CardDataService);
  private readonly cardPreview = inject(CardPreviewService);
  readonly i18n = inject(I18nService);
  private readonly social = inject(DeckSocialService);
  readonly banlist = inject(BanlistService);
  private readonly dialog = inject(DialogService);
  private readonly variantService = inject(DeckVariantService);
  private readonly statsAccess = inject(StatsAccessService);
  private readonly auth = inject(AuthService);

  readonly decks = signal<Deck[]>([]);
  private readonly deckStats = signal<Map<string, DeckGameStats>>(new Map());
  /** Fallback-Commander direkt aus dem Deck (deck_cards), falls noch keine Partie mit Commander-Angabe existiert. */
  private readonly storedCommanders = signal<Map<string, StoredCommander>>(new Map());
  readonly loading = signal(true);
  /** Spielzahlen geladen? Bis dahin steht „…“ statt „noch nicht gespielt“. */
  readonly statsLoaded = signal(false);
  /** Variantengruppe je Deck-ID (decks.variant_group) - verknüpfte Varianten stehen als eine Kachel da. */
  private readonly variantGroups = signal<ReadonlyMap<string, string>>(new Map());
  /** Gewählte Variante je Gruppe (Gruppe -> Deck-ID); ohne Eintrag die erste in der Sortierung. */
  readonly variantChoice = signal<Readonly<Record<string, string>>>({});

  readonly searchQuery = signal('');
  readonly sortMode = signal<DeckSortMode>('alpha');
  readonly formats = DECK_FORMATS;

  /** Hinweiszeilen zum roten Ausrufezeichen: gebannte Karten, Kartenzahl, Kopien im Format des Decks. */
  deckProbleme(deck: Deck): string[] {
    return this.banlist.problemsFor(deck.id, deck.format);
  }
  /**
   * Formatfilter der Liste. 'all' zeigt alle Decks (auch die ohne hinterlegtes Format),
   * sonst nur Decks genau dieses Formats. Vorbelegt mit 'Commander', weil das in dieser Gruppe
   * das gespielte Standardformat ist - wer etwas anderes sucht, stellt einmal um.
   */
  readonly formatFilter = signal<DeckFormat | 'all'>('Commander');
  /**
   * Bracket-Filter (gespeicherte Stufe wie das Abzeichen, nur Commander-Decks haben eine). 'cedh'
   * = als cEDH markierte B5-Decks; „Bracket 5“ zeigt dann nur die übrigen B5-Decks.
   */
  readonly bracketFilter = signal<number | 'all' | 'cedh'>('all');
  readonly bracketLevels = [1, 2, 3, 4, 5];
  readonly page = signal(0);
  /** Als "Outdated" markierte Decks sind standardmäßig ausgeblendet. */
  readonly showOutdated = signal(false);

  private readonly deckListEl = viewChild<ElementRef<HTMLElement>>('deckListEl');
  private resizeObserver: ResizeObserver | null = null;

  /** Live gemessene Spaltenanzahl des Karten-Grids (1 auf dem Handy, mehr auf breiteren Bildschirmen). */
  readonly columnsPerRow = signal(1);

  /** Größte Seitengröße bis maximal 10, die ein Vielfaches der aktuellen Spaltenanzahl ist - so
   * bleibt die letzte Zeile im Mehrspalten-Grid immer voll (z.B. 9 statt 10 bei 3 Spalten, 8 bei 4
   * Spalten), ohne auf dem Handy (1 Spalte) von den gewohnten 10 abzuweichen. */
  readonly pageSize = computed(() => {
    const cols = this.columnsPerRow();
    if (cols <= 1) return PAGE_SIZE_CAP;
    return Math.max(cols, Math.floor(PAGE_SIZE_CAP / cols) * cols);
  });

  /** Kartenname (lowercase) -> Scryfall-Daten oder null (nicht gefunden). Nur für aktuell sichtbare Einträge geladen. */
  private readonly cardDetails = signal<Record<string, ScryfallCard | null>>({});
  /** Farbidentität je Deck (decks.color_identity) - für die Manasymbole auf der Kachel. */
  private readonly deckColors = signal<Map<string, string[]>>(new Map());

  constructor() {
    effect(() => {
      const owner = this.owner();
      this.loading.set(true);
      this.page.set(0);
      this.statsLoaded.set(false);
      untracked(() => void this.loadDecks(owner));
    });

    effect(() => {
      // Anders als früher NICHT mehr auf "ohne bereits hinterlegtes Artwork" gefiltert - das
      // DB-Feld deck_cards.image_url speichert nie eine Rückseite, die kommt für Doppelkarten immer
      // erst aus dieser Namenssuche, auch wenn die Vorderseite schon aus der DB bekannt ist.
      const names = this.pagedDecks()
        .flatMap((d) => [d.commander, d.partnerCommander])
        .filter((n): n is string => !!n);
      const cache = this.cardDetails();
      const missing = [...new Set(names)].filter((n) => !(n.toLowerCase() in cache));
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

    // Aufrufe und Likes nur für die sichtbare Seite, in einer Anfrage - nicht je Zeile.
    effect(() => {
      const ids = this.pagedDecks().map((d) => d.id);
      untracked(() => void this.social.load(ids));
    });

    // Bannliste und Bauregeln: dieselbe Seite, ebenfalls gebündelt (rotes Ausrufezeichen am Decknamen).
    effect(() => {
      const ids = this.pagedDecks().map((d) => d.id);
      untracked(() => void this.banlist.loadForDecks(ids));
    });

    // Lädt die Liste neu, sobald die Detailansicht (Ansehen/Bearbeiten) wieder geschlossen wird -
    // dort können Name, EDHREC-Tag oder der markierte Commander geändert worden sein, die sich
    // sonst erst nach einem manuellen Neuladen der Seite in dieser Liste zeigen würden.
    let wasViewingDeck = false;
    effect(() => {
      const isViewing = this.viewer.state.viewingDeck() !== null;
      if (wasViewingDeck && !isViewing) this.refreshDecks();
      wasViewingDeck = isViewing;
    });

    // Beobachtet die tatsächliche Breite des Karten-Grids, um columnsPerRow live nachzuführen -
    // erscheint das Element erst später (z.B. weil die Liste anfangs noch "Lade Decks …" zeigt),
    // greift der Effect erneut, sobald viewChild() eine Referenz liefert.
    effect((onCleanup) => {
      const el = this.deckListEl()?.nativeElement;
      this.resizeObserver?.disconnect();
      this.resizeObserver = null;
      if (!el) {
        this.columnsPerRow.set(1);
        return;
      }
      this.resizeObserver = new ResizeObserver(() => this.measureColumns(el));
      this.resizeObserver.observe(el);
      this.measureColumns(el);
      onCleanup(() => this.resizeObserver?.disconnect());
    });
  }

  private measureColumns(el: HTMLElement): void {
    if (window.innerWidth < gridBreakpointPx()) {
      this.columnsPerRow.set(1);
      return;
    }
    const cols = Math.max(1, Math.floor((el.clientWidth + GRID_GAP_PX) / (GRID_MIN_COLUMN_PX + GRID_GAP_PX)));
    this.columnsPerRow.set(cols);
  }

  /** Kartenbild für ein Deck - individuell gewähltes Artwork des Commanders hat Vorrang vor dem generischen Scryfall-Bild zum Namen. */
  /**
   * Bracket-Abzeichen der Kachel. Kommt ausschließlich aus den gespeicherten Spalten - die Liste
   * darf für ein Abzeichen nicht die Kartenlisten aller Decks nachladen. Gefüllt werden sie beim
   * Öffnen des jeweiligen Decks (siehe DeckBracketService.autoBracketPersist).
   */
  bracketOf(deck: DeckWithStats): { level: number; source: 'manual' | 'auto' } | null {
    return storedDeckBracket(deck);
  }

  commanderImage(deck: DeckWithStats): string | null {
    if (deck.commanderImageUrl) return deck.commanderImageUrl;
    if (!deck.commander) return null;
    return this.cardDetails()[deck.commander.toLowerCase()]?.imageUrl ?? null;
  }

  /**
   * Farben des Decks als Manasymbole, in WUBRG-Reihenfolge. Gespeichert ist die Farbidentität
   * in decks.color_identity; ist sie leer, entscheidet die Commander-Karte. Farblos = 'C',
   * null = unbekannt, dann kein Symbol.
   */
  deckColorSymbols(deck: DeckWithStats): string[] | null {
    let colors = this.deckColors().get(deck.id);
    if (!colors || colors.length === 0) {
      // Leer gespeichert heißt nicht sicher farblos (Decks ohne Commander, ältere Decks) -
      // farblos nur, wenn auch die Commander-Karte keine Farbe hat.
      const card = deck.commander ? this.cardDetails()[deck.commander.toLowerCase()] : null;
      colors = card?.colorIdentity;
    }
    if (!colors) return null;
    return farbSymbole(colors);
  }

  /** Bild des zweiten Commanders (Partner) - null, wenn das Deck nur einen hat. */
  partnerImage(deck: DeckWithStats): string | null {
    if (!deck.partnerCommander) return null;
    return deck.partnerImageUrl ?? this.cardDetails()[deck.partnerCommander.toLowerCase()]?.imageUrl ?? null;
  }

  /**
   * Commander-Karten je Deck für app-partner-card-image: bei Partnern beide als Stapel mit
   * Umschaltknopf wie im Stöbern (Wunsch des Users, 16.12.2026). Als computed, damit jedes Deck
   * dieselbe Liste behält und der Stapel beim Neuzeichnen nicht zurückspringt.
   */
  private readonly commanderCardsById = computed(() => {
    const map = new Map<string, ScryfallCard[]>();
    for (const deck of this.decksWithStats()) {
      const img = this.commanderImage(deck);
      if (!img) continue;
      const cards: ScryfallCard[] = [
        { name: deck.commander ?? deck.name, imageUrl: img, backImageUrl: this.commanderBackImage(deck) ?? undefined },
      ];
      const partnerImg = this.partnerImage(deck);
      if (partnerImg && deck.partnerCommander) {
        const back = this.cardDetails()[deck.partnerCommander.toLowerCase()]?.backImageUrl;
        cards.push({ name: deck.partnerCommander, imageUrl: partnerImg, backImageUrl: back ?? undefined });
      }
      map.set(deck.id, cards);
    }
    return map;
  });

  commanderCards(deck: DeckWithStats): ScryfallCard[] | null {
    return this.commanderCardsById().get(deck.id) ?? null;
  }

  /** Antippen eines Commander-Bilds zeigt die Karte groß (übliche Kartenvorschau). */
  openCardPreview(card: ScryfallCard): void {
    if (card.imageUrl) this.cardPreview.open(card.imageUrl, card.backImageUrl ?? null, card.name);
  }

  /** Rückseite bei Doppelkarten - kommt immer aus der Namenssuche, nie aus deck_cards.image_url (das speichert nie eine Rückseite). */
  commanderBackImage(deck: DeckWithStats): string | null {
    if (!deck.commander) return null;
    return this.cardDetails()[deck.commander.toLowerCase()]?.backImageUrl ?? null;
  }

  private readonly decksWithStats = computed<DeckWithStats[]>(() =>
    this.decks().map((d) => {
      const s = this.deckStats().get(d.id) ?? { games: 0, wins: 0, winRate: 0 };
      const stored = this.storedCommanders().get(d.id);
      // Markierter Commander (deck_cards.is_commander) hat Vorrang vor dem in Partien
      // hinterlegten Namen, da der markierte Commander die aktuelle Wahrheit ist und sich
      // nach der letzten Partie geändert haben kann.
      const commander = stored?.name ?? s.commander;
      return {
        ...d,
        ...s,
        commander,
        commanderImageUrl: stored?.imageUrl,
        partnerCommander: stored?.partner?.name,
        partnerImageUrl: stored?.partner?.imageUrl,
      };
    })
  );

  readonly filteredSortedDecks = computed<DeckWithStats[]>(() => {
    const query = this.searchQuery().trim().toLowerCase();
    // Bei fremden Profilen (readonlyMode) private Decks komplett ausblenden - im eigenen Profil
    // sieht man natürlich weiterhin alle eigenen, auch die privat gestellten.
    let list = this.readonlyMode() ? this.decksWithStats().filter((d) => !d.isPrivate) : this.decksWithStats();
    // Entweder-oder statt nur Ausblenden: mit eingeschaltetem Schalter waren vorher alle Decks
    // gemischt zu sehen, wodurch man den Unterschied gar nicht erkannte. Jetzt zeigt der Schalter
    // ausschließlich die als Outdated markierten Decks.
    list = this.showOutdated()
      ? list.filter((d) => d.isOutdated)
      : list.filter((d) => !d.isOutdated);
    if (query) {
      list = list.filter((d) => d.name.toLowerCase().includes(query));
    }
    const format = this.formatFilter();
    if (format !== 'all') {
      list = list.filter((d) => d.format === format);
    }
    const bracket = this.bracketFilter();
    if (bracket !== 'all') {
      list = list.filter((d) => this.bracketSortLevel(d) === (bracket === 'cedh' ? 5.5 : bracket));
    }

    // Bei ausgeblendeten Stats zählt nur noch alphabetisch - sonst würde die reine Sortier-Reihenfolge
    // schon verraten, welches Deck besser abschneidet, auch ohne die Zahlen selbst anzuzeigen.
    // Bracket ist keine Spielstatistik und bleibt deshalb auch bei ausgeblendeten Stats wählbar.
    const chosen = this.sortMode();
    const mode = this.hideStats() && chosen !== 'bracket' ? 'alpha' : chosen;
    list = [...list];
    if (mode === 'alpha') {
      list.sort((a, b) => a.name.localeCompare(b.name));
    } else if (mode === 'bracket') {
      // Aufsteigend B1 → B5 → cEDH, Decks ohne Bracket ans Ende.
      const level = (d: DeckWithStats) => this.bracketSortLevel(d) ?? 99;
      list.sort((a, b) => level(a) - level(b) || a.name.localeCompare(b.name));
    } else if (mode === 'winRate') {
      list.sort((a, b) => b.winRate - a.winRate || b.games - a.games);
    } else {
      list.sort((a, b) => b.games - a.games || b.winRate - a.winRate);
    }
    return list;
  });

  /**
   * Kacheln der Liste: verknüpfte Varianten (Deck-Varianten, z. B. Bracket 4 und 2 desselben
   * Decks) stehen als EINE Kachel mit Umschalter da - physisch ist es ein Deck. Statistik, Bracket
   * und Aktionen bleiben je Variante, die Kachel zeigt die gewählte. Gefiltert und sortiert wird
   * vorher je Deck, die Kachel steht dort, wo ihre erste Variante steht.
   */
  readonly deckRows = computed<DeckRow[]>(() => {
    const groups = this.variantGroups();
    const choice = this.variantChoice();
    const rows: DeckRow[] = [];
    const byGroup = new Map<string, DeckRow>();
    for (const deck of this.filteredSortedDecks()) {
      const group = groups.get(deck.id);
      const existing = group ? byGroup.get(group) : undefined;
      if (existing) {
        existing.variants.push(deck);
        if (choice[group!] === deck.id) existing.selected = deck;
        continue;
      }
      const row: DeckRow = { key: group ?? deck.id, variants: [deck], selected: deck };
      if (group) byGroup.set(group, row);
      rows.push(row);
    }
    return rows;
  });

  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.deckRows().length / this.pageSize())));

  readonly pagedRows = computed<DeckRow[]>(() => {
    const size = this.pageSize();
    const start = this.page() * size;
    return this.deckRows().slice(start, start + size);
  });

  /** Alle Decks der sichtbaren Seite, auch die gerade nicht gewählten Varianten - Bilder, Likes und Bannliste stehen dann beim Umschalten schon da. */
  readonly pagedDecks = computed<DeckWithStats[]>(() => this.pagedRows().flatMap((r) => r.variants));

  variantLabel(deck: DeckWithStats, row: DeckRow): string {
    return variantLabel(deck.name, deck, row.variants);
  }

  chooseVariant(row: DeckRow, deckId: string): void {
    this.variantChoice.update((current) => ({ ...current, [row.key]: deckId }));
  }


  setSearchQuery(value: string): void {
    this.searchQuery.set(value);
    this.page.set(0);
  }

  setFormatFilter(format: DeckFormat | 'all'): void {
    this.formatFilter.set(format);
    this.page.set(0);
  }

  /** Bracket für Sortierung und Filter: cEDH als eigene Stufe hinter B5 (5,5). */
  private bracketSortLevel(deck: DeckWithStats): number | null {
    const level = storedDeckBracket(deck)?.level ?? null;
    return level === 5 && deck.isCedh ? 5.5 : level;
  }

  setBracketFilter(bracket: number | 'all' | 'cedh'): void {
    this.bracketFilter.set(bracket);
    this.page.set(0);
  }

  setSortMode(mode: DeckSortMode): void {
    this.sortMode.set(mode);
    this.page.set(0);
  }

  toggleShowOutdated(): void {
    this.showOutdated.update((v) => !v);
    this.page.set(0);
  }



  /** R2: Zahlen fremder Decks nur aus freigegebenen Jahren und Modi (stats-access.ts). */
  private statsFilter(owner: DeckOwner): ((m: DeckStatsMatchRef) => boolean) | undefined {
    const me = this.auth.currentUser()?.id;
    if (owner.kind === 'user' && owner.userId === me) return undefined;
    return (m) => this.statsAccess.countsForOthers(m);
  }

  /**
   * Eigene Decks: alle Partien (R1). Fremde: nach den Freigaben der gemeinsamen Gruppen; teilt der
   * Besitzer keine Gruppe mit mir, Spiele und Siege über alle Jahre aus deck_public_stats() (R6).
   */
  private async loadDeckStats(owner: DeckOwner, deckIds: string[]): Promise<Map<string, DeckGameStats>> {
    const filter = this.statsFilter(owner);
    // Nur der Filter braucht die Freigaben der Gruppen, eigene Decks müssen nicht darauf warten.
    if (filter) await this.statsAccess.ready();
    const [stats, foreign] = await Promise.all([
      this.deckService.getDeckStatsForDecks(deckIds, filter),
      filter ? this.deckService.getForeignDeckStats(deckIds) : Promise.resolve(new Map<string, DeckGameStats>()),
    ]);
    for (const [id, s] of foreign) stats.set(id, { ...s, commander: stats.get(id)?.commander });
    return stats;
  }

  async refreshDecks(): Promise<void> {
    await this.loadDecks(this.owner());
  }

  /** Zähler der Ladevorgänge: Die Antwort eines überholten (anderes Profil) wird verworfen. */
  private loadRun = 0;

  /**
   * Zeigt die Liste, sobald Decks, Commander, Varianten und Farben da sind. Die Spielzahlen kommen
   * nach (statsLoaded): Sie sind die langsamste Abfrage und warten bei fremden Decks zusätzlich
   * auf die Freigaben aller Gruppen.
   */
  private async loadDecks(owner: DeckOwner): Promise<void> {
    const run = ++this.loadRun;
    const decks = await this.deckService.loadDecksForOwner(owner);
    if (run !== this.loadRun) return;
    const deckIds = decks.map((d) => d.id);
    const statsPromise = this.loadDeckStats(owner, deckIds);
    const [storedCommanders, groups, colors] = await Promise.all([
      this.deckService.getStoredCommanders(deckIds),
      this.variantService.groupsFor(deckIds),
      this.deckService.getColorIdentities(deckIds),
    ]);
    if (run !== this.loadRun) return;
    this.decks.set(decks);
    this.deckColors.set(colors);
    this.storedCommanders.set(storedCommanders);
    this.variantGroups.set(groups);
    this.loading.set(false);

    const stats = await statsPromise;
    if (run !== this.loadRun) return;
    this.deckStats.set(stats);
    this.statsLoaded.set(true);
  }

  openNewDeckDialog(): void {
    this.importService.openNewDeckDialog(this.owner(), () => this.refreshDecks());
  }

  openNewEmptyDeckDialog(): void {
    this.importService.openNewEmptyDeckDialog(this.owner(), async (deck) => {
      await this.refreshDecks();
      // Frisch angelegtes Deck hat noch kein groupId (nur relevant bei spielerbesitzten Decks,
      // siehe deck-import.service.ts createEmptyDeck) - die frisch geladene Zeile aus refreshDecks()
      // verwenden, falls vorhanden, damit canEditViewingDeck() sofort korrekt greift.
      const fresh = this.decks().find((d) => d.id === deck.id) ?? deck;
      await this.viewer.open(fresh);
      this.viewer.toggleEditMode();
    });
  }

  openPreconDialog(): void {
    this.importService.openPreconDialog(this.owner(), () => this.refreshDecks());
  }

  /**
   * Löschen mit Ausweg: Hängen Partien an diesem Deck, ist "Outdated" fast immer die bessere Wahl -
   * das Deck verschwindet dann genauso aus der Liste, behält aber Kartenliste und Verlauf. Deshalb
   * steht diese Alternative im Dialog gleichberechtigt neben dem Löschen, zusammen mit der Zahl der
   * betroffenen Partien. Ohne eine einzige Partie bleibt es bei der schlichten Rückfrage.
   */
  async deleteDeck(deck: Deck): Promise<void> {
    if (this.readonlyMode()) return;

    const games = await this.deckService.matchCountForDeck(deck.id);

    if (games === 0) {
      if (!(await this.dialog.confirm(this.i18n.t('deck.msg.confirmDelete', { name: deck.name })))) return;
    } else {
      const choice = await this.dialog.choose(this.i18n.t('deck.msg.confirmDeleteWithGames', { name: deck.name, games }), [
        { key: 'outdated', label: this.i18n.t('deck.msg.deleteOutdatedInstead'), variant: 'primary' },
        { key: 'delete', label: this.i18n.t('deck.msg.deleteAnyway'), variant: 'danger' },
      ]);

      if (choice === 'outdated') {
        if (await this.deckService.setDeckOutdated(deck.id, true)) {
          await this.refreshDecks();
          await this.dialog.alert(this.i18n.t('deck.msg.nowOutdated', { name: deck.name }));
        }
        return;
      }
      if (choice !== 'delete') return;
    }

    const result = await this.deckService.deleteDeck(deck.id);

    if (result === 'migration-fehlt') {
      await this.dialog.alert(this.i18n.t('deck.msg.deleteMigrationMissing'));
      return;
    }
    if (result === 'fehler') {
      await this.dialog.alert(this.i18n.t('deck.msg.deleteFailed'));
      return;
    }

    if (this.viewer.state.viewingDeck()?.id === deck.id) this.viewer.close();
    await this.refreshDecks();
  }

  /**
   * Zweite Version eines Decks: gleiche Kartenliste, eigenes Deck, null Partien. Der Name wird
   * vorgeschlagen (siehe deckKopieName) und steht in der Rückfrage - umbenennen lässt er sich
   * danach jederzeit in der Detailansicht, die direkt aufgeht.
   */
  async duplicateDeck(deck: Deck): Promise<void> {
    if (this.readonlyMode()) return;

    const kopieName = deckKopieName(
      deck.name,
      this.decks().map((d) => d.name),
    );
    const ok = await this.dialog.confirm(
      this.i18n.t('deck.msg.confirmDuplicate', { name: deck.name, copy: kopieName }),
    );
    if (!ok) return;

    const neueId = await this.deckService.duplicateDeck(deck.id, kopieName);
    if (!neueId) {
      await this.dialog.alert(this.i18n.t('deck.msg.duplicateFailed'));
      return;
    }

    await this.refreshDecks();
    const kopie = this.decks().find((d) => d.id === neueId);
    if (kopie) await this.viewer.open(kopie);
  }

  async toggleDeckPrivate(deck: Deck): Promise<void> {
    if (this.readonlyMode()) return;
    const ok = await this.deckService.setDeckPrivate(deck.id, !deck.isPrivate);
    if (ok) await this.refreshDecks();
  }

  openDeckDetail(deck: Deck): void {
    this.viewer.open(deck);
  }

  openGoldfish(deck: Deck): void {
    this.goldfish.open(deck);
  }
}
