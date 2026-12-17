import { Component, computed, inject, input, signal } from '@angular/core';
import { DeckService } from '../deck.service';
import { DeckViewerService } from '../deck-viewer.service';
import { Meter } from '../ui/meter/meter';
import { NgTemplateOutlet } from '@angular/common';
import { Match } from '../models';
import { I18nService } from '../i18n.service';
import {
  commanderMatchups,
  deckPerformance,
  overallSummary,
  performanceSummary,
  pickPlayer,
  winConditionStats,
} from '../match-insights';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import {
  PerformanceSummaryView,
  formatAverage,
  formatRate,
  gameCount,
} from '../ui/performance-summary/performance-summary';

/**
 * "Performance" im Statistik-Tab: Kennzahlen, Siegarten, Decks und - mit gewähltem Spieler - die
 * Bilanz gegen gegnerische Commander. Bekommt dieselben gefilterten Partien wie die Spiel-Analysen
 * (match-insights/); gerechnet wird in match-insights.ts, ausschließlich aus gespeicherten Daten.
 * Decks und Matchups sind zweizeilige Listen (.stat-list in styles.scss), keine Spaltentabellen.
 */
@Component({
  selector: 'app-performance-stats',
  imports: [CardThumb, InfoToggle, PerformanceSummaryView, Meter, NgTemplateOutlet],
  templateUrl: './performance-stats.html',
  styleUrl: './performance-stats.scss',
})
export class PerformanceStats {
  readonly i18n = inject(I18nService);
  private readonly deckService = inject(DeckService);
  private readonly deckViewer = inject(DeckViewerService);

  readonly matches = input.required<readonly Match[]>();
  /** Gewählter Spieler aus "Spieler-Details", null = ganze Gruppe. */
  readonly player = input<string | null>(null);
  /**
   * Welcher Teil: alles in einer Karte, nur die Kennzahlen oder nur die Listen (Decks, Commander
   * ohne Deck, Matchups) - die persönliche Statistik zeigt beide an verschiedenen Stellen.
   */
  readonly part = input<'all' | 'summary' | 'lists'>('all');
  readonly showCommanders = signal(false);
  /**
   * Decks als Kacheln mit Commander-Bild über die ganze Breite, Antippen öffnet das Deck
   * (Persönlich, Wunsch des Users 17.12.2026); Gegen Commander öffnet dort das Deck des Gegners.
   */
  readonly tiles = input(false);

  readonly PREVIEW = 5;
  readonly expanded = signal(true);
  readonly showAllDecks = signal(false);
  readonly showAllMatchups = signal(false);

  readonly overall = computed(() => overallSummary(this.matches()));
  readonly playerSummary = computed(() => {
    const player = this.player();
    return player ? performanceSummary(this.matches(), pickPlayer(player)) : null;
  });
  readonly winConditions = computed(() => {
    const player = this.player();
    return winConditionStats(this.matches(), player ? pickPlayer(player) : undefined);
  });

  private readonly allDecks = computed(() => deckPerformance(this.matches(), this.player()));
  /**
   * Nur echte Decks; Partien ohne verknüpftes Deck stehen getrennt nach Commander und zugeklappt
   * darunter (Wunsch des Users, 21.10.2026 - wer seine Decks pflegt, sah sonst alles doppelt).
   */
  readonly decks = computed(() => this.allDecks().filter((d) => d.deckId !== null));
  readonly commandersWithoutDeck = computed(() => this.allDecks().filter((d) => d.deckId === null));
  readonly visibleDecks = computed(() =>
    this.showAllDecks() ? this.decks() : this.decks().slice(0, this.PREVIEW),
  );

  readonly matchups = computed(() => {
    const player = this.player();
    return player ? commanderMatchups(this.matches(), pickPlayer(player)) : [];
  });
  readonly visibleMatchups = computed(() =>
    this.showAllMatchups() ? this.matchups() : this.matchups().slice(0, this.PREVIEW),
  );

  async openDeck(deckId: string | null): Promise<void> {
    if (!deckId) return;
    const deck = await this.deckService.getDeckById(deckId);
    if (deck) await this.deckViewer.open(deck);
  }

  rate(value: number | null): string {
    return formatRate(value, this.i18n.lang());
  }

  games(count: number): string {
    return gameCount(count, this.i18n);
  }

  /** "Ø Platz 2,3" - nur, wenn es eingetragene Plätze gibt; sonst fehlt der Teil ganz. */
  placement(value: number | null): string | null {
    if (value === null) return null;
    return this.i18n.t('stats.performance.placementShort', {
      value: formatAverage(value, this.i18n.lang()),
    });
  }
}
