import { Component, computed, effect, inject, input } from '@angular/core';
import { CardImage } from '../../card-image/card-image';
import { CardImageLookupService } from '../../card-image-lookup.service';
import { CardPreviewService } from '../../card-preview.service';

/**
 * Kleines Kartenbild zu einem Kartennamen - überall dort, wo ein Deck (Bild seines Commanders) oder
 * eine einzelne Karte nur als Name stünde (Wunsch des Users, 06.10.2026). Antippen öffnet die
 * übliche Kartenvorschau. Das Bild kommt gebündelt aus CardImageLookupService; ein schon bekanntes
 * Bild (z. B. deck_cards.image_url) lässt sich als imageUrl mitgeben und spart die Suche.
 *
 * Bei Partner-Commandern ("A + B") stehen beide Bilder nebeneinander, jedes öffnet seine Karte
 * (Design-Audit 16.12.2026: vorher nur der erste). Ausnahme size 'cover' - eine Kachel hat Platz
 * für genau ein Bild. Solange gesucht wird, hält ein
 * leerer Rahmen den Platz frei (kein Springen der Zeile); gibt es kein Bild, verschwindet er.
 */
@Component({
  selector: 'app-card-thumb',
  imports: [CardImage],
  templateUrl: './card-thumb.html',
  styleUrl: './card-thumb.scss',
  host: {
    '[class.large]': "size() === 'large'",
    '[class.cover]': "size() === 'cover'",
    '[class.hidden]': 'missing()',
    '[class.pair]': '!!partnerImage()',
  },
})
export class CardThumb {
  private readonly lookup = inject(CardImageLookupService);
  private readonly preview = inject(CardPreviewService);

  readonly name = input.required<string | null | undefined>();
  readonly imageUrl = input<string | null | undefined>(null);
  /**
   * 'small' für Textzeilen und Listen, 'large' für Ranglisten-Zeilen, 'cover' füllt die Breite
   * einer Kachel - dort öffnet ein Tipp die Kachel selbst, nicht die Kartenvorschau.
   */
  readonly size = input<'small' | 'large' | 'cover'>('small');

  /** Erster Name bei Partnern ("A + B") - Kartenname für Suche und Vorschau. */
  readonly cardName = computed(() => (this.name() ?? '').split(' + ')[0].trim());

  private readonly entry = computed(() => {
    const name = this.cardName();
    if (!name) return null;
    return this.lookup.entries().get(CardImageLookupService.key(name));
  });

  readonly image = computed(() => this.imageUrl() || this.entry()?.imageUrl || null);
  readonly backImage = computed(() => this.entry()?.backImageUrl ?? null);
  /** Gesucht und nichts gefunden (bzw. gar kein Name) - dann nimmt der Baustein keinen Platz ein. */
  readonly missing = computed(() => !this.image() && (!this.cardName() || this.entry() === null));

  /** Zweiter Name bei Partnern ("A + B"), sonst null. */
  readonly partnerName = computed(() => {
    if (this.size() === 'cover') return null;
    return (this.name() ?? '').split(' + ')[1]?.trim() || null;
  });

  private readonly partnerEntry = computed(() => {
    const name = this.partnerName();
    return name ? this.lookup.entries().get(CardImageLookupService.key(name)) : null;
  });

  readonly partnerImage = computed(() => this.partnerEntry()?.imageUrl ?? null);

  /**
   * Was die Vorschau-Kachel anzeigt: bei 'small'/'large' Scryfalls kleine Fassung (146 px breit,
   * ~14 kB) statt 'normal' (488 px, ~97 kB) - die Kachel ist höchstens 62 px breit, eine Liste mit
   * 30 Commandern lud sonst knapp 3 MB Bilder (Performance-Prüfung 21.12.2026). Die Kartenvorschau
   * beim Antippen bekommt weiter das große Bild. Eigene Bilder (Supabase) bleiben unverändert.
   */
  readonly shownImage = computed(() => this.thumbUrl(this.image()));
  readonly shownBackImage = computed(() => this.thumbUrl(this.backImage()));
  readonly shownPartnerImage = computed(() => this.thumbUrl(this.partnerImage()));

  private thumbUrl(url: string | null): string | null {
    if (!url || this.size() === 'cover') return url;
    const m =
      /^https:\/\/cards\.scryfall\.io\/(?:normal|large|png)\/(.+?)\.(?:jpg|png)(\?.*)?$/.exec(url);
    return m ? `https://cards.scryfall.io/small/${m[1]}.jpg${m[2] ?? ''}` : url;
  }

  constructor() {
    effect(() => {
      const name = this.cardName();
      if (name && !this.imageUrl()) this.lookup.request(name);
    });
    effect(() => {
      const partner = this.partnerName();
      if (partner) this.lookup.request(partner);
    });
  }

  openPartner(event: Event): void {
    event.stopPropagation();
    const img = this.partnerImage();
    const name = this.partnerName();
    if (img && name) this.preview.open(img, this.partnerEntry()?.backImageUrl ?? null, name);
  }

  open(event: Event): void {
    if (this.size() === 'cover') return;
    event.stopPropagation();
    const img = this.image();
    if (img) this.preview.open(img, this.backImage(), this.cardName());
  }
}
