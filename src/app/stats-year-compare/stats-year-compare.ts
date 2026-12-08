import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { I18nService } from '../i18n.service';
import { Match } from '../models';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import {
  CHAMPION_MIN_GAMES,
  StatYears,
  YearRecord,
  matchesOfStatYear,
  yearChampion,
  yearRecords,
  yearSummary,
} from '../stat-years';

interface CompareRow {
  name: string;
  a: YearRecord | null;
  b: YearRecord | null;
}

/**
 * Zwei Statistik-Jahre nebeneinander (Wunsch des Users, 08.12.2026): Kennzahlen der Gruppe und
 * Winrate je Spieler. Wählbar sind nur Jahre, die man sehen darf (gesperrte nur mit dem Recht
 * "stats.visibility" bzw. als Developer) - das entscheidet der Statistik-Tab über `years`.
 * Modus und Format filtert der Statistik-Tab vorher, das Jahr nicht.
 */
@Component({
  selector: 'app-stats-year-compare',
  imports: [FormsModule, DecimalPipe, InfoToggle],
  templateUrl: './stats-year-compare.html',
  styleUrl: './stats-year-compare.scss',
})
export class StatsYearCompare {
  readonly i18n = inject(I18nService);
  /** Partien nach Modus und Format, aber über alle Jahre. */
  readonly matches = input.required<readonly Match[]>();
  /** Wählbare Jahre, neuestes zuerst. */
  readonly years = input.required<readonly number[]>();
  readonly statYears = input.required<StatYears>();
  readonly lockedYears = input<readonly number[]>([]);

  readonly expanded = signal(false);
  readonly yearA = signal<number | null>(null);
  readonly yearB = signal<number | null>(null);
  readonly minGames = CHAMPION_MIN_GAMES;

  /** Vorauswahl: Vorjahr gegen das neueste Jahr; ungültige Auswahl zurücksetzen. */
  private readonly defaults = effect(() => {
    const years = this.years();
    untracked(() => {
      if (this.yearB() === null || !years.includes(this.yearB()!)) this.yearB.set(years[0] ?? null);
      if (this.yearA() === null || !years.includes(this.yearA()!)) {
        this.yearA.set(years[1] ?? years[0] ?? null);
      }
    });
  });

  private ofYear(year: number | null): Match[] {
    return year === null ? [] : matchesOfStatYear(this.matches(), year, this.statYears());
  }

  readonly summaryA = computed(() => yearSummary(this.ofYear(this.yearA())));
  readonly summaryB = computed(() => yearSummary(this.ofYear(this.yearB())));
  readonly championA = computed(() =>
    this.yearA() === null ? null : yearChampion(this.matches(), this.yearA()!, this.statYears()),
  );
  readonly championB = computed(() =>
    this.yearB() === null ? null : yearChampion(this.matches(), this.yearB()!, this.statYears()),
  );

  /** Spieler beider Jahre, nach Winrate im zweiten Jahr (dann im ersten). */
  readonly rows = computed<CompareRow[]>(() => {
    const a = new Map(yearRecords(this.ofYear(this.yearA())).map((r) => [r.name, r]));
    const b = new Map(yearRecords(this.ofYear(this.yearB())).map((r) => [r.name, r]));
    const names = new Set([...a.keys(), ...b.keys()]);
    return [...names]
      .map((name) => ({ name, a: a.get(name) ?? null, b: b.get(name) ?? null }))
      .sort(
        (x, y) =>
          (y.b?.winRate ?? -1) - (x.b?.winRate ?? -1) ||
          (y.a?.winRate ?? -1) - (x.a?.winRate ?? -1) ||
          x.name.localeCompare(y.name),
      );
  });

  isLocked(year: number | null): boolean {
    return year !== null && this.lockedYears().includes(year);
  }

  yearLabel(year: number): string {
    return this.isLocked(year) ? this.i18n.t('stats.yearLockedOption', { year }) : String(year);
  }

  /** Veränderung der Winrate in Prozentpunkten, null wenn ein Jahr fehlt. */
  delta(row: CompareRow): number | null {
    return row.a && row.b ? Math.round(row.b.winRate - row.a.winRate) : null;
  }
}
