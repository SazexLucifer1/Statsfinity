import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { DeckService } from './deck.service';
import {
  BracketAnalysis,
  FlavorSuggestion,
  analyzeBracket,
  countFlavor,
  suggestFlavorTag,
} from './bracket';
import { CardDataService } from './card-data.service';
import {
  FlavorThemeKind,
  ScryfallService,
  flavorThemeClause,
  parseFlavorTheme,
} from './scryfall.service';
import { I18nService } from './i18n.service';
import { DeckViewerState } from './deck-viewer-state.service';
import { DeckAnalysisService } from './deck-analysis.service';

/**
 * Commander-Bracket der Detailansicht: Einstufung nach den offiziellen Regeln (bracket.ts),
 * manuelle Wahl, cEDH-Markierung und Rückschreiben der Automatik.
 */
@Injectable({ providedIn: 'root' })
export class DeckBracketService {
  private readonly deckService = inject(DeckService);
  readonly i18n = inject(I18nService);
  private readonly state = inject(DeckViewerState);
  private readonly analysis = inject(DeckAnalysisService);
  private readonly scryfall = inject(ScryfallService);
  private readonly cardData = inject(CardDataService);

  /** Brackets gibt es nur im Commander - für Brawl, PDH und den Rest bleibt die Anzeige aus. */
  readonly showsBracket = computed(() => this.state.viewingDeck()?.format === 'Commander');

  /**
   * Automatische Einstufung. null solange Kartendetails laden - sonst käme verlässlich "Bracket 2"
   * heraus und würde zurückgeschrieben.
   */
  readonly bracketAnalysis = computed<BracketAnalysis | null>(() => {
    if (!this.showsBracket() || this.analysis.analysisBusy()) return null;
    if (!this.state.viewingDeck()) return null;

    const cards = this.analysis.bracketCards();
    if (cards.length === 0) return null;

    // Mit Thema erst rechnen, wenn die Treffer da sind - sonst stünde kurz B2 da und würde
    // zurückgeschrieben. Scheiterte die Abfrage, gilt das Deck ohne Thema.
    const request = this.flavorRequest();
    const result = this.flavorResult();
    let flavor = null;
    if (request) {
      if (!result || result.key !== request.key) return null;
      if (result.matched) flavor = countFlavor(request.theme, cards, result.matched);
    }

    return analyzeBracket({
      cards,
      flags: this.analysis.spellbookCardFlags(),
      combos: this.analysis.spellbookCombos(),
      flavor,
    });
  });

  /** Flavor-Thema des offenen Decks als Eingabe für das Feld (Art + Begriff). */
  readonly flavorTheme = computed(() =>
    parseFlavorTheme(this.state.viewingDeck()?.flavorTheme ?? null),
  );

  /** Das Thema setzen darf nur der Besitzer, und nur mit Migration. */
  readonly canEditFlavorTheme = computed(
    () => this.state.canEditViewingDeck() && this.deckService.flavorThemeAvailable(),
  );

  /**
   * Was gerade nachzuschlagen ist: Thema plus Nicht-Land-Namen. Der Schlüssel ändert sich nur, wenn
   * sich Thema oder Kartenliste ändern - sonst fragte jede Signal-Änderung Scryfall erneut.
   */
  private readonly flavorRequest = computed(
    () => {
      const theme = this.state.viewingDeck()?.flavorTheme;
      if (!theme || !this.showsBracket()) return null;
      const names = [
        ...new Set(
          this.analysis
            .bracketCards()
            .filter((c) => !c.isLand)
            .map((c) => c.name),
        ),
      ].sort();
      if (names.length === 0) return null;
      return { theme, names, key: `${theme}|${names.join('|')}` };
    },
    { equal: (a, b) => a?.key === b?.key },
  );

  /** Treffer zum letzten flavorRequest (Schlüssel wie BracketCard.key); matched null = Fehler. */
  private readonly flavorResult = signal<{ key: string; matched: Set<string> | null } | null>(null);

