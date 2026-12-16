import { Component, signal } from '@angular/core';

/**
 * Design-Labor (vorübergehend, Stufe 2 des Design-Audits 16.12.2026): Der User schaltet in der
 * Cloudflare-Preview je Thema zwischen Gestaltungsvarianten um und stellt sich seine Mischung
 * zusammen. Danach werden die gewählten Varianten fest eingebaut und das Labor wieder entfernt.
 *
 * Nur außerhalb von statsfinity.com sichtbar. Die Wahl liegt im localStorage und steht als
 * `data-dl-<thema>` am <html>-Element; die Stilregeln dazu in `src/styles/_design-lab.scss`.
 * Texte bewusst nur deutsch und ohne i18n - das Panel sieht nur der User, und es verschwindet.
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
    key: 'head',
    title: 'Überschriften',
    hint: 'Abschnitte in Kästen, aufklappbare Zeilen, Feldbeschriftungen. Ab V1 auch: „Kommentare“ und „Filter“ als Kastentitel, alles linksbündig.',
    options: ['Heute', 'V1 ruhig', 'V2 Versalien', 'V3 Akzentstrich'],
  },
  {
    key: 'levels',
    title: 'Reiter-Ebenen',
    hint: 'Oberste Reiter (Statistik: Persönlich | Gruppe | Global, Suche, Profil) gegenüber Umschaltern darunter.',
    options: ['Heute', 'V1 Unterstrich', 'V2 großer Block'],
  },
  {
    key: 'buttons',
    title: 'Knöpfe',
    hint: 'Normale Knöpfe (nicht die blaue Hauptaktion) - sollen sich klar von Kästen und Filtern abheben.',
    options: ['Heute', 'V1 Umriss', 'V2 hell & flach'],
  },
  {
    key: 'disabled',
    title: 'Gesperrte Knöpfe',
    hint: 'Z. B. „Partie nachtragen“, solange keine Spieler gewählt sind.',
    options: ['Heute', 'V1 blass & grau', 'V2 gestrichelt'],
  },
  {
    key: 'cards',
    title: 'Kästen',
    hint: 'Hintergrund der Kästen - dunkler lässt Inhalt und Knöpfe stärker hervortreten.',
    options: ['Heute', 'V1 dunkler', 'V2 fest statt Glas'],
  },
];

@Component({
  selector: 'app-design-lab',
  templateUrl: './design-lab.html',
  styleUrl: './design-lab.scss',
})
export class DesignLab {
  readonly topics = LAB_TOPICS;
  readonly visible = !['statsfinity.com', 'www.statsfinity.com'].includes(location.hostname);
  readonly open = signal(false);
  readonly choice = signal<Partial<Record<string, number>>>(this.load());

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

  private load(): Partial<Record<string, number>> {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {};
    } catch {
      return {};
    }
  }
}
