import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { ResultStrip } from '../ui/result-strip/result-strip';
import { DeckService } from '../deck.service';
import { DeckViewerService } from '../deck-viewer.service';
import { MtgService } from '../mtg.service';
import { AuthService } from '../auth.service';
import { Meter } from '../ui/meter/meter';
import { NgTemplateOutlet } from '@angular/common';
import { Match } from '../models';
import { I18nService } from '../i18n.service';
import {
  commanderMatchups,
  deckPerformance,
  expectedWinRate,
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
  imports: [CardThumb, InfoToggle, PerformanceSummaryView, Meter, NgTemplateOutlet, ResultStrip],
  templateUrl: './performance-stats.html',
  styleUrl: './performance-stats.scss',
})
export class PerformanceStats {
  readonly i18n = inject(I18nService);
  private readonly deckService = inject(DeckService);
  private readonly deckViewer = inject(DeckViewerService);
  private readonly mtg = inject(MtgService);
  private readonly auth = inject(AuthService);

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

  /** Sortierung der Deck-Kacheln (Wunsch des Users, 17.12.2026). */
  readonly deckSort = signal<'games' | 'rate' | 'name' | 'created'>('games');
  readonly deckSorts = ['games', 'rate', 'name', 'created'] as const;
  private readonly createdAt = signal<ReadonlyMap<string, string>>(new Map());
  private readonly requestedCreatedAt = new Set<string>();

  /**
   * Geliehene Decks (gehören nicht der angezeigten Person) erkennbar machen und ausblenden können
   * (Wunsch des Users, 17.12.2026). Besitzer aus der Datenbank, nicht aus den Partien - „Alle
   * Gruppen“ liefert dort nicht überall einen.
   */
  private readonly owners = signal<ReadonlyMap<string, { userId: string | null; playerId: string | null }>>(new Map());
  private readonly requestedOwners = new Set<string>();
  readonly hideBorrowed = signal(false);

  /** Deck-ID → Name des Besitzers (oder '' wenn unbekannt), nur für geliehene Decks. */
  readonly borrowed = computed(() => {
    const player = this.player();
    const result = new Map<string, string>();
    if (!player) return result;
    const isMe = player === this.mtg.myPlayerName();
    const myUser = isMe ? (this.auth.currentUser()?.id ?? null) : (this.mtg.playerUserIds()[player] ?? null);
    const myPlayer = this.mtg.playerIdFor(player);
    for (const [deckId, o] of this.owners()) {
      const mine = o.userId ? o.userId === myUser : o.playerId ? o.playerId === myPlayer : true;
      if (!mine) result.set(deckId, this.mtg.deckOwnerName(o.userId ?? undefined, o.playerId ?? undefined) ?? '');
    }
    return result;
  });

  readonly sortedDecks = computed(() => {
    const borrowed = this.borrowed();
    const decks = this.hideBorrowed()
      ? this.decks().filter((d) => !d.deckId || !borrowed.has(d.deckId))
      : [...this.decks()];
    const created = this.createdAt();
    switch (this.deckSort()) {
      case 'rate':
        return decks.sort(
          (a, b) => (b.summary.winRate ?? -1) - (a.summary.winRate ?? -1) || b.summary.games - a.summary.games,
        );
      case 'name':
        return decks.sort((a, b) => a.label.localeCompare(b.label));
      case 'created':
        return decks.sort((a, b) =>
          (created.get(b.deckId ?? '') ?? '').localeCompare(created.get(a.deckId ?? '') ?? ''),
        );
      default:
        return decks;
    }
  });

  constructor() {
    effect(() => {
      if (!this.tiles() || !this.player()) return;
      const missing = this.decks()
        .map((d) => d.deckId)
        .filter((id): id is string => !!id && !this.requestedOwners.has(id));
      if (missing.length === 0) return;
      for (const id of missing) this.requestedOwners.add(id);
      void this.deckService.getOwners(missing).then((found) => {
        this.owners.update((current) => new Map([...current, ...found]));
      });
    });

    // Anlagedatum erst laden, wenn danach sortiert wird.
    effect(() => {
      if (this.deckSort() !== 'created') return;
      const missing = this.decks()
        .map((d) => d.deckId)
        .filter((id): id is string => !!id && !this.requestedCreatedAt.has(id));
      if (missing.length === 0) return;
      for (const id of missing) this.requestedCreatedAt.add(id);
      void this.deckService.getCreatedAt(missing).then((found) => {
        this.createdAt.update((current) => new Map([...current, ...found]));
      });
    });
  }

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

  /** Rechnerischer Schnitt am Tisch - Vergleichswert zur Winrate der Person. */
  readonly expected = computed(() => expectedWinRate(this.matches(), this.player()));

  /** Eigene Winrate über alle Partien - Vergleichswert für „Gegen Commander“. */
  readonly myRate = computed(() => this.playerSummary()?.winRate ?? null);

  /** Abstand der Winrate gegen diesen Commander zum eigenen Schnitt, in Prozentpunkten. */
  rateDelta(winRate: number | null): number | null {
    const mine = this.myRate();
    return mine === null || winRate === null ? null : Math.round(winRate - mine);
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
