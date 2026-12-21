import { Component, signal } from '@angular/core';

/**
 * Design-Labor (vorübergehend, 21.12.2026): Der User schaltet in der Cloudflare-Preview je Thema
 * zwischen Gestaltungsvarianten von Sammlung und Cube-Builder um und stellt sich seine Mischung
 * zusammen. Die Varianten greifen Bausteine auf, die es schon gibt (Artwork-Kopf der
 * Deck-Ansicht, Reiter mit Unterstrich, Kante oben + Tönung und goldene Kennzahlen der Statistik,
 * Rahmen-Kacheln des Stöberns), damit beide Seiten aussehen wie der Rest der App.
 * Danach werden die gewählten Varianten fest eingebaut und das Labor wieder entfernt.
 *
 * Nur außerhalb von statsfinity.com sichtbar. Die Wahl liegt im localStorage und steht als
 * `data-dl-<thema>` am <html>-Element; die Stile stehen in src/styles/_collection-lab.scss, wo
 * nötig fragen die Vorlagen `labOption()`. Texte bewusst nur deutsch und ohne i18n - das Panel
 * sieht nur der User, und es verschwindet.
 */
interface LabTopic {
  key: string;
  group: string;
  title: string;
  hint: string;
  options: string[];
}

interface LabPreset {
  label: string;
  choice: Record<string, number>;
}

const STORAGE_KEY = 'statsfinity.designLab.collection';

