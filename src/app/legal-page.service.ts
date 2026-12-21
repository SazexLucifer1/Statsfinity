import { Injectable, signal } from '@angular/core';

export type LegalPage = 'impressum' | 'datenschutz' | 'nutzungsbedingungen' | 'melden';

/**
 * Steuert das Rechtsseiten-Overlay (Impressum/Datenschutz/Nutzungsbedingungen). Bewusst kein
 * Angular-Router - die App hat aktuell keinen (Tab-Navigation läuft über NavigationService/
 * @switch, siehe app.html), ein vollständiger Router-Umbau nur für drei statische Textseiten wäre
 * ein unnötig großer, riskanter Eingriff. Stattdessen dasselbe Overlay-Muster wie
 * DeckViewerService/app-deck-detail-view: ein Signal steuert Sichtbarkeit, root-level in app.html
 * und login.html eingebunden, damit die Seiten von überall (auch abgemeldet) erreichbar sind.
 */
@Injectable({ providedIn: 'root' })
export class LegalPageService {
  readonly activePage = signal<LegalPage | null>(null);
  private closed: (() => void) | null = null;

  open(page: LegalPage): void {
    this.activePage.set(page);
  }

  /** Öffnet eine Seite und meldet sich, sobald sie wieder geschlossen ist. */
  openAndWait(page: LegalPage): Promise<void> {
    this.closed?.();
    this.open(page);
    return new Promise((resolve) => (this.closed = resolve));
  }

  close(): void {
    this.activePage.set(null);
    const closed = this.closed;
    this.closed = null;
    closed?.();
  }
}
