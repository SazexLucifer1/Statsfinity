import { Component, signal } from '@angular/core';

/**
 * Design-Labor (vorübergehend, 17.12.2026): Der User schaltet in der Cloudflare-Preview je Thema
 * zwischen Gestaltungsvarianten des Statistik-Tabs um (Schritt 1: alles, was für Persönlich,
 * Gruppe und Global gilt) und stellt sich seine Mischung zusammen.
 * Danach werden die gewählten Varianten fest eingebaut und das Labor wieder entfernt.
 *
 * Nur außerhalb von statsfinity.com sichtbar. Die Wahl liegt im localStorage und steht als
 * `data-dl-<thema>` am <html>-Element; die Stile stehen in src/styles/_stats-lab.scss und greifen
 * über `data-kind` an den Kästen (kpi, rank, chart, analysis, history, filter, head). Texte bewusst nur deutsch und ohne
 * i18n - das Panel sieht nur der User, und es verschwindet.
 */
interface LabTopic {
  key: string;
  title: string;
  hint: string;
  options: string[];
}

const STORAGE_KEY = 'statsfinity.designLab.stats2';

export const LAB_TOPICS: LabTopic[] = [
  {
    key: 'stlayout',
    title: 'Anordnung (Persönlich)',
    hint: 'Gilt für die eigene Seite und die Seite jedes Spielers. Die Kästen sind in Kapitel sortiert: Überblick, Decks, Gegner, Spielablauf, Karten & Farben, Match-Verlauf. V1: Unterreiter, immer nur ein Kapitel sichtbar. V2: alles auf einer Seite mit Kapitel-Überschriften und Sprungleiste. V3: Kapitel zum Aufklappen, nur der Überblick ist offen. V4: oben die wichtigsten Zahlen, darunter nach Kapiteln sortiert.',
    options: [
      'Heute',
      'V1 Unterreiter',
      'V2 Kapitel + Sprungleiste',
      'V3 Aufklappbare Kapitel',
      'V4 Dashboard oben',
    ],
  },
  {
    key: 'stcolor',
    title: 'Farben der Kästen',
    hint: 'Die Form (Kante oben, getönte Fläche, große goldene Kennzahlen) steht fest. Heute: jede Art eigene Farbe (Kennzahlen gold, Ranglisten blau, Diagramme türkis, Analysen violett, Verlauf grau). V1: alle Kästen blau. V2: Kennzahlen gold, alles andere blau. V3: je Reiter eine Farbe (Persönlich blau, Gruppe violett, Global türkis). V4: nach Art wie heute, aber gedämpft.',
    options: [
      'Heute (nach Art)',
      'V1 Eine Farbe',
      'V2 Zahlen gold, Rest blau',
      'V3 Je Reiter eine Farbe',
      'V4 Nach Art, gedämpft',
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
