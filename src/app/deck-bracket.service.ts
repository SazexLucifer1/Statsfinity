import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { DeckService } from './deck.service';
import { BracketAnalysis, analyzeBracket } from './bracket';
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

    return analyzeBracket({
      cards,
      flags: this.analysis.spellbookCardFlags(),
      combos: this.analysis.spellbookCombos(),
    });
  });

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
