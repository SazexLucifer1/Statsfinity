import { Injectable, computed, inject, signal } from '@angular/core';
import { DeckPdfService, PdfSourceCard } from './deck-pdf.service';

/** Eine Bearbeitung eines Decks, deren neue Karten gedruckt werden sollen. */
export interface PrintBasketEntry {
  deckId: string;
  deckName: string;
  /** Zeitstempel der Bearbeitung (DeckChangeGroup.changedAt) - zusammen mit deckId der Schlüssel. */
  changedAt: string;
  cards: PdfSourceCard[];
}

const STORAGE_KEY = 'statsfinity.printBasket';

/**
 * Druckliste (Wunsch des Users, 21.12.2026): Wer mehrere Decks umbaut und je Deck nur ein, zwei
 * neue Karten hat, legt die Bearbeitungen aus dem Verlauf hier ab und druckt alles als EIN PDF -
 * statt je Deck ein halb leeres Blatt. Nur auf dem Gerät (localStorage), keine Tabelle: Die Liste
 * lebt nur bis zum Drucken.
 */
@Injectable({ providedIn: 'root' })
export class PrintBasketService {
  private readonly pdf = inject(DeckPdfService);

  readonly entries = signal<PrintBasketEntry[]>(this.read());

  readonly cardCount = computed(() =>
    this.entries().reduce((sum, e) => sum + e.cards.reduce((s, c) => s + c.quantity, 0), 0),
  );

  has(deckId: string, changedAt: string): boolean {
    return this.entries().some((e) => e.deckId === deckId && e.changedAt === changedAt);
  }

  add(entry: PrintBasketEntry): void {
    this.set([
      ...this.entries().filter(
        (e) => !(e.deckId === entry.deckId && e.changedAt === entry.changedAt),
      ),
      entry,
    ]);
  }

  remove(deckId: string, changedAt: string): void {
    this.set(this.entries().filter((e) => !(e.deckId === deckId && e.changedAt === changedAt)));
  }

  clear(): void {
    this.set([]);
  }

  /**
   * Öffnet den normalen PDF-Dialog mit allen Karten der Liste. Dieselbe Karte aus mehreren Decks
   * wird zu einem Eintrag zusammengezählt (der Dialog führt Karten nach Namen), das Bild des
   * ersten Decks gilt. Ohne deckId: Artworks je Exemplar werden hier nicht ins Deck gespeichert.
   */
  openPdf(title: string): void {
    const merged = new Map<string, PdfSourceCard>();
    for (const entry of this.entries()) {
      for (const card of entry.cards) {
        const key = card.cardName.toLowerCase();
        const existing = merged.get(key);
        if (existing) existing.quantity += card.quantity;
        else merged.set(key, { ...card });
      }
    }
    if (merged.size === 0) return;
    this.pdf.open(title, [...merged.values()]);
    // Jedes Deck braucht seine eigene Karte - Sol Ring aus zwei Decks also zweimal drucken.
    this.pdf.setCopiesMode('all');
  }

  private set(list: PrintBasketEntry[]): void {
    this.entries.set(list);
    try {
      if (list.length === 0) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch {
      // Speicher voll oder gesperrt (privates Fenster) - dann gilt die Liste nur bis zum Neuladen.
    }
  }

  private read(): PrintBasketEntry[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
}
