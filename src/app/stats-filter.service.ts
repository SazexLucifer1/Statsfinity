import { Injectable, computed, inject, signal } from '@angular/core';
import { DeckFormat, GameMode } from './models';
import { MtgService } from './mtg.service';
import { isYearReleased, statYearOf } from './stat-years';

export type StatsYear = number | 'Alle';
export type StatsFormat = DeckFormat | 'Alle';
export type StatsMode = GameMode | 'Alle';

/** Startformat: Deck-Ranglisten in Gruppe und Global sind nur innerhalb eines Formats vergleichbar. */
export const DEFAULT_STATS_FORMAT: StatsFormat = 'Commander';

/**
 * Eine Filterauswahl für den ganzen Statistik-Tab (Schritt 3b der Statistik-Konsolidierung,
 * Wunsch des Users 15.12.2026): Jahr, Format und Spielmodus gelten in Persönlich, Mit Freunden,
 * Gruppe und Global gleich und bleiben beim Wechsel zwischen den Ansichten stehen - sonst
 * vergleicht man still zwei Zahlen aus verschiedenen Jahren. Angezeigt von ui/stats-filter-bar.
 */
@Injectable({ providedIn: 'root' })
export class StatsFilterService {
  private readonly mtg = inject(MtgService);

  /** null = Startjahr (defaultYear, wandert mit dem Jahresabschluss und der Freigabe). */
  private readonly chosenYear = signal<StatsYear | null>(null);
  readonly format = signal<StatsFormat>(DEFAULT_STATS_FORMAT);
  readonly mode = signal<StatsMode>('Alle');

  /** Laufendes Statistik-Jahr der aktiven Gruppe (nach dem Jahresabschluss schon das nächste). */
  readonly currentYear = computed(() => statYearOf(new Date().toISOString(), this.mtg.statYears()));

  /**
   * Startjahr: das neueste freigegebene Statistik-Jahr bis zum laufenden (Wunsch des Users,
   * 21.12.2026). Nach dem Jahresabschluss ist das laufende Jahr meist noch gesperrt - als Start
   * zeigte es dann leere Ranglisten bzw. Verwaltern Zahlen, die sonst niemand sieht. Ist kein Jahr
   * freigegeben, bleibt es beim laufenden.
   */
  readonly defaultYear = computed(() => {
    const years = this.mtg.statYears();
    const current = this.currentYear();
    if (years.size === 0) return current;
    const oldest = Math.min(...years.keys());
    for (let y = current; y >= oldest; y--) {
      if (isYearReleased(y, years)) return y;
    }
    return current;
  });

  readonly year = computed<StatsYear>(() => this.chosenYear() ?? this.defaultYear());

  readonly isDefault = computed(
    () =>
      this.chosenYear() === null &&
      this.format() === DEFAULT_STATS_FORMAT &&
      this.mode() === 'Alle',
  );

  setYear(year: StatsYear): void {
    this.chosenYear.set(year === this.defaultYear() ? null : year);
  }

  reset(): void {
    this.chosenYear.set(null);
    this.format.set(DEFAULT_STATS_FORMAT);
    this.mode.set('Alle');
  }

  /**
   * Jahr für eine Ansicht mit diesen wählbaren Jahren: Steht das gewählte dort nicht zur Auswahl
   * (etwa ein gesperrtes Jahr auf der Seite eines anderen Spielers), gilt dort „Alle Zeiten“ -
   * die Auswahl selbst bleibt für die übrigen Ansichten stehen.
   */
  yearIn(years: readonly number[]): StatsYear {
    const year = this.year();
    return year === 'Alle' || years.includes(year) ? year : 'Alle';
  }

  /** Format-Filter: Partien ohne Format (Spezialevent) zählen unter jedem Format (wie bisher). */
  matchesFormat(format: string | null): boolean {
    const chosen = this.format();
    return chosen === 'Alle' || format === chosen || format === null;
  }

  matchesMode(mode: GameMode): boolean {
    const chosen = this.mode();
    return chosen === 'Alle' || mode === chosen;
  }
}
