import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { I18nService } from '../i18n.service';
import { DeckService } from '../deck.service';
import { Match } from '../models';
import { didWin } from '../match-insights';
import { countsForPlayers } from '../match-utils';
import { colorLabel } from '../color-combo-names';
import { COLORLESS, COLOR_AXES } from '../color-filter-match';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';
import { Meter } from '../ui/meter/meter';

/**
 * Winrate je Farbe (Wunsch des Users, 17.12.2026), in Persönlich und Gruppe unter den
 * Lieblingsfarben: Eine Partie zählt für jede Farbe des gespielten Decks, Farblos nur bei farblosen
 * Decks. Ohne `player` zählt jeder Spieler der Partie mit seinem Deck (Gruppe). Partien ohne
 * verknüpftes Deck fehlen - die Farbidentität kommt aus decks.color_identity.
 */
@Component({
  selector: 'app-color-win-rates',
  imports: [DecimalPipe, ManaSymbol, Meter],
  templateUrl: './color-win-rates.html',
  styleUrl: './color-win-rates.scss',
})
export class ColorWinRates {
  readonly i18n = inject(I18nService);
  private readonly deckService = inject(DeckService);

  readonly matches = input.required<readonly Match[]>();
  /** Gesetzt = nur die Decks dieser Person; leer = alle Spieler. */
  readonly player = input<string | null>(null);

  private readonly deckColors = signal<ReadonlyMap<string, string[]>>(new Map());

  private readonly entries = computed(() => {
    const player = this.player();
    const result: { deckId: string; won: boolean }[] = [];
    for (const m of this.matches()) {
      if (!countsForPlayers(m)) continue;
      for (const p of m.players) {
        if (!p.deckId || (player && p.name !== player)) continue;
        result.push({ deckId: p.deckId, won: didWin(m, p.name) });
      }
    }
    return result;
  });

  constructor() {
    effect(() => {
      const ids = [...new Set(this.entries().map((e) => e.deckId))];
      const known = untracked(() => this.deckColors());
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length === 0) return;
      void this.deckService.getColorIdentities(missing).then((loaded) => {
        const next = new Map(this.deckColors());
        for (const [id, c] of loaded) next.set(id, c);
        this.deckColors.set(next);
      });
    });
  }

  readonly rows = computed(() => {
    const colors = this.deckColors();
    const stats = new Map<string, { games: number; wins: number }>();
    for (const { deckId, won } of this.entries()) {
      const identity = colors.get(deckId);
      if (!identity) continue;
      for (const c of identity.length === 0 ? [COLORLESS] : identity) {
        const entry = stats.get(c) ?? { games: 0, wins: 0 };
        entry.games++;
        if (won) entry.wins++;
        stats.set(c, entry);
      }
    }
    return COLOR_AXES.filter((c) => stats.has(c)).map((color) => {
      const s = stats.get(color)!;
      return {
        color,
        label: colorLabel(this.i18n, color),
        ...s,
        winRate: (s.wins / s.games) * 100,
      };
    });
  });
}
