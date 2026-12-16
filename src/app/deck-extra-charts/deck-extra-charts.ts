import { Component, computed, inject } from '@angular/core';
import { DeckViewerService } from '../deck-viewer.service';
import { BarChart, BarChartDatum } from '../ui/bar-chart/bar-chart';
import { RadarChart, RadarChartDatum } from '../ui/radar-chart/radar-chart';
import { SplitBar, SplitSegment } from '../ui/split-bar/split-bar';
import { Meter } from '../ui/meter/meter';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';

/** Farbe je Kartentyp im Anteilsbalken - die Legende darunter nennt Name und Zahl. */
const TYPE_COLORS = [
  '#5b8fe0',
  '#b8862a',
  '#4fb38a',
  '#c0605a',
  '#9a7ad6',
  '#d98fb5',
  '#7fb6c9',
  '#8a8a8a',
];

const PIP_COLORS: Record<string, string> = {
  W: 'var(--pip-w)',
  U: 'var(--pip-u)',
  B: 'var(--pip-b)',
  R: 'var(--pip-r)',
  G: 'var(--pip-g)',
};

/**
 * Zusätzliche Grafiken der Deck-Analyse (Design-Labor, 16.12.2026: Wunsch des Users nach mehr
 * Grafiken für die Statistik eines Decks). Rechnet nur aus dem, was die Analyse ohnehin geladen
 * hat - keine eigene Abfrage. Texte bewusst ohne i18n, solange es eine Labor-Variante ist.
 */
@Component({
  selector: 'app-deck-extra-charts',
  imports: [BarChart, RadarChart, SplitBar, Meter, ManaSymbol],
  templateUrl: './deck-extra-charts.html',
  styleUrl: './deck-extra-charts.scss',
})
export class DeckExtraCharts {
  readonly viewer = inject(DeckViewerService);

  private readonly cards = computed(() =>
    this.viewer.state.viewingDeckCards().filter((c) => !c.isMaybeboard && !c.isToken),
  );

  /** Wirkungs-Kategorien als Netz - die ersten acht mit Zahl, mehr Achsen liest niemand. */
  readonly effectRadar = computed<RadarChartDatum[]>(() => {
    const stats = this.viewer.effects.displayedEffectStats() ?? [];
    return stats
      .filter((s) => s.count != null)
      .slice(0, 8)
      .map((s) => ({ label: this.viewer.i18n.t(s.labelKey), value: s.count ?? 0 }));
  });

  /** Je Manawert: alle Nicht-Länder, davon Kreaturen. */
  readonly creatureCurve = computed<BarChartDatum[]>(() => {
    const buckets = [0, 1, 2, 3, 4, 5, 6, 7].map((cmc) => ({
      label: cmc === 7 ? '7+' : `${cmc}`,
      value: 0,
      total: 0,
    }));
    for (const c of this.cards()) {
      const type = c.typeLine ?? '';
      if (/\bLand\b/.test(type) && !/\/\//.test(type)) continue;
      const b = buckets[Math.min(7, Math.max(0, Math.floor(c.cmc)))];
      b.total += c.quantity;
      if (/\bCreature\b/.test(type)) b.value += c.quantity;
    }
    return buckets;
  });

  /** Anteil jeder Farbe an den Manasymbolen der Kosten und an den farbigen Quellen. */
  readonly colorBalance = computed(() => {
    const pips = this.viewer.analysis.pipDistribution();
    const sources = this.viewer.analysis.manaSourceDistribution().filter((s) => s.color !== 'C');
    const pipSum = pips.reduce((a, p) => a + p.count, 0);
    const srcSum = sources.reduce((a, s) => a + s.count, 0);
    return pips
      .filter((p) => p.count > 0)
      .map((p) => {
        const src = sources.find((s) => s.color === p.color)?.count ?? 0;
        return {
          color: p.color,
          label: p.label,
          fill: PIP_COLORS[p.color],
          need: pipSum ? Math.round((p.count / pipSum) * 100) : 0,
          have: srcSum ? Math.round((src / srcSum) * 100) : 0,
        };
      });
  });

  readonly typeShares = computed<SplitSegment[]>(() =>
    this.viewer.analysis
      .typeBreakdown()
      .filter((t) => t.count > 0)
      .map((t, i) => ({
        label: t.label,
        value: t.count,
        color: TYPE_COLORS[i % TYPE_COLORS.length],
      })),
  );

  /** Die acht teuersten Karten (Preis wie an der Karte). */
  readonly priciest = computed<BarChartDatum[]>(() => {
    const seen = new Set<string>();
    const rows: BarChartDatum[] = [];
    for (const c of this.cards()) {
      if (seen.has(c.cardName)) continue;
      seen.add(c.cardName);
      const price = this.viewer.analysis.displayedCardPrice(c);
      if (price != null && price > 0)
        rows.push({ label: c.cardName, value: Math.round(price * 100) / 100 });
    }
    return rows.sort((a, b) => b.value - a.value).slice(0, 8);
  });
}
