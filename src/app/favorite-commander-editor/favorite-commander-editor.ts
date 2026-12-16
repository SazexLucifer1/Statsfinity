import { Component, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ScryfallPrinting, ScryfallService } from '../scryfall.service';
import { I18nService } from '../i18n.service';
import { Icon } from '../ui/icon/icon';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { FavoriteCommanderArt, FavoriteCommanderArtMap } from '../profile.service';

/**
 * Such-/Auswahl-UI für eine Lieblingscommander-Liste (max. 3) - rein präsentational, die
 * Persistierung entscheidet der Aufrufer über onAdd/onRemove/onArt. Wird sowohl für den eigenen
 * Account (profiles.favorite_commanders, siehe profile-tab.ts) als auch für ein NPC-Profil
 * (players.favorite_commanders) verwendet.
 *
 * Seit 16.12.2026 (Rückmeldung des Users: "durcheinander, man erkennt nicht, welcher Name zu was
 * gehört, beim Auswählen keine Bilder, Artwork nicht änderbar") als Kacheln mit Kartenbild: die
 * gewählten Commander oben mit eigenem Artwork-Knopf, die Suchvorschläge als Bilder-Raster.
 * Ohne onArt (NPC-Profile, fehlende Migration) gibt es keinen Artwork-Knopf.
 */
@Component({
  selector: 'app-favorite-commander-editor',
  imports: [FormsModule, Icon, CardThumb],
  templateUrl: './favorite-commander-editor.html',
  styleUrl: './favorite-commander-editor.scss',
})
export class FavoriteCommanderEditor {
  private readonly scryfall = inject(ScryfallService);
  readonly i18n = inject(I18nService);

  readonly favorites = input<string[]>([]);
  readonly maxCount = input(3);
  readonly busy = input(false);
  readonly onAdd = input<(name: string) => void>(() => {});
  readonly onRemove = input<(name: string) => void>(() => {});
  readonly art = input<FavoriteCommanderArtMap>({});
  readonly onArt = input<((name: string, art: FavoriteCommanderArt | null) => void) | null>(null);

  readonly query = signal('');
  readonly suggestions = signal<string[]>([]);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  /** Commander, dessen Artwork gerade gewählt wird (null = Auswahl zu). */
  readonly artFor = signal<string | null>(null);
  readonly printings = signal<ScryfallPrinting[]>([]);
  readonly printingsLoading = signal(false);

  onSearchInput(value: string): void {
    this.query.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(async () => {
      const names = value.trim() ? await this.scryfall.autocomplete(value) : [];
      // Schon gewählte Commander nicht noch einmal anbieten.
      this.suggestions.set(names.filter((n) => !this.favorites().includes(n)).slice(0, 12));
    }, 250);
  }

  add(name: string): void {
    if (this.busy()) return;
    this.onAdd()(name);
    this.query.set('');
    this.suggestions.set([]);
  }

  remove(name: string): void {
    if (this.artFor() === name) this.artFor.set(null);
    this.onRemove()(name);
  }

  async toggleArt(name: string): Promise<void> {
    if (this.artFor() === name) {
      this.artFor.set(null);
      return;
    }
    this.artFor.set(name);
    this.printings.set([]);
    this.printingsLoading.set(true);
    const prints = await this.scryfall.getPrintings(name.split(' // ')[0]);
    if (this.artFor() !== name) return;
    // Gleiche Bilder (z. B. Foil-/Promo-Varianten desselben Artworks) nur einmal zeigen.
    const seen = new Set<string>();
    this.printings.set(
      prints.filter((p) => {
        const key = p.imageUrl ?? p.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    );
    this.printingsLoading.set(false);
  }

  pickArt(name: string, print: ScryfallPrinting | null): void {
    const handler = this.onArt();
    if (!handler) return;
    handler(
      name,
      print?.imageUrl
        ? { imageUrl: print.imageUrl, backImageUrl: print.backImageUrl ?? null }
        : null,
    );
    this.artFor.set(null);
  }

  /** Kleines Vorschaubild (Scryfall "small" statt "normal") für das Druck-Raster - spart viel Datenvolumen. */
  smallImage(url: string | null): string | null {
    return url ? url.replace('/normal/', '/small/') : null;
  }

  readonly emptySlots = () =>
    Array.from({ length: Math.max(0, this.maxCount() - this.favorites().length) });
}
