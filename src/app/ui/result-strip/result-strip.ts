import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../i18n.service';

/**
 * Bilanz gegen jemanden als ein Streifen (Wunsch des Users, 17.12.2026): links blau die eigenen
 * Siege, in der Mitte grau Partien, die ein Dritter gewann, rechts rot die Siege des Gegners - mit
 * den beiden Zahlen außen. Kompakter als ui/split-bar (dort mit Legende je Balken), deshalb für
 * Listen mit vielen Zeilen; die Legende steht einmal über der Liste (`.result-strip-legend`).
 */
@Component({
  selector: 'app-result-strip',
  templateUrl: './result-strip.html',
  styleUrl: './result-strip.scss',
  host: { '[attr.aria-label]': 'label()', role: 'img' },
})
export class ResultStrip {
  private readonly i18n = inject(I18nService);

  readonly wins = input.required<number>();
  readonly losses = input.required<number>();
  readonly games = input.required<number>();

  readonly others = computed(() => Math.max(0, this.games() - this.wins() - this.losses()));
  readonly label = computed(() =>
    this.i18n.t('stats.strip.aria', {
      wins: this.wins(),
      others: this.others(),
      losses: this.losses(),
    }),
  );

  share(value: number): number {
    const games = this.games();
    return games <= 0 ? 0 : (value / games) * 100;
  }
}
