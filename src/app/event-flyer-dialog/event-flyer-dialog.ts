import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CardDataService } from '../card-data.service';
import { I18nService } from '../i18n.service';
import { MtgService } from '../mtg.service';
import {
  FlyerBilder,
  FlyerCommander,
  FlyerTexte,
  flyerAlsPdf,
  ladeFlyerBilder,
  ladeFlyerQr,
  zeichneFlyer,
} from '../event-flyer-canvas';
import { RegelTexte, zeichneRegeln } from '../event-rules-canvas';

/** Eingaben des Formulars - im localStorage gemerkt, damit man sie nicht jedes Mal neu tippt. */
interface FlyerEinstellungen {
  year: number;
  players: number;
  boosters: number;
  price: number;
  restBoosters: number;
  restPrice: number;
  sponsor: string;
  paypal: string;
}

const SPEICHER = 'statsfinity.eventFlyer';
const STANDARD: FlyerEinstellungen = {
  year: new Date().getFullYear(),
  players: 12,
  boosters: 3,
  price: 35,
  restBoosters: 12,
  restPrice: 145,
  sponsor: 'Michi',
  paypal: '',
};

/**
 * Flyer zum Jahresabschluss-Draft als A4-PDF, nur für Developer (Einstieg am Jahresquiz-Kasten
 * im Statistik-Tab). Das Canvas ist die Ansicht (event-flyer-canvas.ts), das PDF enthält genau
 * diese Pixel. Oben stehen Kartenbilder von Commandern der Gruppe, ohne jede Beschriftung (der
 * Flyer hängt vor dem Jahresquiz aus).
 */
@Component({
  selector: 'app-event-flyer-dialog',
  imports: [FormsModule],
  templateUrl: './event-flyer-dialog.html',
  styleUrl: './event-flyer-dialog.scss',
})
export class EventFlyerDialog {
  private readonly mtg = inject(MtgService);
  private readonly cardData = inject(CardDataService);
  readonly i18n = inject(I18nService);
  readonly closed = output<void>();

  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('canvas');

  readonly settings = signal<FlyerEinstellungen>(this.laden());
  readonly busy = signal(true);
  /** Welche Seite gerade zu sehen ist und heruntergeladen wird: Spenden-Flyer oder Draft-Regeln. */
  readonly page = signal<'flyer' | 'rules'>('flyer');

  private commanders = signal<FlyerCommander[]>([]);
  private bilder = signal<FlyerBilder>(new Map());
  private qr = signal<HTMLImageElement | null>(null);
  private zeichnung = 0;

  /** Die fünf meistgespielten Commander im gewählten Jahr - nur die Namen, nichts dazu. */
  private readonly topCommanders = computed(() => {
    const year = this.settings().year;
    const zaehler = new Map<string, number>();
    for (const m of this.mtg.history()) {
      if (new Date(m.date).getFullYear() !== year) continue;
      for (const p of m.players) {
        for (const name of [p.commander, p.partnerCommander]) {
          const n = name?.trim();
          if (n) zaehler.set(n, (zaehler.get(n) ?? 0) + 1);
        }
      }
    }
    return [...zaehler.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([name]) => name);
  });

