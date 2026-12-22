import { Component, computed, inject, input, signal } from '@angular/core';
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
import { ScrollFade } from '../ui/scroll-fade/scroll-fade';
import { ResultStrip } from '../ui/result-strip/result-strip';

/**
 * „Bracket gegen Bracket“ (Wunsch eines Spielers, 21.12.2026), drei Einsätze:
 *  - `player` gesetzt (Persönlich bzw. Seite eines Spielers): Tabelle eigene Stufe × Gegnerstufe
 *    mit Zeile Gesamt (ohne Vergleich mit anderen, Wunsch des Users 21.12.2026).
 *  - `deckId` gesetzt (Deck-Ansicht): dasselbe für dieses Deck, ohne Vergleich.
 *  - beides leer (Statistik › Gruppe): eigene Stufe × Gegnerstufe und je Spieler gegen B1–B5.
 * Gerechnet in `bracket-matchups.ts`. Ohne ein einziges Duell zeigt der Baustein nichts.
 */
@Component({
  selector: 'app-bracket-matchups',
  imports: [NgTemplateOutlet, InfoToggle, ResultStrip, ScrollFade],
  templateUrl: './bracket-matchups.html',
  styleUrl: './bracket-matchups.scss',
})
export class BracketMatchups {
  readonly i18n = inject(I18nService);

  readonly matches = input.required<readonly Match[]>();
  readonly player = input<string | null>(null);
  readonly deckId = input<string | null>(null);
  /** Überschrift als eigener Kasten (Statistik) oder als Unterabschnitt (Deck-Ansicht). */
  readonly compact = input(false);
  /** Unterreiter des Statistik-Tabs, in dem der eigene Kasten steht (nicht bei `compact`). */
  readonly chapter = input<string | null>(null);

  /**
   * Welche Zahl die Tabellen zeigen (Wunsch des Users, 21.12.2026):
   *  - 'table': Winrate am Tisch = Siege ÷ alle Duelle (gewinnt ein Dritter, zählt es als gespielt).
   *  - 'direct': Direkter Vergleich = Siege ÷ (Siege + Niederlagen), Siege Dritter fallen heraus.
   */
  readonly metric = signal<'table' | 'direct'>('table');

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

  /** Deck: eine Zeile je Gegnerstufe mit Duellen. */
  readonly rows = computed(() => recordsByOpponentBracket(this.duels()).filter((r) => r.games > 0));

  /** Tabellen: Spalten nur für Gegnerstufen, gegen die überhaupt gespielt wurde. */
  readonly levels = computed(() => {
    const all = recordsByOpponentBracket(this.duels());
    return BRACKET_LEVELS.filter((level) => all[level - 1].games > 0);
  });

  readonly matrix = computed(() => bracketMatrix(this.duels()));
  readonly players = computed(() => playerBracketTable(this.duels()));
  readonly total = computed(() => recordsByOpponentBracket(this.duels()));

  levelName(level: number): string {
    return this.i18n.t(`deck.bracket.name${level}`);
  }

  /** Wert der Zelle in Prozent nach gewählter Rechnung, null ohne Grundlage. */
  value(r: BracketRecord | null): number | null {
    if (!r) return null;
    if (this.metric() === 'table') return r.winRate;
    const decided = r.wins + r.losses;
    return decided > 0 ? (r.wins / decided) * 100 : null;
  }

  rate(r: BracketRecord | null): string {
    const v = this.value(r);
    return v == null ? '–' : `${Math.round(v)} %`;
  }

  /** Kleine Zahl unter dem Wert: „Siege/Duelle“ bzw. „Siege:Niederlagen“. */
  detail(r: BracketRecord): string {
    return this.metric() === 'table' ? `${r.wins}/${r.games}` : `${r.wins}:${r.losses}`;
  }
}
