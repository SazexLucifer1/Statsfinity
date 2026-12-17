import { Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { PublicCardSearch } from '../public-card-search/public-card-search';
import { PreconBrowser } from '../precon-browser/precon-browser';
import { PublicDeckBrowser } from '../public-deck-browser/public-deck-browser';
import { PublicCubeBrowser } from '../public-cube-browser/public-cube-browser';
import { I18nService } from '../i18n.service';
import { NavigationService } from '../navigation.service';

/**
 * "Suche"-Tab zwischen Match und Stats - ohne Account nutzbar (Fan-Content-Policy). Umschalter
 * zwischen Kartensuche (mit Filtern), Precon-Browser (MTGJSON) und
 * öffentlichem Deck-Browser (andere Nutzer, nicht-private Decks - siehe public-deck.service.ts und
 * sql/public-deck-browse-2026-08-26.sql) sowie öffentlichen Cubes (public-cube-browser/).
 */
@Component({
  selector: 'app-search-tab',
  imports: [PublicCardSearch, PreconBrowser, PublicDeckBrowser, PublicCubeBrowser],
  templateUrl: './search-tab.html',
  styleUrl: './search-tab.scss',
})
export class SearchTab {
  readonly i18n = inject(I18nService);
  private readonly navigation = inject(NavigationService);
  readonly subView = signal<'cards' | 'precons' | 'decks' | 'cubes'>('cards');

  constructor() {
    // Unterreiter als Schritt im Verlauf - ein Deck im Stöbern braucht beim Zurückholen „Decks“.
    this.navigation.registerPlace<'precons' | 'decks' | 'cubes'>(
      'searchView',
      {
        tab: 'search',
        value: () => {
          const v = this.subView();
          return v === 'cards' ? null : v;
        },
        restore: (v) => this.subView.set(v ?? 'cards'),
      },
      inject(DestroyRef),
    );
    // Ein aufgerufener Deck-Link (QR-Code eines Steckbriefs) landet in diesem Tab - aber der
    // Deck-Browser, der ihn auswertet, hängt am Unter-Reiter "Decks". Ohne diesen Sprung stünde
    // man auf der Kartensuche und das gescannte Deck öffnete sich nie.
    effect(() => {
      if (this.navigation.pendingPublicDeckId()) this.subView.set('decks');
    });
  }
}
