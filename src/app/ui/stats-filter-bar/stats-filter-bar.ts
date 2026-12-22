import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { I18nService } from '../../i18n.service';
import { DECK_FORMATS, GAME_MODES, GameMode } from '../../models';
import { StatsFilterService, StatsYear } from '../../stats-filter.service';
import { InfoToggle } from '../info-toggle/info-toggle';

/**
 * Die eine Filterleiste des Statistik-Tabs (Schritt 3b, Wunsch des Users 15.12.2026): überall
 * dieselben Felder an derselben Stelle, der Zustand liegt in StatsFilterService und gilt für alle
 * Ansichten. Darunter steht immer, was gerade gezeigt wird - sonst wundert man sich später, warum
 * die Zahlen so klein sind.
 */
@Component({
  selector: 'app-stats-filter-bar',
  imports: [FormsModule, InfoToggle],
  templateUrl: './stats-filter-bar.html',
  styleUrl: './stats-filter-bar.scss',
})
export class StatsFilterBar {
  readonly i18n = inject(I18nService);
  readonly filter = inject(StatsFilterService);

  /** Wählbare Jahre; null = diese Ansicht kennt kein Jahr (Global). */
  readonly years = input<readonly number[] | null>([]);
  /** Für normale Mitglieder gesperrte Jahre - wer sie sehen darf, sieht sie markiert. */
  readonly lockedYears = input<readonly number[]>([]);
  /** Für mein Konto gesperrte Modi: ausgegraut. */
  readonly blockedModes = input<readonly GameMode[]>([]);

  /** Name der Gruppe, wenn die Ansicht eine Gruppenauswahl mitbringt - für die Zeile am Handy. */
  readonly leadLabel = input<string | null>(null);

  /** Nur am Handy: Sind die Felder aufgeklappt? */
  readonly open = signal(false);

  readonly deckFormats = DECK_FORMATS;
  readonly gameModes = GAME_MODES;

  readonly year = computed<StatsYear>(() => this.filter.yearIn(this.years() ?? []));

  private readonly parts = computed(() => {
    const parts: string[] = [];
    if (this.years()) {
      const year = this.year();
      parts.push(year === 'Alle' ? this.i18n.t('stats.allTime') : String(year));
    }
    const format = this.filter.format();
    parts.push(format === 'Alle' ? this.i18n.t('stats.allFormats') : format);
    const mode = this.filter.mode();
    parts.push(mode === 'Alle' ? this.i18n.t('stats.allModes') : mode);
    return parts;
  });

  readonly summary = computed(() =>
    [...this.parts(), ...(this.years() ? [] : [this.i18n.t('stats.filter.noYearShort')])].join(
      ' · ',
    ),
  );

  /** Die eingeklappte Zeile am Handy. */
  readonly line = computed(() =>
    [...(this.leadLabel() ? [this.leadLabel()] : []), ...this.parts()].join(' · '),
  );

  yearLabel(year: number): string {
    return this.lockedYears().includes(year)
      ? this.i18n.t('stats.yearLockedOption', { year })
      : String(year);
  }
}
