import { Component, signal } from '@angular/core';

/**
 * Design-Labor (vorübergehend, 17.12.2026): Der User schaltet in der Cloudflare-Preview je Thema
 * zwischen Gestaltungsvarianten des Profil-Kopfs (Lieblingsfarben) um und stellt sich seine Mischung zusammen.
 * Danach werden die gewählten Varianten fest eingebaut und das Labor wieder entfernt.
 *
 * Nur außerhalb von statsfinity.com sichtbar. Die Wahl liegt im localStorage, steht als
 * `data-dl-<thema>` am <html>-Element (für reine Stilfragen) und als Signal `designLabChoice`
 * (für den Profil-Kopf, der je Variante anderen Inhalt zeigt). Texte bewusst nur deutsch und ohne
 * i18n - das Panel sieht nur der User, und es verschwindet.
 */
interface LabTopic {
  key: string;
  title: string;
  hint: string;
  options: string[];
}

const STORAGE_KEY = 'statsfinity.designLab';

export const LAB_TOPICS: LabTopic[] = [
  {
    key: 'phstyle',
    title: 'Profil-Kopf: Farbstil',
    hint: 'Wie deine Lieblingsfarben den Kopf färben. Rahmen: Rand des Kastens und Ring ums Bild im Farbverlauf. Schimmer: weiche Lichtflecken im Hintergrund. Banner: Streifen oben, das Bild sitzt halb darauf. Ring: Ring ums Bild in Farbsegmenten.',
    options: ['Heute (nur Symbole)', 'Rahmen', 'Schimmer', 'Banner', 'Ring'],
  },
  {
    key: 'phbadge',
    title: 'Farben unter dem Namen',
    hint: 'Nur die Manasymbole oder ein Abzeichen mit dem Namen der Kombination (Izzet, Esper, …).',
    options: ['Symbole', 'Abzeichen mit Namen'],
  },
  {
    key: 'phheads',
    title: 'Überschriften im Kopf',
    hint: 'Der Strich vor „Meine Gruppen“ und „Meine Lieblingscommander“.',
    options: ['Blau wie überall', 'In deinen Farben'],
  },
  {
    key: 'phtest',
    title: 'Farben zum Ausprobieren',
    hint: 'Überschreibt deine gespeicherten Lieblingsfarben nur hier im Labor - so geht es auch, bevor das SQL-Skript gelaufen ist.',
    options: ['Meine', 'Blau + Rot', 'Weiß + Blau + Schwarz', 'Grün', 'Alle fünf'],
  },
];

/** Testfarben je Option von "phtest" (0 = die gespeicherten). */
export const LAB_TEST_COLORS: (string[] | null)[] = [
  null,
  ['U', 'R'],
  ['W', 'U', 'B'],
  ['G'],
  ['W', 'U', 'B', 'R', 'G'],
];

function loadChoice(): Partial<Record<string, number>> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

const LAB_VISIBLE = !['statsfinity.com', 'www.statsfinity.com'].includes(location.hostname);

/** Die Wahl im Labor - außerhalb der Preview immer leer, also überall "Heute". */
export const designLabChoice = signal<Partial<Record<string, number>>>(
  LAB_VISIBLE ? loadChoice() : {},
);

/** Gewählte Variante eines Themas (0 = Heute). */
export function labOption(key: string): number {
  return designLabChoice()[key] ?? 0;
}

@Component({
  selector: 'app-design-lab',
  templateUrl: './design-lab.html',
  styleUrl: './design-lab.scss',
})
export class DesignLab {
  readonly topics = LAB_TOPICS;
  readonly visible = LAB_VISIBLE;
  readonly open = signal(false);
  readonly choice = designLabChoice;

  constructor() {
    if (this.visible) this.apply();
  }

  pick(key: string, index: number): void {
    this.choice.update((c) => ({ ...c, [key]: index }));
    this.apply();
  }

  reset(): void {
    this.choice.set({});
    this.apply();
  }

  summary(): string {
    return this.topics.map((t) => `${t.title}: ${t.options[this.choice()[t.key] ?? 0]}`).join('\n');
  }

  private apply(): void {
    const root = document.documentElement;
    for (const t of this.topics) {
      const v = this.choice()[t.key] ?? 0;
      if (v) root.setAttribute(`data-dl-${t.key}`, String(v));
      else root.removeAttribute(`data-dl-${t.key}`);
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.choice()));
    } catch {
      // Privater Modus: gilt dann nur bis zum Neuladen.
    }
  }
}
