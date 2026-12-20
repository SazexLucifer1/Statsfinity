import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { DeckService, Deck, DeckCard } from './deck.service';
import {
  EMPTY_PRINT_SEARCH,
  PrintSearch,
  printSearchActive,
  ScryfallService,
  ScryfallCard,
  ScryfallPrinting,
} from './scryfall.service';
import { CardDataService } from './card-data.service';
import { AuthService } from './auth.service';
import { I18nService } from './i18n.service';
import { ColorSelection, EMPTY_COLOR_SELECTION } from './color-filter-match';
import { DeckViewerState } from './deck-viewer-state.service';
import { DeckVariantService } from './deck-variant.service';
import { DeckEffectsService } from './deck-effects.service';
import {
  EMPTY_EFFECT_SELECTION,
  EffectSelection,
  effectSelectionActive,
  effectSelectionQuery,
} from './card-effect-filters';
import type { GameChangerEntry } from './deck-viewer.service';

/**
 * Bearbeitungsmodus der Deck-Ansicht: Karten suchen und hinzufügen, Mengen, Commander-Markierung, Artwork, eigene Tags und Marken. Gespeichert wird über DeckViewerService.saveEdits().
 */
@Injectable({ providedIn: 'root' })
export class DeckEditService {
  private readonly auth = inject(AuthService);
  private readonly cardData = inject(CardDataService);
  private readonly deckService = inject(DeckService);
  private readonly effects = inject(DeckEffectsService);
  private readonly i18n = inject(I18nService);
  private readonly scryfall = inject(ScryfallService);
  private readonly state = inject(DeckViewerState);
  private readonly variants = inject(DeckVariantService);

  /** Blendet die Kronen-Buttons auf den Kartenkacheln ein/aus - standardmäßig aus, da sie sonst auf jeder einzelnen Karte stören, obwohl man sie nur selten braucht. */
  readonly showCommanderToggle = signal(false);
  readonly addCardQuery = signal('');
  /** Kartentypen, alle müssen zutreffen (ui/type-filter). */
  readonly addCardTypeFilter = signal<ReadonlySet<string>>(new Set());
  readonly addCardPowerFilter = signal<ReadonlySet<number>>(new Set());
  readonly addCardToughnessFilter = signal<ReadonlySet<number>>(new Set());
  readonly addCardCreatureTypeFilter = signal('');
  readonly addCardColorFilter = signal<ColorSelection>(EMPTY_COLOR_SELECTION);
  readonly addCardCmcFilter = signal<'all' | number>('all');
  readonly addCardRarityFilter = signal<ReadonlySet<string>>(new Set());
  readonly addCardEffectFilter = signal<EffectSelection>(EMPTY_EFFECT_SELECTION);
  readonly addCardKeywordFilter = signal('all');
  /** Künstler, Artwork, Flavortext und Lore - wie in der Kartensuche. Ein Treffer bringt sein Artwork mit ins Deck. */
  readonly addCardPrintSearch = signal<PrintSearch>(EMPTY_PRINT_SEARCH);
  /** Sortierung der Suchergebnisse - Default alphabetisch, 'cmc' sortiert nach Manawert aufsteigend. */
  readonly addCardSortMode = signal<'name' | 'cmc'>('name');
  readonly addCardResults = signal<ScryfallCard[]>([]);
  readonly addCardBusy = signal(false);
  readonly addCardMessage = signal('');
  private addCardSearchTimer: ReturnType<typeof setTimeout> | null = null;
  /** Nur die Antwort der zuletzt gestarteten Suche zählt - Antworten überholen sich. */
  private addCardSearchRun = 0;

  /** Suchergebnisse (bis 175) seitenweise statt hart abgeschnitten. */
  private static readonly ADD_CARD_PAGE_SIZE = 30;
  readonly addCardResultsPage = signal(0);