  constructor() {
    // Commander-Daten und Bilder nur neu laden, wenn sich die Liste ändert (also das Jahr).
    effect(() => {
      const top = this.topCommanders();
      void this.ladeCommander(top);
    });
    effect(() => {
      const link = this.settings().paypal.trim();
      void ladeFlyerQr(/^https?:\/\//i.test(link) ? link : null).then((img) => this.qr.set(img));
    });
    effect(() => {
      const canvas = this.canvasRef()?.nativeElement;
      if (!canvas) return;
      const nr = ++this.zeichnung;
      if (this.page() === 'rules') {
        this.busy.set(true);
        void zeichneRegeln(canvas, this.regelTexte(this.settings())).then(() => {
          if (nr === this.zeichnung) this.busy.set(false);
        });
        return;
      }
      const texte = this.texte(this.settings());
      const daten = { texte, commanders: this.commanders(), qrUrl: null };
      const bilder = this.bilder();
      const qr = this.qr();
      void zeichneFlyer(canvas, daten, bilder, qr).then(() => {
        if (nr === this.zeichnung) this.busy.set(false);
      });
    });
  }

  update<K extends keyof FlyerEinstellungen>(key: K, value: FlyerEinstellungen[K]): void {
    const next = { ...this.settings(), [key]: value };
    this.settings.set(next);
    try {
      localStorage.setItem(SPEICHER, JSON.stringify(next));
    } catch {
      // Privater Modus: dann eben nicht gemerkt.
    }
  }

  num(value: unknown, fallback: number): number {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  }

  async download(): Promise<void> {
    const canvas = this.canvasRef()?.nativeElement;
    if (!canvas) return;
    const blob = await flyerAlsPdf(canvas);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const name = this.page() === 'rules' ? 'commander-draft-regeln' : 'commander-draft';
    link.download = `${name}-${this.settings().year}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Safari braucht die Adresse noch, während der Download anläuft.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  private async ladeCommander(top: string[]): Promise<void> {
    this.busy.set(true);
    const karten = top.length ? await this.cardData.findCardsBulk(top) : new Map();
    const liste: FlyerCommander[] = top.map((name) => {
      const karte = karten.get(name.toLowerCase());
      return { name, imageUrl: karte?.imageUrl ?? null, colors: karte?.colorIdentity ?? [] };
    });
    this.bilder.set(await ladeFlyerBilder(liste));
    this.commanders.set(liste);
  }

  private texte(s: FlyerEinstellungen): FlyerTexte {
    const t = (key: string, vars?: Record<string, string | number>) => this.i18n.t(key, vars);
    const sponsor = s.sponsor.trim() || STANDARD.sponsor;
    return {
      kicker: t('quiz.flyer.kicker', { year: s.year }),
      headline: t('quiz.flyer.headline'),
      subtitle: t('quiz.flyer.subtitle', { players: s.players, boosters: s.boosters }),
      free: t('quiz.flyer.free'),
      freeText: t('quiz.flyer.freeText'),
      witzKarten: [
        {
          name: t('quiz.flyer.card1.name'),
          typ: t('quiz.flyer.card1.type'),
          regel: t('quiz.flyer.card1.rules', { price: s.price, boosters: s.boosters }),
          flavor: t('quiz.flyer.card1.flavor'),
          wert: `${s.price} €`,
        },
        {
          name: t('quiz.flyer.card2.name', { name: sponsor }),
          typ: t('quiz.flyer.card2.type'),
          regel: t('quiz.flyer.card2.rules', { name: sponsor, n: s.restBoosters }),
          flavor: t('quiz.flyer.card2.flavor'),
          wert: `${s.restPrice} €`,
        },
        {
          name: t('quiz.flyer.card3.name'),
          typ: t('quiz.flyer.card3.type'),
          regel: t('quiz.flyer.card3.rules'),
          flavor: t('quiz.flyer.card3.flavor'),
          wert: t('quiz.flyer.card3.value'),
        },
      ],
      qrPlaceholder: t('quiz.flyer.qrPlaceholder'),
      howTitle: t('quiz.flyer.how'),
      steps: [1, 2, 3].map((i) => ({
        title: t(`quiz.flyer.step${i}.title`),
        text: t(`quiz.flyer.step${i}.text`, { price: s.price }),
      })),
      thanks: t('quiz.flyer.thanks'),
      footer: `Statsfinity · ${location.host}`,
    };
  }

  private regelTexte(s: FlyerEinstellungen): RegelTexte {
    const t = (key: string, vars?: Record<string, string | number>) => this.i18n.t(key, vars);
    const schritte = (teil: string) =>
      [1, 2, 3, 4].map((i) => ({
        title: t(`quiz.rules.${teil}${i}.title`),
        text: t(`quiz.rules.${teil}${i}.text`, { boosters: s.boosters }),
      }));
    return {
      kicker: t('quiz.rules.kicker', { year: s.year }),
      headline: t('quiz.rules.headline'),
      subtitle: t('quiz.rules.subtitle'),
      packs: [1, 2, 3].map((i) => t(`quiz.rules.pack${i}`)),
      draftTitle: t('quiz.rules.draftTitle'),
      draftSteps: schritte('draft'),
      deckTitle: t('quiz.rules.deckTitle'),
      deckSteps: schritte('deck'),
      bonusTitle: t('quiz.rules.bonusTitle'),
      karten: [1, 2, 3].map((i) => ({
        name: t(`quiz.rules.card${i}.name`),
        typ: t(`quiz.rules.card${i}.type`),
        regel: t(`quiz.rules.card${i}.rules`),
        flavor: t(`quiz.rules.card${i}.flavor`),
      })),
      tipsTitle: t('quiz.rules.tipsTitle'),
      tips: [1, 2, 3, 4].map((i) => t(`quiz.rules.tip${i}`)),
      footer: `${t('quiz.rules.footer')} · Statsfinity`,
    };
  }

  private laden(): FlyerEinstellungen {
    try {
      const raw = localStorage.getItem(SPEICHER);
      if (raw) return { ...STANDARD, ...(JSON.parse(raw) as Partial<FlyerEinstellungen>) };
    } catch {
      // kaputter Eintrag: Standard
    }
    return { ...STANDARD };
  }
}