  readonly flavorLoading = computed(() => {
    const request = this.flavorRequest();
    return !!request && this.flavorResult()?.key !== request.key;
  });

  /** true = Scryfall war für das Thema nicht erreichbar. */
  readonly flavorFailed = computed(() => {
    const request = this.flavorRequest();
    const result = this.flavorResult();
    return !!request && result?.key === request.key && result.matched === null;
  });

  private readonly flavorLoad = effect(() => {
    const request = this.flavorRequest();
    if (!request) return;
    void this.scryfall.cardsMatchingTheme(request.theme, request.names).then((names) => {
      // Überholt? Dann gehört die Antwort zu einem anderen Deck oder Thema.
      if (this.flavorRequest()?.key !== request.key) return;
      const matched = names ? new Set([...names].map((n) => this.cardData.spellbookKey(n))) : null;
      this.flavorResult.set({ key: request.key, matched });
    });
  });

  /**
   * Artwork-Tags der Nicht-Länder fürs offene Deck (Nachtlauf, Teil 6). Nur für den Besitzer und
   * nur ohne gesetztes Thema - der Vorschlag soll niemandem etwas aufdrängen, der schon eins hat.
   */
  private readonly artTagRequest = computed(
    () => {
      if (!this.canEditFlavorTheme() || this.state.viewingDeck()?.flavorTheme) return null;
      if (!this.showsBracket()) return null;
      const names = [
        ...new Set(
          this.analysis
            .bracketCards()
            .filter((c) => !c.isLand)
            .map((c) => c.name),
        ),
      ].sort();
      return names.length > 0 ? { names, key: names.join('|') } : null;
    },
    { equal: (a, b) => a?.key === b?.key },
  );

  private readonly artTagResult = signal<{ key: string; tags: Map<string, string[]> } | null>(null);

  private readonly artTagLoad = effect(() => {
    const request = this.artTagRequest();
    if (!request) return;
    void this.cardData.artTags(request.names).then((tags) => {
      if (this.artTagRequest()?.key !== request.key) return;
      this.artTagResult.set({ key: request.key, tags });
    });
  });

  /**
   * Von der App gefundenes Thema (ab 80 % der Nicht-Länder), das der Besitzer mit einem Tipp
   * übernehmen kann. Zählt selbst NICHT für das Bracket (Entscheidung des Users, 19.12.2026).
   */
  readonly flavorSuggestion = computed<FlavorSuggestion | null>(() => {
    const request = this.artTagRequest();
    const result = this.artTagResult();
    if (!request || result?.key !== request.key) return null;
    return suggestFlavorTag(this.analysis.bracketCards(), result.tags);
  });

  /** Vorschlag als Artwork-Thema übernehmen. */
  acceptFlavorSuggestion(): Promise<boolean> {
    const suggestion = this.flavorSuggestion();
    return suggestion ? this.setFlavorTheme('art', suggestion.tag) : Promise.resolve(false);
  }

  readonly flavorSaving = signal(false);

  /** Flavor-Thema speichern; leerer Begriff entfernt es. */
  async setFlavorTheme(kind: FlavorThemeKind, term: string): Promise<boolean> {
    const deck = this.state.viewingDeck();
    if (!deck || !this.canEditFlavorTheme()) return false;

    const flavorTheme = flavorThemeClause(kind, term);
    if (flavorTheme === deck.flavorTheme) return true;
    this.flavorSaving.set(true);
    const ok = await this.deckService.setDeckFlavorTheme(deck.id, flavorTheme);
    this.flavorSaving.set(false);
    if (ok) this.state.viewingDeck.set({ ...deck, flavorTheme });
    return ok;
  }