export const LAB_TOPICS: LabTopic[] = [
  {
    key: 'crframe',
    group: 'Beide Seiten',
    title: 'Kästen',
    hint: 'V1: Kante oben und leicht getönte Fläche wie im Statistik-Tab - Sammlung gold, Cube türkis. V2: dasselbe, beide Seiten blau. V3: keine einzelnen Kästen, die Seite ist eine dunkle Fläche und die Bereiche sind durch Linien getrennt wie in der Deck-Ansicht.',
    options: [
      'Heute',
      'V1 Kante + Tönung (Farbe je Seite)',
      'V2 Kante + Tönung (blau)',
      'V3 Linien statt Kästen',
    ],
  },
  {
    key: 'cohead',
    group: 'Sammlung',
    title: 'Kopf',
    hint: 'V1: Kopf auf dem Artwork der wertvollsten Karte wie in der Deck-Ansicht, Name groß, Zahlen als Pillen. V2: drei große goldene Kennzahlen wie in der Statistik. V3: schmal - die Zahlen in einer Zeile, Hinzufügen und Scannen daneben. In allen Varianten liegen die Preis-Einstellungen hinter „Preise“ zum Aufklappen.',
    options: ['Heute', 'V1 Artwork-Banner', 'V2 Goldene Kennzahlen', 'V3 Schmal'],
  },
  {
    key: 'cotabs',
    group: 'Sammlung',
    title: 'Reiter Karten | Statistik',
    hint: 'V1: große Reiter mit Unterstrich wie in Deck-Ansicht, Suche und Statistik. V2: Reiter mit Symbol über die ganze Breite.',
    options: ['Heute', 'V1 Unterstrich', 'V2 Unterstrich mit Symbol'],
  },
  {
    key: 'cotools',
    group: 'Sammlung',
    title: 'Suche & Werkzeuge',
    hint: 'V1: die Leiste bleibt beim Scrollen oben stehen (solange die Filter zu sind). V2: schlank - Suche und Filter-Knopf in einer Zeile, darunter Ansicht, Sortierung und Gruppierung klein. V3: ab Desktop-Breite stehen Suche und Filter links in einer eigenen Spalte, die Karten rechts (wie die Kartensuche) - auf dem Handy wie V2.',
    options: ['Heute', 'V1 Klebt oben', 'V2 Schlank', 'V3 Filter-Spalte links (Desktop)'],
  },
  {
    key: 'cotiles',
    group: 'Sammlung',
    title: 'Kacheln',
    hint: 'V1: jede Karte in einem Rahmen mit Leiste darunter (Preis, Decks, −/+) wie die Kacheln im Stöbern. V2: Preis und Decks liegen unten auf dem Bild. V3: dichter - mehr Karten je Reihe. V4: größer - zwei Karten je Reihe auf dem Handy.',
    options: ['Heute', 'V1 Rahmen mit Leiste', 'V2 Infos auf dem Bild', 'V3 Dichter', 'V4 Größer'],
  },
  {
    key: 'cogroups',
    group: 'Sammlung',
    title: 'Gruppen (Set, Farbe, Typ …)',
    hint: 'Nur sichtbar mit Gruppierung. V1: Überschrift mit Akzentstrich, bei Sets ein Balken für „12 / 281“. V2: jede Gruppe ein eigener Kasten mit Überschrift und Balken.',
    options: ['Heute', 'V1 Akzentstrich + Balken', 'V2 Eigener Kasten je Gruppe'],
  },
  {
    key: 'cuhome',
    group: 'Cube',
    title: 'Übersicht meiner Cubes',
    hint: 'V1: Kacheln im Raster mit großer goldener Kartenzahl. V2: Zeilen mit farbiger Kante links und Kartenzahl rechts.',
    options: ['Heute', 'V1 Kacheln', 'V2 Zeilen mit Kante'],
  },
  {
    key: 'cuhead',
    group: 'Cube',
    title: 'Kopf',
    hint: 'V1: Kopf auf dem Artwork einer Karte des Cubes (zuerst eine legendäre), Name groß, Format und Zahlen als Pillen. V2: goldene Kennzahlen. V3: schmal in einer Zeile. In allen Varianten liegen Format und Kartenquelle hinter „Einstellungen“.',
    options: ['Heute', 'V1 Artwork-Banner', 'V2 Goldene Kennzahlen', 'V3 Schmal'],
  },
  {
    key: 'cutabs',
    group: 'Cube',
    title: 'Reiter',
    hint: 'V1: große Reiter mit Unterstrich wie in der Deck-Ansicht. V2: dasselbe mit Symbolen.',
    options: ['Heute', 'V1 Unterstrich', 'V2 Unterstrich mit Symbol'],
  },
  {
    key: 'cutable',
    group: 'Cube',
    title: 'Tabelle',
    hint: 'V1: jede Farbspalte ein Kasten mit farbiger Kante oben und getönter Fläche. V2: Zeilen abwechselnd hinterlegt, Kopf als farbige Pille. V3: wie V1, am Desktop ohne Wischen über die ganze Breite.',
    options: ['Heute', 'V1 Spalten als Kästen', 'V2 Zeilen-Streifen', 'V3 Kästen, volle Breite'],
  },
  {
    key: 'cuanalysis',
    group: 'Cube',
    title: 'Analyse',
    hint: 'V1: Dashboard wie im Statistik-Tab - goldene Kennzahlen oben, jedes Diagramm im eigenen Kasten, am Desktop zwei Spalten.',
    options: ['Heute', 'V1 Dashboard'],
  },
];

/** Fertige Mischungen, damit man ganze Richtungen auf einen Tipp vergleichen kann. */
export const LAB_PRESETS: LabPreset[] = [
  {
    label: 'Wie die Deck-Ansicht',
    choice: {
      crframe: 3,
      cohead: 1,
      cotabs: 1,
      cotools: 2,
      cotiles: 1,
      cogroups: 1,
      cuhome: 2,
      cuhead: 1,
      cutabs: 1,
      cutable: 1,
      cuanalysis: 1,
    },
  },
  {
    label: 'Wie die Statistik',
    choice: {
      crframe: 1,
      cohead: 2,
      cotabs: 1,
      cotools: 1,
      cotiles: 1,
      cogroups: 2,
      cuhome: 1,
      cuhead: 2,
      cutabs: 1,
      cutable: 3,
      cuanalysis: 1,
    },
  },
  {
    label: 'Schlank',
    choice: {
      crframe: 2,
      cohead: 3,
      cotabs: 2,
      cotools: 3,
      cotiles: 2,
      cogroups: 1,
      cuhome: 2,
      cuhead: 3,
      cutabs: 2,
      cutable: 2,
      cuanalysis: 1,
    },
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
  readonly presets = LAB_PRESETS;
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

  usePreset(preset: LabPreset): void {
    this.choice.set({ ...preset.choice });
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
