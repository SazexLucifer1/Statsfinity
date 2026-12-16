import { Component, signal } from '@angular/core';

/**
 * Design-Labor (vorübergehend, 16.12.2026): Der User schaltet in der Cloudflare-Preview je Thema
 * zwischen Gestaltungsvarianten der Deck-Ansicht um und stellt sich seine Mischung zusammen.
 * Danach werden die gewählten Varianten fest eingebaut und das Labor wieder entfernt.
 *
 * Nur außerhalb von statsfinity.com sichtbar. Die Wahl liegt im localStorage, steht als
 * `data-dl-<thema>` am <html>-Element (für reine Stilfragen) und als Signal `designLabChoice`
 * (für die Deck-Ansicht, die je Variante anderen Inhalt zeigt). Texte bewusst nur deutsch und ohne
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
    key: 'dvlayout',
    title: 'Deck-Ansicht: Aufbau',
    hint: 'V1: jeder Bereich ein eigener Kasten mit Titel, feste Reihenfolge, Sprungleiste oben. V2: Reiter Karten | Analyse | Statistik | Primer (Steckbrief mit neuem Kopf als Knopf im Kopf). V3: wie V1, am Desktop Analyse links und Karten rechts.',
    options: ['Heute', 'V1 Abschnitte', 'V2 Reiter', 'V3 Zwei Spalten'],
  },
  {
    key: 'dvorder',
    title: 'Reihenfolge (V1/V3)',
    hint: 'Was nach dem Kopf zuerst kommt.',
    options: ['Karten zuerst', 'Analyse zuerst', 'Statistik zuerst'],
  },
  {
    key: 'dvhead',
    title: 'Deck-Kopf',
    hint: 'V1: Commander-Bild links, daneben Name, Format, Bracket und die wichtigsten Zahlen. V2: dasselbe auf dem Artwork des Commanders als Banner.',
    options: ['Heute', 'V1 Bild + Steckbrief', 'V2 Artwork-Banner'],
  },
  {
    key: 'dvcharts',
    title: 'Analyse-Grafiken',
    hint: 'V1: zusätzlich Effekt-Profil (Netz), Kurve mit Kreaturen-Anteil und Farbbedarf gegen Farbquellen.',
    options: ['Heute', 'V1 Mehr Grafiken'],
  },
  {
    key: 'dvcheck',
    title: 'Deck-Check',
    hint: 'V1: je Kategorie eine Zeile mit Skala (helles Feld = Spanne, Strich = Ziel, Punkt = dein Deck), Erklärungen zum Aufklappen statt als Text.',
    options: ['Heute', 'V1 Kompakt mit Skala'],
  },
  {
    key: 'dvsep',
    title: 'Abgrenzung der Bereiche (V1–V3)',
    hint: 'Wie sich die Bereiche voneinander absetzen.',
    options: ['Kästen', 'Linien + große Titel', 'Farbiger Rand links'],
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
