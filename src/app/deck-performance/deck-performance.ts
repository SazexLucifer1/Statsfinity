import { BracketMatchups } from '../bracket-matchups/bracket-matchups';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { I18nService } from '../i18n.service';
import { MtgService } from '../mtg.service';
import { StatsAccessService } from '../stats-access.service';
import { DeckVersionService, VersionCardDiff, versionCardDiff } from '../deck-version.service';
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
import { Meter } from '../ui/meter/meter';
import { CardThumb } from '../ui/card-thumb/card-thumb';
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
  imports: [BracketMatchups, DeckMatchups, InfoToggle, PerformanceSummaryView, Meter, CardThumb],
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

  /** Letzte Partie je Version (ISO-Zeit) - bis dahin galt die Kartenliste dieser Version. */
  private readonly lastGameOf = computed(() => {
    const last = new Map<number | null, string>();
    for (const m of this.matches() ?? []) {
      const self = m.players.find((p) => p.deckId === this.deckId());
      if (!self) continue;
      const v = self.deckVersion ?? null;
      const prev = last.get(v);
      if (!prev || m.date > prev) last.set(v, m.date);
    }
    return last;
  });

  /** Version, deren Kartenunterschied zu heute gerade offen ist (undefined = keiner). */
  readonly diffVersion = signal<number | null | undefined>(undefined);
  readonly diffBusy = signal(false);
  /** null = Verlauf nicht lesbar. */
  readonly diff = signal<VersionCardDiff | null>(null);

  /** Ältere Versionen (nicht die aktuelle) mit Partien lassen sich mit heute vergleichen. */
  canDiff(version: number | null): boolean {
    return version !== this.versions.current() && this.lastGameOf().has(version);
  }

  async toggleDiff(version: number | null): Promise<void> {
    if (this.diffVersion() === version) {
      this.diffVersion.set(undefined);
      return;
    }
    const since = this.lastGameOf().get(version);
    if (!since) return;
    this.diffVersion.set(version);
    this.diff.set(null);
    this.diffBusy.set(true);
    const changes = await this.versions.changesSince(this.deckId(), since);
    if (this.diffVersion() !== version) return;
    this.diff.set(changes ? versionCardDiff(changes) : null);
    this.diffBusy.set(false);
  }

  versionLabel(version: number | null): string {
    return version === null
      ? this.i18n.t('deckView.performance.versionNone')
      : this.i18n.t('deckView.performance.version', { version });
  }

  constructor() {
    effect(() => {
      const id = this.deckId();
      const foreign = this.foreign();
      this.matches.set(null);
      this.diffVersion.set(undefined);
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
