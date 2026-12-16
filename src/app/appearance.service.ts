import { Injectable, signal } from '@angular/core';

export type CardTheme = 'dark' | 'light';

const STORAGE_KEY = 'statsfinity.cardTheme';

/**
 * Darstellung der Kästen (Wunsch des Users, 16.12.2026): Standard ist dunkel, wer die hellen
 * Glas-Kästen von früher lieber mag, stellt im Profil „Hell“ ein. Gilt je Gerät (localStorage),
 * wie das Hintergrundbild - ohne eigene Spalte in der Datenbank. Umgesetzt über die Klasse
 * `light-cards` am <html>, die in styles.scss nur --glass-bg zurücksetzt.
 */
@Injectable({ providedIn: 'root' })
export class AppearanceService {
  readonly cardTheme = signal<CardTheme>(this.load());

  constructor() {
    this.apply();
  }

  setCardTheme(theme: CardTheme): void {
    this.cardTheme.set(theme);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Privater Modus: gilt dann nur bis zum Neuladen.
    }
    this.apply();
  }

  private apply(): void {
    document.documentElement.classList.toggle('light-cards', this.cardTheme() === 'light');
  }

  private load(): CardTheme {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  }
}
