import { Component, inject, input, model } from '@angular/core';
import { I18nService } from '../../i18n.service';

/** Höchster einzeln wählbarer Wert - der letzte Chip steht für "7 oder mehr". */
const MAX_STAT = 7;

/**
 * Scryfall-Glied für Stärke (`pow`) bzw. Widerstandskraft (`tou`): `(pow=1 or pow=2)`, der
 * oberste Wert als `pow>=7`. Karten mit * zählen nirgends.
 */
export function statFilterQuery(
  key: 'pow' | 'tou',
  values: ReadonlySet<number> | undefined,
): string[] {
  if (!values?.size) return [];
  const glieder = [...values]
    .sort((a, b) => a - b)
    .map((v) => (v >= MAX_STAT ? `${key}>=${MAX_STAT}` : `${key}=${v}`));
  return [glieder.length === 1 ? glieder[0] : `(${glieder.join(' or ')})`];
}

/**
 * Stärke oder Widerstandskraft als Chip-Reihe 0–7+ mit Mehrfachauswahl (keine Auswahl = alle) -
 * Wunsch des Users 01.12.2026 ("nur Stärke 1 oder 2", "Widerstand über 5" = 6 und 7+).
 * Nur für Suchen über Scryfall: die lokalen Kartendaten kennen keine Stärke.
 */
@Component({
  selector: 'app-stat-filter',
  host: {
    class: 'chip-row',
    role: 'group',
    '[attr.aria-label]': 'label()',
    '[class.stacked]': 'stacked()',
  },
  templateUrl: './stat-filter.html',
  styleUrl: './stat-filter.scss',
})
export class StatFilter {
  readonly i18n = inject(I18nService);

  readonly value = model.required<ReadonlySet<number>>();
  /**
   * Beschriftung in eigener Zeile, darunter 0–7+ gleichmäßig in einer Reihe (Wunsch des Users,
   * 09.12.2026) - sonst stehen die Chips je nach Länge des Worts verschieden weit eingerückt.
   */
  readonly stacked = input(false);
  /** Beschriftung vor den Chips, z. B. "Stärke". */
  readonly label = input.required<string>();

  readonly values: readonly number[] = [0, 1, 2, 3, 4, 5, 6, MAX_STAT];

  text(v: number): string {
    return v >= MAX_STAT ? `${v}+` : `${v}`;
  }

  toggle(v: number): void {
    const next = new Set(this.value());
    if (next.has(v)) next.delete(v);
    else next.add(v);
    this.value.set(next);
  }
}
