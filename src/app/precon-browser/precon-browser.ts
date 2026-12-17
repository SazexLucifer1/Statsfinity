import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { NavigationService } from '../navigation.service';
import { FormsModule } from '@angular/forms';
import { DecimalPipe, CurrencyPipe } from '@angular/common';
import { PreconService, PreconSummary } from '../precon.service';
import { ScryfallCard, ScryfallService } from '../scryfall.service';
import { CardDataService } from '../card-data.service';
import { CardPreviewService } from '../card-preview.service';
import { I18nService } from '../i18n.service';
import { CardImage } from '../card-image/card-image';
import { PartnerCardImage } from '../partner-card-image/partner-card-image';
import { normalizeCardName } from '../array-utils';
import { BarChart } from '../ui/bar-chart/bar-chart';
import { ColorFilter } from '../ui/color-filter/color-filter';
import { ReadonlyDeckAnalysis, ReadonlyDeckEntry } from '../deck-analyse';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { CollectionService } from '../collection.service';
import { printImageUrl } from '../collection-coverage';

/** Eine Karte des geöffneten Precons samt Druck (für Preis und Bild der jeweiligen Fassung). */
interface PreconEntry extends ReadonlyDeckEntry {
  scryfallId: string | null;
  isFoil: boolean;
}

/** Ein Precon mit seinen Versionen; die erste ist die Standardfassung. */
export interface PreconGroup {
  key: string;
  name: string;
  versions: PreconSummary[];
}

const COLLECTOR_EDITION = / Collector's Edition/i;

function isCollectorEdition(name: string): boolean {
  return COLLECTOR_EDITION.test(name);
}

/** "Counter Blitz Collector's Edition (FINAL FANTASY X)" → "Counter Blitz (FINAL FANTASY X)". */
function editionBaseName(name: string): string {
  return name.replace(COLLECTOR_EDITION, '');
}

/**
 * Precons (MTGJSON) nach Jahr und Name durchsuchen und lesend ansehen, auch ohne Account.
 * Bewusst ohne DeckViewerService: der hängt an Auth und Schreiboperationen.
 */
@Component({
  selector: 'app-precon-browser',
  imports: [
    FormsModule,
    CardImage,
    PartnerCardImage,
    DecimalPipe,
    CurrencyPipe,
    BarChart,
    ColorFilter,
    CardThumb,
  ],
  templateUrl: './precon-browser.html',
  styleUrl: './precon-browser.scss',
})
export class PreconBrowser {
  private readonly precon = inject(PreconService);
  private readonly scryfall = inject(ScryfallService);
  private readonly cardData = inject(CardDataService);
  private readonly cardPreview = inject(CardPreviewService);
  private readonly collection = inject(CollectionService);
  readonly i18n = inject(I18nService);

  readonly year = signal(new Date().getFullYear());
  readonly nameFilter = signal('');
  readonly precons = signal<PreconSummary[]>([]);
  readonly busy = signal(false);

  /**
   * Precons mit ihrer Collector's Edition als EINE Kachel (Wunsch des Users, 16.12.2026): Die
   * Sammlerfassung hat dieselben Karten, nur andere Artworks und damit einen anderen Preis - als
   * eigene Kachel stand jedes Deck doppelt da. Umgeschaltet wird in der geöffneten Ansicht.
   */
  readonly preconGroups = computed<PreconGroup[]>(() => {
    const groups = new Map<string, PreconGroup>();
    for (const p of this.precons()) {
      const key = `${p.code}|${editionBaseName(p.name)}`;
      const group = groups.get(key);
      if (group) group.versions.push(p);
      else groups.set(key, { key, name: editionBaseName(p.name), versions: [p] });
    }
    for (const g of groups.values()) {
      g.versions.sort((a, b) => Number(isCollectorEdition(a.name)) - Number(isCollectorEdition(b.name)));
    }
    return [...groups.values()];
  });

  readonly filteredGroups = computed(() => {
    const query = this.nameFilter().trim().toLowerCase();
    if (!query) return this.preconGroups();
    return this.preconGroups().filter((g) => g.versions.some((p) => p.name.toLowerCase().includes(query)));
  });

  readonly selected = signal<PreconSummary | null>(null);
  /** Die Versionen des geöffneten Precons (Standard und ggf. Collector's Edition). */
  readonly selectedGroup = signal<PreconGroup | null>(null);
  readonly commanderCards = signal<ScryfallCard[]>([]);
  readonly allCards = signal<PreconEntry[]>([]);
  readonly deckBusy = signal(false);
  readonly deckFailed = signal(false);

  readonly analyse = new ReadonlyDeckAnalysis(this.allCards, this.i18n);

  readonly totalDeckPrice = signal<number | null>(null);
  readonly priceBusy = signal(false);

  /** Jahre mit Precons, neueste zuerst - für das Auswahlfeld. */
  readonly years = signal<number[]>([]);
  /** Commander je Precon (Dateiname) für das Bild der Kachel; fehlt = wird noch geladen. */
  readonly commanders = signal<Record<string, string[]>>({});

  private readonly navigation = inject(NavigationService);

