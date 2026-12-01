import { Component, inject, model } from '@angular/core';
import { I18nService } from '../../i18n.service';

/** Kartentypen des Filters, als Scryfall-Begriff (type:creature …). "legendary" ist ein Obertyp. */
export const TYPE_FILTER_KEYS = [
  'creature',
  'artifact',
  'enchantment',
  'land',
  'planeswalker',
  'battle',
  'instant',
  'sorcery',
  'legendary',
] as const;

/** Scryfall-Glieder: jeder gewählte Typ muss zutreffen (Artefakt + Kreatur = Artefaktkreatur). */
export function typeFilterQuery(types: ReadonlySet<string> | undefined): string[] {
  return [...(types ?? [])].map((t) => `type:${t}`);
}

/** Dieselbe Regel lokal gegen eine englische Typzeile (Cube „Nur meine Sammlung"). */
export function matchesTypeFilter(
  typeLine: string | null | undefined,
  types: ReadonlySet<string>,
): boolean {
  if (types.size === 0) return true;
  const line = (typeLine ?? '').toLowerCase();
  return [...types].every((t) => line.includes(t));
}

/**
 * Kartentyp als Chip-Reihe mit Mehrfachauswahl (keine Auswahl = alle) - Wunsch des Users
 * 01.12.2026: Verzauberungs- und Artefaktkreaturen ließen sich mit einem einzelnen Typ nicht
 * finden. Alle gewählten Typen müssen zutreffen.
 */
@Component({
  selector: 'app-type-filter',
  host: {
    class: 'chip-row',
    role: 'group',
    '[attr.aria-label]': "i18n.t('search.typeFilter.label')",
  },
  templateUrl: './type-filter.html',
  styleUrl: './type-filter.scss',
})
export class TypeFilter {
  readonly i18n = inject(I18nService);

  readonly value = model.required<ReadonlySet<string>>();

  readonly types = TYPE_FILTER_KEYS;

  toggle(type: string): void {
    const next = new Set(this.value());
    if (next.has(type)) next.delete(type);
    else next.add(type);
    this.value.set(next);
  }
}
