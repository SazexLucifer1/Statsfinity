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

const STORAGE_KEY = 'statsfinity.designLab.stats';

export const LAB_TOPICS: LabTopic[] = [
  {
    key: 'stkind',
    title: 'Kästen nach Art unterscheiden',
    hint: 'Jeder Kasten hat eine Art mit eigener Farbe: Kennzahlen gold, Ranglisten blau, Diagramme türkis, Analysen violett, Verlauf grau. V1: Farbstreifen links. V2: Farbstreifen oben und leicht getönte Fläche. V3: keine Kästen mehr, Bereiche durch Linien getrennt.',
    options: ['Heute', 'V1 Streifen links', 'V2 Streifen oben + Tönung', 'V3 Linien statt Kästen'],
  },
  {
    key: 'sttitle',
    title: 'Kastentitel',
    hint: 'V1: kleine Zeile mit der Art über dem Titel (KENNZAHLEN, RANGLISTE …). V2: die Art als farbiges Abzeichen.',
    options: ['Heute', 'V1 Art-Zeile', 'V2 Art-Abzeichen'],
  },
  {
    key: 'stkpi',
    title: 'Kennzahlen (Übersicht, Performance)',
    hint: 'V1: große Zahlen in Gold. V2: Kacheln mit farbiger Leiste unten und getönter Fläche.',
    options: ['Heute', 'V1 Groß + Gold', 'V2 Kacheln mit Leiste'],
  },
  {
    key: 'stfilter',
    title: 'Filter',
    hint: 'V1: schlanke Leiste ohne Kasten. V2: wie V1, bleibt beim Scrollen oben stehen.',
    options: ['Heute (Kasten)', 'V1 Schlanke Leiste', 'V2 Leiste haftet oben'],
  },
  {
    key: 'stdense',
    title: 'Abstände',
    hint: 'Wie dicht die Kästen stehen.',
    options: ['Normal', 'Kompakt', 'Luftig'],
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