  /**
   * Angezeigte Stufe: manuell schlägt automatisch; während die Rechnung läuft, der zuletzt
   * gespeicherte Wert.
   */
  readonly effectiveBracket = computed<{ level: number; source: 'manual' | 'auto' } | null>(() => {
    const deck = this.state.viewingDeck();
    if (!deck || !this.showsBracket()) return null;
    if (deck.bracket != null) return { level: deck.bracket, source: 'manual' };

    const level = this.bracketAnalysis()?.bracket ?? deck.bracketAuto;
    return level != null ? { level, source: 'auto' } : null;
  });

  /** cEDH zählt nur, solange das Deck in Bracket 5 steht - ein abgestuftes Deck ist kein cEDH. */
  readonly isCedh = computed(
    () => this.state.viewingDeck()?.isCedh === true && this.effectiveBracket()?.level === 5,
  );

  /** Den Schalter bekommt nur der Besitzer, und nur bei Bracket 5 (ohne Migration gar nicht). */
  readonly canMarkCedh = computed(
    () =>
      this.state.canEditViewingDeck() &&
      this.effectiveBracket()?.level === 5 &&
      this.deckService.cedhAvailable(),
  );

  readonly bracketSaving = signal(false);

  /** Stufe von Hand setzen (null = automatisch). Speichert sofort, wie setArchetype(). */
  async setBracket(bracket: number | null): Promise<void> {
    const deck = this.state.viewingDeck();
    if (!deck || !this.state.canEditViewingDeck()) return;

    this.bracketSaving.set(true);
    const ok = await this.deckService.setDeckBracket(deck.id, bracket);
    this.bracketSaving.set(false);
    if (ok) this.state.viewingDeck.set({ ...deck, bracket });
  }

  /** B5-Deck als cEDH markieren oder die Markierung entfernen. */
  async setCedh(isCedh: boolean): Promise<void> {
    const deck = this.state.viewingDeck();
    if (!deck || !this.state.canEditViewingDeck()) return;

    this.bracketSaving.set(true);
    const ok = await this.deckService.setDeckCedh(deck.id, isCedh);
    this.bracketSaving.set(false);
    if (ok) this.state.viewingDeck.set({ ...deck, isCedh });
  }

  /**
   * Schreibt das Automatik-Ergebnis zurück, damit Listen ein Abzeichen ohne Kartenliste zeigen
   * können. Als effect(), weil die Einstufung an mehreren unabhängig eintreffenden Quellen hängt;
   * der Vergleich mit dem gespeicherten Wert hält es bei einem Schreibvorgang je Öffnung.
   */
  private readonly autoBracketPersist = effect(() => {
    const deck = this.state.viewingDeck();
    const analysis = this.bracketAnalysis();
    if (!deck || !analysis || analysis.bracket === deck.bracketAuto) return;
    if (!this.state.canEditViewingDeck()) return;

    const level = analysis.bracket;
    void this.deckService.saveDeckAutoBracket(deck.id, level).then((ok) => {
      // Lokal nachziehen, sonst liefe der effect() bei der nächsten Änderung erneut an.
      if (ok)
        this.state.viewingDeck.update((d) =>
          d && d.id === deck.id ? { ...d, bracketAuto: level } : d,
        );
    });
  });

  /** Die fünf Stufen für das Auswahlfeld, in Anzeigereihenfolge. */
  readonly bracketOptions: readonly number[] = [1, 2, 3, 4, 5];

  /** Begründung der Einstufung ein-/ausklappen. */
  readonly showBracketWhy = signal(false);

  toggleBracketWhy(): void {
    this.showBracketWhy.update((v) => !v);
  }

  /** Beschriftung "Automatisch" samt berechneter Stufe. */
  readonly bracketAutoOptionLabel = computed(() => {
    const level = this.bracketAnalysis()?.bracket ?? this.state.viewingDeck()?.bracketAuto;
    return level == null
      ? this.i18n.t('deckView.bracketAutoOptionPending')
      : this.i18n.t('deckView.bracketAutoOption', { level: String(level) });
  });

  /** Info-Klappe zu: beim nächsten Deck stünde sonst sofort eine lange Erklärung über der Liste. */
  reset(): void {
    this.showBracketWhy.set(false);
  }
}
