import { Component, signal } from '@angular/core';

/**
 * Design-Labor (vorübergehend, 21.12.2026): Der User schaltet in der Cloudflare-Preview je Thema
 * zwischen Gestaltungsvarianten um. Sammlung und Cube sind entschieden und fest eingebaut
 * (src/styles/_collection-cube.scss), offen ist nur noch die Bilder-Ansicht des Cubes.
 * Danach wird die gewählte Variante fest eingebaut und das Labor wieder entfernt.
 *
 * Nur außerhalb von statsfinity.com sichtbar. Die Wahl liegt im localStorage und steht als
 * `data-dl-<thema>` am <html>-Element; die Stile stehen in src/styles/_collection-lab.scss.
 * Texte bewusst nur deutsch und ohne i18n - das Panel sieht nur der User, und es verschwindet.
 */
interface LabTopic {
  key: string;
  group: string;
  title: string;
  hint: string;
  options: string[];
}

const STORAGE_KEY = 'statsfinity.designLab.collection';

export const LAB_TOPICS: LabTopic[] = [
  {
    key: 'cuimages',
    group: 'Cube',
    title: 'Bilder-Ansicht',
    hint: 'Cube öffnen › Karten › Bilder. V1: größer - zwei Karten je Reihe auf dem Handy. V2: jede Karte im Rahmen mit Name und Anzahl darunter, Kante in der Farbe ihrer Spalte. V3: gestapelt in Farbspalten wie die Tabelle - die Karten liegen übereinander und zeigen nur die Namenszeile (wie bei CubeCobra), am Desktop über die volle Breite. V4: jede Farbe ein eigener Kasten mit Kante in ihrer Farbe.',
    options: [
      'Heute',
      'V1 Größer',
      'V2 Rahmen mit Namensleiste',
      'V3 Gestapelt in Farbspalten',
      'V4 Farben als Kästen',
    ],
  },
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

  /** Überschrift einer Gruppe nur vor ihrem ersten Thema. */
  groupStart(index: number): boolean {
    return index === 0 || this.topics[index - 1].group !== this.topics[index].group;
  }

  summary(): string {
    return this.topics
      .map((t) => `${t.group} › ${t.title}: ${t.options[this.choice()[t.key] ?? 0]}`)
      .join('\n');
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