  constructor() {
    // Ein geöffnetes Precon ist ein Schritt im Verlauf (Zurück-Knopf, NavigationService).
    this.navigation.registerPlace<PreconGroup>(
      'precon',
      {
        tab: 'search',
        value: () => this.selectedGroup(),
        id: (g) => g.versions[0]?.fileName ?? '',
        restore: (g) => (g ? this.openGroup(g) : this.backToList()),
      },
      inject(DestroyRef),
    );
    this.searchPrecons();
    void this.precon.getAllPrecons().then((all) => {
      const years = [...new Set(all.map((p) => p.releaseYear))].sort((a, b) => b - a);
      this.years.set(years);
    });

    // Commander der sichtbaren Precons nachladen (je Gerät nur einmal, siehe PreconService).
    effect(() => {
      for (const p of this.filteredGroups().map((g) => g.versions[0])) {
        if (this.commanders()[p.fileName]) continue;
        void this.precon.commandersOf(p.fileName).then((names) =>
          this.commanders.update((map) => ({ ...map, [p.fileName]: names })),
        );
      }
    });
  }

  commanderOf(p: PreconSummary): string | null {
    const names = this.commanders()[p.fileName];
    return names?.length ? names.join(' + ') : null;
  }

  setYear(value: number | string): void {
    const year = Number(value);
    if (Number.isNaN(year)) return;
    this.year.set(year);
    this.searchPrecons();
  }

  async searchPrecons(): Promise<void> {
    this.busy.set(true);
    this.precons.set(await this.precon.getPreconsForYear(this.year()));
    this.busy.set(false);
  }

  openGroup(group: PreconGroup): void {
    this.selectedGroup.set(group);
    void this.openPrecon(group.versions[0]);
  }

  versionLabel(p: PreconSummary): string {
    return this.i18n.t(isCollectorEdition(p.name) ? 'precons.collectorEdition' : 'precons.standardEdition');
  }

  async openPrecon(p: PreconSummary): Promise<void> {
    if (this.selected()?.fileName === p.fileName) return;
    this.selected.set(p);
    this.commanderCards.set([]);
    this.allCards.set([]);
    this.totalDeckPrice.set(null);
    this.analyse.resetCardFilters();
    this.deckBusy.set(true);
    this.deckFailed.set(false);

    const preconCards = await this.precon.loadPreconCards(p.fileName);
    // Inzwischen eine andere Version gewählt? Dann gehört diese Antwort nicht mehr angezeigt.
    if (this.selected()?.fileName !== p.fileName) return;
    if (!preconCards) {
      this.deckFailed.set(true);
      this.deckBusy.set(false);
      return;
    }

    const cardMap = await this.cardData.findCardsBulk(preconCards.map((c) => c.name));
    if (this.selected()?.fileName !== p.fileName) return;

    // Bild des genauen Drucks dieses Precons, damit sich Standard und Collector's Edition
    // unterscheiden; die übrigen Kartendaten (Typ, Kosten) kommen wie überall über den Namen.
    const commanders: ScryfallCard[] = [];
    const all: PreconEntry[] = [];
    for (const entry of preconCards) {
      const base = cardMap.get(entry.name.toLowerCase());
      if (!base) continue;
      const card: ScryfallCard = entry.scryfallId
        ? {
            ...base,
            imageUrl: printImageUrl(entry.scryfallId),
            backImageUrl: base.backImageUrl ? printImageUrl(entry.scryfallId).replace('/front/', '/back/') : base.backImageUrl,
          }
        : base;
      if (entry.isCommander) commanders.push(card);
      all.push({ card, quantity: entry.count, isCommander: entry.isCommander, scryfallId: entry.scryfallId, isFoil: entry.isFoil });
    }

    this.commanderCards.set(commanders);
    this.allCards.set(all);
    this.deckBusy.set(false);

    this.loadCardPrices(all);
  }

  /**
   * Preis des Decks aus den Drucken dieses Precons (Foil-Preis bei Foil-Karten), damit die
   * Collector's Edition ihren eigenen Preis hat. Fehlt für einen Druck der Preis, gilt der
   * günstigste Druck der Karte wie in der Deck-Ansicht.
   */
  private async loadCardPrices(cards: PreconEntry[]): Promise<void> {
    const fileName = this.selected()?.fileName;
    this.priceBusy.set(true);
    const ids = cards.map((c) => c.scryfallId).filter((id): id is string => !!id);
    const names = [...new Set(cards.map((c) => c.card.name))];
    // Nur die Preise; das incomplete-Flag wertet bislang allein die Deck-Ansicht aus ("ab X €",
    // siehe deckPriceIncomplete in deck-analysis.service.ts).
    const [printInfos, { prices }] = await Promise.all([
      this.collection.printInfo(ids),
      this.cardData.cheapestPrices(names),
    ]);
    if (this.selected()?.fileName !== fileName) return;
    let total = 0;
    for (const c of cards) {
      const info = c.scryfallId ? printInfos.get(c.scryfallId) : null;
      const printPrice = c.isFoil ? (info?.eurFoil ?? info?.eur) : (info?.eur ?? info?.eurFoil);
      const price = printPrice ?? prices.get(normalizeCardName(c.card.name.split(' // ')[0].trim()));
      if (price != null) total += price * c.quantity;
    }
    this.totalDeckPrice.set(total);
    this.priceBusy.set(false);
  }

  /** Zurück-Knopf über dem Precon: einen Schritt zurück, ohne vorigen Schritt zur Liste. */
  stepBack(): void {
    this.navigation.back(() => this.backToList());
  }

  backToList(): void {
    this.selected.set(null);
    this.selectedGroup.set(null);
    this.commanderCards.set([]);
    this.allCards.set([]);
  }

  openPreview(card: ScryfallCard): void {
    if (!card.imageUrl) return;
    this.cardPreview.open(card.imageUrl, card.backImageUrl, card.name);
  }
}
