import { Component, computed, inject, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { I18nService } from '../i18n.service';
import { Match } from '../models';
import {
  BRACKET_LEVELS,
  BracketRecord,
  bracketDuels,
  bracketMatrix,
  playerBracketTable,
  recordsByOpponentBracket,
} from '../bracket-matchups';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import { ResultStrip } from '../ui/result-strip/result-strip';

/**
 * „Bracket gegen Bracket“ (Wunsch eines Spielers, 21.12.2026), drei Einsätze:
 *  - `player` gesetzt (Persönlich bzw. Seite eines Spielers): Bilanz gegen B1–B5 als
 *    Ergebnis-Streifen, darunter der Schnitt aller anderen Spieler aus `compareMatches`.
 *  - `deckId` gesetzt (Deck-Ansicht): dasselbe für dieses Deck, ohne Vergleich.
 *  - beides leer (Statistik › Gruppe): eigene Stufe × Gegnerstufe und je Spieler gegen B1–B5.
 * Gerechnet in `bracket-matchups.ts`. Ohne ein einziges Duell zeigt der Baustein nichts.
 */
@Component({
  selector: 'app-bracket-matchups',
  imports: [NgTemplateOutlet, InfoToggle, ResultStrip],
  templateUrl: './bracket-matchups.html',
  styleUrl: './bracket-matchups.scss',
})
export class BracketMatchups {
  readonly i18n = inject(I18nService);

  readonly matches = input.required<readonly Match[]>();
  readonly player = input<string | null>(null);
  readonly deckId = input<string | null>(null);
  /** Nur mit `player`: Partien, aus denen der Schnitt der anderen Spieler kommt. */
  readonly compareMatches = input<readonly Match[] | null>(null);
  /** Überschrift als eigener Kasten (Statistik) oder als Unterabschnitt (Deck-Ansicht). */
  readonly compact = input(false);
  /** Unterreiter des Statistik-Tabs, in dem der eigene Kasten steht (nicht bei `compact`). */
  readonly chapter = input<string | null>(null);

  readonly mode = computed<'person' | 'deck' | 'group'>(() =>
    this.player() ? 'person' : this.deckId() ? 'deck' : 'group',
  );

  private readonly duels = computed(() => {
    const player = this.player();
    const deckId = this.deckId();
    if (player) return bracketDuels(this.matches(), (p) => p.name === player);
    if (deckId) return bracketDuels(this.matches(), (p) => p.deckId === deckId);
    return bracketDuels(this.matches());
  });

  readonly hasData = computed(() => this.duels().length > 0);

  /** Person/Deck: eine Zeile je Gegnerstufe mit Duellen. */
  readonly rows = computed(() => {
    const own = recordsByOpponentBracket(this.duels());
    const player = this.player();
    const compare = this.compareMatches();
    const others =
      player && compare
        ? recordsByOpponentBracket(bracketDuels(compare, (p) => p.name !== player))
        : null;
    return own
      .filter((r) => r.games > 0)
      .map((r) => ({ ...r, others: others?.[r.bracket - 1] ?? null }));
  });

  /** Gruppe: Spalten nur für Gegnerstufen, gegen die überhaupt gespielt wurde. */
  readonly levels = computed(() => {
    const all = recordsByOpponentBracket(this.duels());
    return BRACKET_LEVELS.filter((level) => all[level - 1].games > 0);
  });

  readonly matrix = computed(() => bracketMatrix(this.duels()));
  readonly players = computed(() => playerBracketTable(this.duels()));
  readonly total = computed(() => recordsByOpponentBracket(this.duels()));

  winLabel(): string {
    const player = this.player();
    if (player) return this.i18n.t('stats.strip.winOf', { player });
    return this.i18n.t('stats.bracketVs.deckWins');
  }

  levelName(level: number): string {
    return this.i18n.t(`deck.bracket.name${level}`);
  }

  rate(r: BracketRecord | null): string {
    return r?.winRate == null ? '–' : `${Math.round(r.winRate)} %`;
  }
}
