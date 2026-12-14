import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { I18nService } from '../i18n.service';
import { MtgService } from '../mtg.service';
import { StatsAccessService } from '../stats-access.service';
import { DeckVersionService } from '../deck-version.service';
import { Match } from '../models';
import {
  compareLatestVersions,
  deckVersionStats,
  performanceSummary,
  pickDeck,
  winConditionStats,
} from '../match-insights';
import { DeckMatchups } from '../deck-matchups/deck-matchups';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import {
  PerformanceSummaryView,
  formatAverage,
  formatRate,
  gameCount,
} from '../ui/performance-summary/performance-summary';

/**
 * Performance eines Decks in der Deck-Ansicht: Kennzahlen, Siegarten und Versionen aus allen
 * gespeicherten Partien mit diesem Deck, darunter die Gegnerdecks (deck-matchups/). Lädt die
 * Partien einmal und reicht sie an deck-matchups weiter. Zugeklappt eine Zeile - die Deck-Ansicht
 * ist lang genug. Gerechnet wird in match-insights.ts; Ursachen behauptet hier nichts.
 */
@Component({
  selector: 'app-deck-performance',
  imports: [DeckMatchups, InfoToggle, PerformanceSummaryView],
  templateUrl: './deck-performance.html',
  styleUrl: './deck-performance.scss',
})
export class DeckPerformance {
  readonly i18n = inject(I18nService);
  private readonly mtg = inject(MtgService);
  private readonly statsAccess = inject(StatsAccessService);
  readonly versions = inject(DeckVersionService);

  readonly deckId = input.required<string>();
  readonly deckName = input('');
  /** Fremdes Deck: nur Partien aus freigegebenen Jahren und Modi (stats-access.ts, R2). */
  readonly foreign = input(false);

  /** Partien mit diesem Deck (ohne Turnierspiele, die nicht in die Statistik zählen). */
  readonly matches = signal<readonly Match[] | null>(null);
  readonly expanded = signal(false);

  readonly summary = computed(() => {
    const matches = this.matches();
    return matches ? performanceSummary(matches, pickDeck(this.deckId())) : null;
  });
  readonly winConditions = computed(() => {
    const matches = this.matches();
    return matches ? winConditionStats(matches, pickDeck(this.deckId())) : null;
  });
  readonly versionStats = computed(() => {
    const matches = this.matches();
    return matches ? deckVersionStats(matches, this.deckId()) : [];
  });
  /** Versionen erst zeigen, wenn es mehr als eine Gruppe gibt - eine einzige wäre nur die Gesamtzeile. */
  readonly showVersions = computed(() => this.versionStats().length > 1);
  readonly comparison = computed(() => compareLatestVersions(this.versionStats()));

  constructor() {
    effect(() => {
      const id = this.deckId();
      const foreign = this.foreign();
      this.matches.set(null);
      Promise.all([this.mtg.loadMatchesForDeck(id), this.statsAccess.ready()]).then(([matches]) => {
        if (this.deckId() !== id) return;
        const counted = matches.filter((m) => m.countsInGeneralStats !== false);
        this.matches.set(foreign ? this.statsAccess.forOthers(counted) : counted);
      });
    });
  }

  rate(value: number | null): string {
    return formatRate(value, this.i18n.lang());
  }

  games(count: number): string {
    return gameCount(count, this.i18n);
  }

  /** "Ø Platz 2,3" - nur, wenn es eingetragene Plätze gibt. */
  placement(value: number | null): string | null {
    if (value === null) return null;
    return this.i18n.t('stats.performance.placementShort', {
      value: formatAverage(value, this.i18n.lang()),
    });
  }

  compareText(): string | null {
    const c = this.comparison();
    if (!c) return null;
    const key =
      c.direction === 'higher'
        ? 'deckView.performance.compareHigher'
        : c.direction === 'lower'
          ? 'deckView.performance.compareLower'
          : 'deckView.performance.compareEqual';
    return this.i18n.t(key, { newer: c.newer.version ?? '', older: c.older.version ?? '' });
  }
}
