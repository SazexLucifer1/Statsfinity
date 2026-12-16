import { Component, inject, input, model, output } from '@angular/core';
import { I18nService } from '../../i18n.service';
import { Icon } from '../icon/icon';

/**
 * Filter einer Kartensuche bzw. Kartenliste hinter einem Knopf (Aufräumen 09.12.2026): Der Knopf
 * nennt die Zahl der aktiven Filter, aufgeklappt stehen die Filter in beschrifteten, durch Linien
 * getrennten Gruppen (ab md zwei Spalten), unten "Zurücksetzen" und "Fertig". Vorher standen alle
 * Filter offen untereinander und erschlugen jede Suche.
 *
 * Benutzung:
 *   <app-filter-panel [count]="aktiveFilter()" (reset)="filterZuruecksetzen()">
 *     <div filter-side>… z. B. Sortierung, steht rechts neben dem Knopf …</div>
 *     <div class="filter-group">
 *       <span class="filter-group-label">Kartentyp</span>
 *       <app-type-filter … />
 *     </div>
 *   </app-filter-panel>
 *
 * Die Gruppen-Klassen stehen global in styles.scss - projizierter Inhalt trägt das Stil-Attribut
 * der umgebenden Komponente, die Regeln hier griffen dort nicht.
 */
@Component({
  selector: 'app-filter-panel',
  imports: [Icon],
  host: { '[class.single-column]': 'singleColumn()' },
  templateUrl: './filter-panel.html',
  styleUrl: './filter-panel.scss',
})
export class FilterPanel {
  readonly i18n = inject(I18nService);

  /** Wie viele Filter gerade greifen - steht als Zahl am Knopf, 0 = keine Zahl. */
  readonly count = input(0);
  /** Aufgeklappt? Standard zu. */
  readonly open = model(false);
  readonly reset = output<void>();
  /** Gruppen immer untereinander, auch ab md - für schmale Seitenspalten (Suche-Tab am Desktop). */
  readonly singleColumn = input(false);
  /**
   * Immer offen, ohne Knopf und ohne "Fertig" (Suche › Decks, Wunsch des Users 16.12.2026: dort
   * gibt es nur drei Filter, das Auf- und Zuklappen war ein Schritt zu viel). Inhalt mit
   * filter-side entfällt dann - er gehört in eine eigene Gruppe.
   */
  readonly alwaysOpen = input(false);
}
