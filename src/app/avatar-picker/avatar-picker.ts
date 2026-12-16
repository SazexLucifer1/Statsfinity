import { Component, inject, input, output, signal } from '@angular/core';
import { ScryfallPrinting, ScryfallService } from '../scryfall.service';
import { I18nService } from '../i18n.service';
import { Icon } from '../ui/icon/icon';
import { CardThumb } from '../ui/card-thumb/card-thumb';

/**
 * Profilbild wählen (Wunsch des Users, 16.12.2026): eigenes Bild hochladen ODER das Artwork eines
 * Commanders nehmen - Name eintippen, Karte antippen, Artwork aussuchen. Gespeichert wird beim
 * Commander nur die Adresse von Scryfalls Artwork-Ausschnitt (`art_crop`) in `profiles.avatar_url`,
 * kein Upload und keine neue Spalte - Scryfall-Bilder stehen ohnehin in der CSP.
 *
 * Rein präsentational: Hochladen und Speichern macht der Aufrufer (profile-tab) über
 * `fileChosen` bzw. `artPicked`.
 */
@Component({
  selector: 'app-avatar-picker',
  imports: [Icon, CardThumb],
  templateUrl: './avatar-picker.html',
  styleUrl: './avatar-picker.scss',
})
export class AvatarPicker {
  private readonly scryfall = inject(ScryfallService);
  readonly i18n = inject(I18nService);

  readonly busy = input(false);
  readonly error = input('');
  readonly fileChosen = output<Event>();
  readonly artPicked = output<string>();
  readonly closed = output<void>();

  /** Gewählter Commander (null = noch bei der Namenssuche). */
  readonly commander = signal<string | null>(null);
  readonly query = signal('');
  readonly suggestions = signal<string[]>([]);
  readonly printings = signal<ScryfallPrinting[]>([]);
  readonly loading = signal(false);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  onSearchInput(value: string): void {
    this.query.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(async () => {
      const names = value.trim() ? await this.scryfall.autocomplete(value) : [];
      if (this.query() === value) this.suggestions.set(names.slice(0, 12));
    }, 250);
  }

  async pickCommander(name: string): Promise<void> {
    this.commander.set(name);
    this.printings.set([]);
    this.loading.set(true);
    const prints = await this.scryfall.getPrintings(name.split(' // ')[0]);
    if (this.commander() !== name) return;
    // Ein Artwork nur einmal zeigen (Foil-/Promo-Drucke desselben Bildes).
    const seen = new Set<string>();
    this.printings.set(
      prints.filter((p) => {
        const art = this.artCrop(p.imageUrl);
        if (!art || seen.has(art)) return false;
        seen.add(art);
        return true;
      }),
    );
    this.loading.set(false);
  }

  backToSearch(): void {
    this.commander.set(null);
    this.printings.set([]);
  }

  pickArt(print: ScryfallPrinting): void {
    const art = this.artCrop(print.imageUrl);
    if (art) this.artPicked.emit(art);
  }

  /** Scryfalls Artwork-Ausschnitt ohne Rahmen und Text - genau das, was im Kreis stehen soll. */
  artCrop(url: string | null | undefined): string | null {
    return url && url.includes('/normal/') ? url.replace('/normal/', '/art_crop/') : null;
  }
}
