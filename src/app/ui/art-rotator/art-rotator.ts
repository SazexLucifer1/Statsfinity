import { Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';

/**
 * Wechselndes Artwork als Hintergrund eines Kopfes (Wunsch des Users, 21.12.2026: Kopf von
 * Sammlung und Cube auf einem Artwork, das alle paar Sekunden zufällig wechselt).
 *
 * Zwei übereinanderliegende Bilder blenden ineinander über; das nächste wird erst geladen und dann
 * eingeblendet, damit nie ein leerer Kasten aufblitzt. Mit „Bewegung reduzieren“ bleibt das erste
 * Bild stehen, in einem Hintergrund-Tab wird nicht gewechselt. Größe, Lage und Ausblend-Maske
 * bestimmt der Einsatzort über das Host-Element.
 */
@Component({
  selector: 'app-art-rotator',
  template: `
    @for (url of slots(); track $index) {
      @if (url) {
        <img [src]="url" alt="" [class.shown]="$index === active()" />
      }
    }
  `,
  styles: `
    :host {
      display: block;
      pointer-events: none;
    }
    img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      opacity: 0;
      transition: opacity 1.4s ease;
    }
    img.shown {
      opacity: 1;
    }
  `,
})
export class ArtRotator {
  /** Adressen der Bilder (am besten Scryfalls art_crop). */
  readonly images = input.required<string[]>();
  /** Abstand der Wechsel in Millisekunden. */
  readonly interval = input(7000);

  readonly slots = signal<[string | null, string | null]>([null, null]);
  readonly active = signal(0);

  private readonly still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor() {
    // Erstes Bild sofort, sobald Bilder da sind (und neu, wenn das jetzige nicht mehr dazugehört).
    effect(() => {
      const images = this.images();
      untracked(() => {
        const current = this.slots()[this.active()];
        if (current && images.includes(current)) return;
        this.slots.set([this.pick(images, null), null]);
        this.active.set(0);
      });
    });

    if (this.still) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      timer = setTimeout(() => {
        this.next();
        tick();
      }, this.interval());
    };
    tick();
    inject(DestroyRef).onDestroy(() => clearTimeout(timer));
  }

  private next(): void {
    if (document.hidden) return;
    const current = this.slots()[this.active()];
    const url = this.pick(this.images(), current);
    if (!url || url === current) return;
    const probe = new Image();
    probe.onload = () => {
      const target = 1 - this.active();
      this.slots.update((s) => {
        const copy: [string | null, string | null] = [s[0], s[1]];
        copy[target] = url;
        return copy;
      });
      this.active.set(target);
    };
    probe.src = url;
  }

  private pick(images: string[], not: string | null): string | null {
    const pool = images.length > 1 ? images.filter((i) => i !== not) : images;
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  }
}