  readonly addCardResultsTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.addCardResults().length / DeckEditService.ADD_CARD_PAGE_SIZE)),
  );

  readonly addCardResultsEffectivePage = computed(() =>
    Math.min(this.addCardResultsPage(), this.addCardResultsTotalPages() - 1),
  );

  readonly pagedAddCardResults = computed(() => {
    const start = this.addCardResultsEffectivePage() * DeckEditService.ADD_CARD_PAGE_SIZE;
    return this.addCardResults().slice(start, start + DeckEditService.ADD_CARD_PAGE_SIZE);
  });

  prevAddCardResultsPage(): void {
    this.addCardResultsPage.update((p) => Math.max(0, p - 1));
  }

  nextAddCardResultsPage(): void {
    this.addCardResultsPage.update((p) => Math.min(this.addCardResultsTotalPages() - 1, p + 1));
  }

  readonly editSaveBusy = signal(false);

  readonly hasPendingChanges = computed(() => {
    const saved = this.state.savedQuantityByKey();
    for (const change of this.state.pendingChanges().values()) {
      if (change.quantity !== (saved.get(change.cardName.toLowerCase()) ?? 0)) return true;
    }
    const savedCommanders = this.state.savedCommanderByKey();
    for (const [key, isCommander] of this.state.pendingCommanderChanges()) {
      if (isCommander !== (savedCommanders.get(key) ?? false)) return true;
    }
    const savedMaybeboard = this.state.savedMaybeboardByKey();
    for (const [key, isMaybeboard] of this.state.pendingMaybeboardChanges()) {
      if (isMaybeboard !== (savedMaybeboard.get(key) ?? false)) return true;
    }
    const savedCompanion = this.state.savedCompanionByKey();
    for (const [key, isCompanion] of this.state.pendingCompanionChanges()) {
      if (isCompanion !== (savedCompanion.get(key) ?? false)) return true;
    }
    // Änderungen an einer Variante aus dem Vergleich - gespeichert mit demselben Knopf.
    return this.variants.hasPendingOther();
  });

  /** Welche Karten in welcher Menge noch ungespeichert hinzugefügt/entfernt wurden - für die Anzeige vor dem Speichern. */
  readonly pendingChangeDetails = computed(() => {
    const saved = this.state.savedQuantityByKey();
    const added: GameChangerEntry[] = [];
    const removed: GameChangerEntry[] = [];
    for (const change of this.state.pendingChanges().values()) {
      const diff = change.quantity - (saved.get(change.cardName.toLowerCase()) ?? 0);
      if (diff > 0) added.push({ cardName: change.cardName, quantity: diff });
      else if (diff < 0) removed.push({ cardName: change.cardName, quantity: -diff });
    }
    added.sort((a, b) => a.cardName.localeCompare(b.cardName));
    removed.sort((a, b) => a.cardName.localeCompare(b.cardName));
    return { added, removed };
  });

  /** Karten, deren Commander-Status sich geändert hat (noch ungespeichert) - für die Anzeige vor dem Speichern. */
  readonly pendingCommanderChangeDetails = computed(() => {
    const saved = this.state.savedCommanderByKey();
    const changed: { cardName: string; isCommander: boolean }[] = [];
    for (const [key, isCommander] of this.state.pendingCommanderChanges()) {
      if (isCommander !== (saved.get(key) ?? false)) {
        const cardName =
          this.state.editedDeckCards().find((c) => c.cardName.toLowerCase() === key)?.cardName ??
          key;
        changed.push({ cardName, isCommander });
      }
    }
    return changed;
  });

  /** Karten, deren Maybeboard-Status sich geändert hat (noch ungespeichert) - für die Anzeige vor dem Speichern. */
  readonly pendingMaybeboardChangeDetails = computed(() => {
    const saved = this.state.savedMaybeboardByKey();
    const changed: { cardName: string; isMaybeboard: boolean }[] = [];
    for (const [key, isMaybeboard] of this.state.pendingMaybeboardChanges()) {
      if (isMaybeboard !== (saved.get(key) ?? false)) {
        const card = this.state.editedDeckCards().find((c) => c.cardName.toLowerCase() === key);
        // Ein neuer Companion steht intern auch im Maybeboard - angezeigt wird er unten als
        // Companion, nicht als "ins Maybeboard verschoben".
        if (card?.isCompanion) continue;
        changed.push({ cardName: card?.cardName ?? key, isMaybeboard });
      }
    }
    return changed;
  });

  /** Karten, deren Companion-Status sich geändert hat (noch ungespeichert) - für die Anzeige vor dem Speichern. */
  readonly pendingCompanionChangeDetails = computed(() => {
    const saved = this.state.savedCompanionByKey();
    const changed: { cardName: string; isCompanion: boolean }[] = [];
    for (const [key, isCompanion] of this.state.pendingCompanionChanges()) {
      if (isCompanion !== (saved.get(key) ?? false)) {
        const cardName =
          this.state.editedDeckCards().find((c) => c.cardName.toLowerCase() === key)?.cardName ??
          key;
        changed.push({ cardName, isCompanion });
      }
    }
    return changed;
  });

  /** Ob der Companion-Knopf angeboten wird - nur mit gelaufener Migration (deck_cards.is_companion). */
  get companionAvailable(): boolean {
    return DeckService.companionSpalteVerfuegbar;
  }

  /**
   * Companion-Knopf nur an Karten mit dem Schlüsselwort "Companion" (Lurrus, Kaheera, …) - und an
   * einer schon markierten Karte, damit sich die Markierung zurücknehmen lässt.
   */
  isCompanionEligible(card: DeckCard): boolean {
    if (!this.companionAvailable || card.isToken || card.isCommander) return false;
    if (card.isCompanion) return true;
    const details = this.state.viewingCardDetails().get(card.cardName.toLowerCase());
    if (!details) return false;
    return (
      (details.keywords ?? []).includes('Companion') ||
      /^Companion\s+—/m.test(details.oracleText ?? '')
    );
  }

  /**
   * Markiert eine Karte als Companion bzw. holt sie zurück ins Deck - nur lokal, bis saveEdits().
   * Ein Companion steht intern zugleich im Maybeboard (zählt so nirgends zur Deckgröße), wird aber
   * im eigenen Abschnitt angezeigt. Ein Deck hat höchstens einen Companion: ein bisheriger wandert
   * ins Maybeboard.
   */
  toggleCompanion(card: DeckCard): void {
    if (!this.state.canEditViewingDeck() || card.isToken) return;
    const key = card.cardName.toLowerCase();
    if (card.isCompanion) {
      this.state.pendingCompanionChanges.update((map) => new Map(map).set(key, false));
      this.state.pendingMaybeboardChanges.update((map) => new Map(map).set(key, false));
      return;
    }
    const previous = this.state.editedDeckCards().filter((c) => c.isCompanion);
    this.state.pendingCompanionChanges.update((map) => {
      const next = new Map(map);
      for (const p of previous) next.set(p.cardName.toLowerCase(), false);
      return next.set(key, true);
    });
    this.state.pendingMaybeboardChanges.update((map) => new Map(map).set(key, true));
    if (card.isCommander) {
      this.state.pendingCommanderChanges.update((map) => new Map(map).set(key, false));
    }
  }

  /** Verschiebt eine Karte im Bearbeitungsmodus zwischen Hauptdeck und Maybeboard - nur lokal, bis saveEdits(). */
  toggleCardMaybeboard(card: DeckCard): void {
    if (!this.state.canEditViewingDeck()) return;
    // Ein Companion wandert über diesen Knopf zurück ins Deck, jede andere Karte ins bzw. aus dem
    // Maybeboard - in beiden Fällen ist sie danach kein Companion.
    this.state.pendingMaybeboardChanges.update((map) =>
      new Map(map).set(card.cardName.toLowerCase(), !card.isMaybeboard),
    );
    this.state.pendingCompanionChanges.update((map) =>
      new Map(map).set(card.cardName.toLowerCase(), false),
    );
    // Gegenstück zu toggleCommanderMark(): Wer ins Maybeboard wandert, ist kein Commander mehr.
    if (!card.isMaybeboard && card.isCommander) {
      this.state.pendingCommanderChanges.update((map) =>
        new Map(map).set(card.cardName.toLowerCase(), false),
      );
    }
  }

  readonly tokenScanBusy = signal(false);
  readonly tokenScanMessage = signal<string | null>(null);

  readonly commanderMarkError = signal<string | null>(null);

  /**
   * Grobe Prüfung, ob eine Karte Commander sein kann (für die Krone): legendäre Kreaturen, "can be
   * your commander" und Backgrounds.
   */
  isCommanderEligible(card: DeckCard): boolean {
    const typeLine = card.typeLine ?? '';
    if (typeLine.includes('Legendary') && typeLine.includes('Creature')) return true;
    if (typeLine.includes('Background')) return true;
    const oracleText =
      this.state.viewingCardDetails().get(card.cardName.toLowerCase())?.oracleText ?? '';
    return oracleText.includes('can be your commander');
  }

  /**
   * Erlaubtes Commander-Paar: Partner (inkl. "Partner with", "Friends forever"), Choose a
   * Background + Background, Doctor's companion + Time Lord Doctor.
   */
  private canBeSecondCommander(existing: DeckCard, candidate: DeckCard): boolean {
    const details = this.state.viewingCardDetails();
    const existingKw = details.get(existing.cardName.toLowerCase())?.keywords ?? [];
    const candidateKw = details.get(candidate.cardName.toLowerCase())?.keywords ?? [];
    const existingType = existing.typeLine ?? '';
    const candidateType = candidate.typeLine ?? '';

    if (existingKw.includes('Partner') && candidateKw.includes('Partner')) return true;
    if (existingKw.includes('Choose a background') && candidateType.includes('Background'))
      return true;
    if (candidateKw.includes('Choose a background') && existingType.includes('Background'))
      return true;
    if (existingKw.includes("Doctor's companion") && candidateType.includes('Time Lord Doctor'))
      return true;
    if (candidateKw.includes("Doctor's companion") && existingType.includes('Time Lord Doctor'))
      return true;

    return false;
  }

  /**
   * Commander-Markierung umschalten (lokal bis saveEdits()). Ein zweiter nur als gültiges Paar, ein
   * dritter nie.
   */
  toggleCommanderMark(card: DeckCard): void {
    if (!this.state.canEditViewingDeck()) return;
    this.commanderMarkError.set(null);

    if (card.isCommander) {
      this.state.pendingCommanderChanges.update((map) =>
        new Map(map).set(card.cardName.toLowerCase(), false),
      );
      return;
    }

    const currentCommanders = this.state.editedDeckCards().filter((c) => c.isCommander);
    if (currentCommanders.length >= 2) {
      this.commanderMarkError.set(this.i18n.t('deckViewer.msg.maxTwoCommanders'));
      return;
    }
    if (currentCommanders.length === 1) {
      const existing = currentCommanders[0];
      if (!this.canBeSecondCommander(existing, card)) {
        this.commanderMarkError.set(
          this.i18n.t('deckViewer.msg.secondCommanderInvalid', {
            existing: existing.cardName,
            card: card.cardName,
          }),
        );
        return;
      }
    }

    this.state.pendingCommanderChanges.update((map) =>
      new Map(map).set(card.cardName.toLowerCase(), true),
    );
    // Ein Commander im Maybeboard zählt in keiner Analyse mit (Combos, Kartenzahl, Bannliste) -
    // die Markierung holt ihn deshalb ins Deck.
    if (card.isMaybeboard) {
      this.state.pendingMaybeboardChanges.update((map) =>
        new Map(map).set(card.cardName.toLowerCase(), false),
      );
      this.state.pendingCompanionChanges.update((map) =>
        new Map(map).set(card.cardName.toLowerCase(), false),
      );
    }
  }

  // Artwork/Edition einer Karte wechseln (Bearbeitungsmodus)
  readonly artworkPickerCard = signal<DeckCard | null>(null);
  readonly artworkOptions = signal<ScryfallPrinting[]>([]);
  readonly artworkPickerBusy = signal(false);
  readonly artworkPickerError = signal<string | null>(null);
  /** Suchfeld der Artwork-Auswahl: Set-Kürzel (unten links auf der Karte), Setname, Nummer oder Jahr. */
  readonly artworkFilter = signal('');
  readonly filteredArtworkOptions = computed(() => {
    const words = this.artworkFilter().trim().toLowerCase().split(/\s+/).filter(Boolean);
    const options = this.artworkOptions();
    if (words.length === 0) return options;
    return options.filter((o) => {
      const code = o.setCode.toLowerCase();
      const name = o.setName.toLowerCase();
      const nr = o.collectorNumber.toLowerCase();
      const year = o.releasedAt?.slice(0, 4) ?? '';
      // Jedes Wort muss passen: "sld 255" = Secret Lair, Nummer 255.
      return words.every((w) => code === w || name.includes(w) || nr === w || year === w || code.startsWith(w));
    });
  });

  async openArtworkPicker(card: DeckCard): Promise<void> {
    if (!this.state.canEditViewingDeck()) return;
    this.artworkPickerCard.set(card);
    this.artworkOptions.set([]);
    this.artworkFilter.set('');
    this.artworkPickerError.set(null);
    this.artworkPickerBusy.set(true);
    const printings = await this.scryfall.getPrintings(card.cardName, {
      isToken: card.isToken,
      oracleId: card.scryfallOracleId,
    });
    this.artworkPickerBusy.set(false);
    if (printings.length === 0) {
      this.artworkPickerError.set(this.i18n.t('deckViewer.msg.noMoreEditionsFound'));
    }
    this.artworkOptions.set(printings);
  }

  closeArtworkPicker(): void {
    this.artworkPickerCard.set(null);
    this.artworkOptions.set([]);
    this.artworkFilter.set('');
    this.tagEditorCard.set(null);
    this.tagEditorNewTag.set('');
    this.artworkPickerError.set(null);
  }

  /** Schreibt das gewählte Artwork direkt in die DB (unabhängig vom Bearbeitungsmodus-Speichern-Button, wie Name/Tag im Kopfbereich). */
  async selectArtwork(imageUrl: string): Promise<void> {
    const deck = this.state.viewingDeck();
    const card = this.artworkPickerCard();
    if (!deck || !card || !this.state.canEditViewingDeck()) return;

    this.artworkPickerBusy.set(true);
    const ok = await this.deckService.updateCardImage(deck.id, card.cardName, imageUrl);
    this.artworkPickerBusy.set(false);

    if (!ok) {
      this.artworkPickerError.set(this.i18n.t('deckViewer.msg.imageSaveFailed'));
      return;
    }

    const key = card.cardName.toLowerCase();
    this.state.viewingDeckCards.update((cards) =>
      cards.map((c) => (c.cardName.toLowerCase() === key ? { ...c, imageUrl } : c)),
    );
    // Rückmeldung, weil das Artwork sofort gespeichert wird.
    this.addCardMessage.set(this.i18n.t('deckViewer.msg.artworkSaved', { name: card.cardName }));
    this.closeArtworkPicker();
  }

  /** Eigenes Bild statt einer Scryfall-Edition hochladen und direkt als Artwork setzen. */
  async uploadCustomArtwork(file: File): Promise<void> {
    const uid = this.auth.currentUser()?.id;
    if (!uid || !this.state.canEditViewingDeck()) return;

    this.artworkPickerBusy.set(true);
    this.artworkPickerError.set(null);
    const url = await this.deckService.uploadCustomCardArt(uid, file);
    this.artworkPickerBusy.set(false);

    if (!url) {
      this.artworkPickerError.set(this.i18n.t('deckViewer.msg.uploadFailed'));
      return;
    }
    await this.selectArtwork(url);
  }

  // Eigene Kartenbilder in einem Rutsch (Wunsch des Users, 20.12.2026: geschenktes Deck mit
  // selbst gestalteten Karten, 100 Bilder einzeln hochladen war keine Option). Zugeordnet wird
  // über den Dateinamen: "Sol Ring.jpg" gehört zu Sol Ring, Zusätze wie " (2)" oder "_2" zählen
  // nicht. Mehrere Dateien zur selben Karte (z. B. 9 Wälder): das erste Bild gilt.
  readonly bulkArtBusy = signal(false);
  readonly bulkArtMessage = signal<string | null>(null);

  async uploadArtworksByFileName(files: File[]): Promise<void> {
    const deck = this.state.viewingDeck();
    const uid = this.auth.currentUser()?.id;
    if (!deck || !uid || !this.state.canEditViewingDeck() || files.length === 0) return;

    const byKey = new Map<string, string>();
    for (const c of this.state.viewingDeckCards()) {
      byKey.set(artFileKey(c.cardName), c.cardName);
      const front = c.cardName.split(' // ')[0];
      if (front !== c.cardName) byKey.set(artFileKey(front), c.cardName);
    }

    const chosen = new Map<string, File>();
    const unmatched: string[] = [];
    for (const f of [...files].sort((a, b) => a.name.localeCompare(b.name))) {
      const base = f.name.replace(/\.[^.]+$/, '');
      const name = byKey.get(artFileKey(base)) ?? byKey.get(artFileKey(base.replace(/^\d+[\s_-]+/, '')));
      if (!name) unmatched.push(f.name);
      else if (!chosen.has(name)) chosen.set(name, f);
    }

    this.bulkArtBusy.set(true);
    this.bulkArtMessage.set(this.i18n.t('deckView.bulkArt.progress', { done: 0, total: chosen.size }));
    const done = new Map<string, string>();
    let failed = 0;
    const queue = [...chosen.entries()];
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [name, file] = next;
        const url = await this.deckService.uploadCustomCardArt(uid, file);
        if (url && (await this.deckService.updateCardImage(deck.id, name, url))) done.set(name.toLowerCase(), url);
        else failed++;
        this.bulkArtMessage.set(
          this.i18n.t('deckView.bulkArt.progress', { done: done.size + failed, total: chosen.size }),
        );
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);

    this.state.viewingDeckCards.update((cards) =>
      cards.map((c) => {
        const url = done.get(c.cardName.toLowerCase());
        return url ? { ...c, imageUrl: url } : c;
      }),
    );
    this.bulkArtBusy.set(false);
    let msg = this.i18n.t('deckView.bulkArt.done', { count: done.size });
    if (failed > 0) msg += ' ' + this.i18n.t('deckView.bulkArt.failed', { count: failed });
    if (unmatched.length > 0) {
      msg += ' ' + this.i18n.t('deckView.bulkArt.unmatched', { names: unmatched.join(', ') });
    }
    this.bulkArtMessage.set(msg);
  }

  // eigene Sortier-Tags einer Karte bearbeiten (Bearbeitungsmodus)
  readonly tagEditorCard = signal<DeckCard | null>(null);
  readonly tagEditorNewTag = signal('');
  readonly tagEditorBusy = signal(false);

  openTagEditor(card: DeckCard): void {
    if (!this.state.canEditViewingDeck()) return;
    this.tagEditorCard.set(card);
    this.tagEditorNewTag.set('');
  }

  closeTagEditor(): void {
    this.tagEditorCard.set(null);
    this.tagEditorNewTag.set('');
  }

  setTagEditorNewTag(value: string): void {
    this.tagEditorNewTag.set(value);
  }

  /** Fügt einen Tag zur Karte hinzu, falls sie ihn noch nicht hat, oder entfernt ihn wieder - speichert sofort. */
  async toggleCardTag(tag: string): Promise<void> {
    const deck = this.state.viewingDeck();
    const card = this.tagEditorCard();
    const trimmed = tag.trim();
    if (!deck || !card || !trimmed || !this.state.canEditViewingDeck()) return;

    const next = card.customTags.includes(trimmed)
      ? card.customTags.filter((t) => t !== trimmed)
      : [...card.customTags, trimmed];

    this.tagEditorBusy.set(true);
    const ok = await this.deckService.setCardTags(deck.id, card.cardName, next);
    this.tagEditorBusy.set(false);
    if (!ok) return;

    const key = card.cardName.toLowerCase();
    this.state.viewingDeckCards.update((cards) =>
      cards.map((c) => (c.cardName.toLowerCase() === key ? { ...c, customTags: next } : c)),
    );
    this.tagEditorCard.set({ ...card, customTags: next });
  }

  /** Legt einen komplett neuen Tag an (kommt noch bei keiner Karte im Deck vor) und weist ihn direkt der aktuellen Karte zu. */
  async addNewTagToCard(): Promise<void> {
    const value = this.tagEditorNewTag().trim();
    if (!value) return;
    await this.toggleCardTag(value);
    this.tagEditorNewTag.set('');
  }

  private setPendingQuantity(card: DeckCard, quantity: number): void {
    this.state.pendingChanges.update((map) => {
      const next = new Map(map);
      next.set(card.cardName.toLowerCase(), {
        cardName: card.cardName,
        quantity: Math.max(0, quantity),
        imageUrl: card.imageUrl,
        typeLine: card.typeLine,
        cmc: card.cmc,
        isCommander: card.isCommander,
      });
      return next;
    });
  }

  /** Kurzes grünes/rotes Aufleuchten des zuletzt geklickten +/--Buttons als Klick-Feedback. */
  readonly flashState = signal<{ key: string; type: 'add' | 'remove' } | null>(null);
  private flashTimer: ReturnType<typeof setTimeout> | null = null;

  private triggerFlash(cardName: string, type: 'add' | 'remove'): void {
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashState.set({ key: cardName.toLowerCase(), type });
    this.flashTimer = setTimeout(() => this.flashState.set(null), 400);
  }

  isFlashing(cardName: string, type: 'add' | 'remove'): boolean {
    const state = this.flashState();
    if (!state || state.type !== type) return false;
    return DeckViewerState.frontFaceKey(state.key) === DeckViewerState.frontFaceKey(cardName);
  }

  /** Rückseite von Doppelkarten im Suchergebnis zeigen (nur Anzeige). */
  private readonly flippedAddCardKeys = signal<Set<string>>(new Set());

  isAddCardFlipped(cardName: string): boolean {
    return this.flippedAddCardKeys().has(DeckViewerState.frontFaceKey(cardName));
  }

  toggleAddCardFlip(cardName: string): void {
    const key = DeckViewerState.frontFaceKey(cardName);
    this.flippedAddCardKeys.update((set) => {
      const next = new Set(set);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  /** card.quantity ist hier bereits der aktuell angezeigte (ggf. schon angepasste) Stand aus editedDeckCards(). */
  incrementCard(card: DeckCard): void {
    this.setPendingQuantity(card, card.quantity + 1);
    this.triggerFlash(card.cardName, 'add');
  }

  decrementCard(card: DeckCard): void {
    this.setPendingQuantity(card, card.quantity - 1);
    this.triggerFlash(card.cardName, 'remove');
  }

  onAddCardSearchInput(value: string): void {
    this.addCardQuery.set(value);
    this.triggerAddCardSearch();
  }

  onAddCardCreatureTypeInput(value: string): void {
    this.addCardCreatureTypeFilter.set(value);
    this.triggerAddCardSearch();
  }

  setAddCardTypeFilter(value: ReadonlySet<string>): void {
    this.addCardTypeFilter.set(value);
    this.triggerAddCardSearch();
  }

  setAddCardPowerFilter(value: ReadonlySet<number>): void {
    this.addCardPowerFilter.set(value);
    this.triggerAddCardSearch();
  }

  setAddCardToughnessFilter(value: ReadonlySet<number>): void {
    this.addCardToughnessFilter.set(value);
    this.triggerAddCardSearch();
  }

  setAddCardColorFilter(value: ColorSelection): void {
    this.addCardColorFilter.set(value);
    this.triggerAddCardSearch();
  }

  setAddCardCmcFilter(value: 'all' | number): void {
    this.addCardCmcFilter.set(value);
    this.triggerAddCardSearch();
  }

  setAddCardRarityFilter(value: ReadonlySet<string>): void {
    this.addCardRarityFilter.set(value);
    this.triggerAddCardSearch();
  }

  setAddCardEffectFilter(value: EffectSelection): void {
    this.addCardEffectFilter.set(value);
    this.triggerAddCardSearch();
  }

  setAddCardKeywordFilter(value: string): void {
    this.addCardKeywordFilter.set(value);
    this.triggerAddCardSearch();
  }

  onAddCardPrintSearchInput(value: PrintSearch): void {
    this.addCardPrintSearch.set(value);
    this.triggerAddCardSearch();
  }

  setAddCardSortMode(value: 'name' | 'cmc'): void {
    this.addCardSortMode.set(value);
    this.triggerAddCardSearch();
  }

  private triggerAddCardSearch(): void {
    if (this.addCardSearchTimer) clearTimeout(this.addCardSearchTimer);
    const query = this.addCardQuery();
    const types = this.addCardTypeFilter();
    const power = this.addCardPowerFilter();
    const toughness = this.addCardToughnessFilter();
    const creatureType = this.addCardCreatureTypeFilter();
    const colors = this.addCardColorFilter();
    const cmc = this.addCardCmcFilter();
    const rarities = this.addCardRarityFilter();
    const effect = this.addCardEffectFilter();
    const keyword = this.addCardKeywordFilter();
    const print = this.addCardPrintSearch();

    if (
      !query.trim() &&
      types.size === 0 &&
      power.size === 0 &&
      toughness.size === 0 &&
      !creatureType.trim() &&
      colors.colors.length === 0 &&
      cmc === 'all' &&
      rarities.size === 0 &&
      !effectSelectionActive(effect) &&
      keyword === 'all' &&
      !printSearchActive(print)
    ) {
      this.addCardSearchRun++;
      this.addCardBusy.set(false);
      this.addCardResults.set([]);
      this.addCardResultsPage.set(0);
      return;
    }

    this.addCardSearchTimer = setTimeout(async () => {
      const run = ++this.addCardSearchRun;
      this.addCardBusy.set(true);
      const results = await this.scryfall.searchCards(query, {
        types,
        power,
        toughness,
        creatureType: creatureType.trim() || undefined,
        colors,
        cmc: cmc === 'all' ? null : cmc,
        effectQuery: effectSelectionQuery(effect),
        keyword: keyword === 'all' ? undefined : keyword,
        rarities,
        print,
        colorIdentitySubset: this.state.deckColorIdentitySubset(),
        order: this.addCardSortMode(),
        // Das Format aus dem Bearbeiten-Feld, nicht das gespeicherte: wer es gerade umstellt,
        // sucht schon für das neue.
        format: this.state.deckFormatDraft(),
      });
      if (run !== this.addCardSearchRun) return;
      this.addCardResults.set(results);
      this.addCardResultsPage.set(0);
      this.addCardBusy.set(false);
    }, 300);
  }

  /** Ziel für die nächste per addCard()/addEdhrecCard() hinzugefügte Karte - Deck oder Maybeboard, umschaltbar über den Chip im "Karte hinzufügen"-Panel. */
  readonly addCardToMaybeboard = signal(false);

  toggleAddCardToMaybeboard(toMaybeboard: boolean): void {
    this.addCardToMaybeboard.set(toMaybeboard);
  }

  /**
   * Karte nur lokal zu pendingChanges hinzufügen. addCardToMaybeboard() gilt nur für neue Karten.
   */
  addCard(card: ScryfallCard, toMaybeboard = this.addCardToMaybeboard()): void {
    if (!this.state.canEditViewingDeck()) return;
    const key = card.name.toLowerCase();
    const currentQty =
      this.state.editedDeckCards().find((c) => c.cardName.toLowerCase() === key)?.quantity ?? 0;
    const existingInDeck = this.state
      .viewingDeckCards()
      .find((c) => c.cardName.toLowerCase() === key);

    this.state.pendingChanges.update((map) => {
      const next = new Map(map);
      next.set(key, {
        cardName: card.name,
        quantity: currentQty + 1,
        imageUrl: card.imageUrl ?? existingInDeck?.imageUrl ?? null,
        typeLine: card.typeLine ?? existingInDeck?.typeLine ?? null,
        cmc: card.cmc ?? existingInDeck?.cmc ?? 0,
        isCommander: existingInDeck?.isCommander ?? false,
      });
      return next;
    });
    if (!existingInDeck) {
      this.state.pendingMaybeboardChanges.update((map) =>
        new Map(map).set(key, toMaybeboard),
      );
    }
    // Sofort in viewingCardDetails übernehmen, damit z. B. die Partner-Prüfung auch ungespeicherte
    // Karten kennt.
    this.state.viewingCardDetails.update((map) => new Map(map).set(key, card));
    this.addCardMessage.set(this.i18n.t('deckViewer.msg.cardAdded', { name: card.name }));
    this.triggerFlash(card.name, 'add');
  }

  /** Löst den EDHREC-Kartennamen zu vollen Scryfall-Daten auf (EDHREC selbst liefert nur Name+Statistik) und staged ihn wie addCard(). */
  async addEdhrecCard(cardName: string): Promise<void> {
    this.addCardBusy.set(true);
    const found = await this.cardData.findCard(cardName);
    this.addCardBusy.set(false);
    if (!found) {
      this.addCardMessage.set(this.i18n.t('deckViewer.msg.notFoundOnScryfall', { name: cardName }));
      return;
    }
    this.addCard(found);
  }

  /**
   * Karte nach Namen ins Hauptdeck legen - für Stellen außerhalb des Hinzufügen-Panels (Combo-Finder),
   * deshalb unabhängig vom Deck/Maybeboard-Chip dort. Gibt zurück, ob es geklappt hat.
   */
  async addCardByName(cardName: string): Promise<boolean> {
    const found = await this.cardData.findCard(cardName);
    if (!found) {
      this.addCardMessage.set(this.i18n.t('deckViewer.msg.notFoundOnScryfall', { name: cardName }));
      return false;
    }
    this.addCard(found, false);
    return true;
  }

  /** Bearbeitungs-Zustand verwerfen (Wechsel in/aus dem Bearbeitungsmodus, anderes Deck). */
  reset(): void {
    this.showCommanderToggle.set(false);
    this.artworkPickerCard.set(null);
    this.artworkOptions.set([]);
    this.tagEditorCard.set(null);
    this.tagEditorNewTag.set('');
    this.commanderMarkError.set(null);
    this.tokenScanMessage.set(null);
    this.tokenScanBusy.set(false);
    this.addCardQuery.set('');
    this.addCardTypeFilter.set(new Set());
    this.addCardPowerFilter.set(new Set());
    this.addCardToughnessFilter.set(new Set());
    this.addCardCreatureTypeFilter.set('');
    this.addCardColorFilter.set(EMPTY_COLOR_SELECTION);
    this.addCardCmcFilter.set('all');
    this.addCardRarityFilter.set(new Set());
    this.addCardEffectFilter.set(EMPTY_EFFECT_SELECTION);
    this.addCardKeywordFilter.set('all');
    this.addCardPrintSearch.set(EMPTY_PRINT_SEARCH);
    this.addCardSortMode.set('name');
    this.addCardToMaybeboard.set(false);
    this.addCardResults.set([]);
    this.addCardResultsPage.set(0);
    this.addCardMessage.set('');
    this.flashState.set(null);
  }
}

/** Vergleichsschlüssel aus Datei- bzw. Kartenname: ohne Akzente, Satzzeichen und Kopie-Zusatz. */
function artFileKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/\s*(\(\d+\)|[_-]\d+)$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
