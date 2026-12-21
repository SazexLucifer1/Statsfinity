import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { I18nService } from '../i18n.service';
import { LEGAL_INFO, LEGAL_STAND } from '../legal-info';
import { LegalPageService } from '../legal-page.service';

/** Art des gemeldeten Inhalts im Meldeformular. */
const REPORT_KINDS = [
  'Kommentar',
  'Deck (Name, Beschreibung, Primer)',
  'Cube',
  'Profil (Name oder Profilbild)',
  'Hochgeladenes Bild',
  'Gruppe oder Turnier',
  'Sonstiges',
] as const;

@Component({
  selector: 'app-legal-page-view',
  imports: [NgTemplateOutlet],
  templateUrl: './legal-page-view.html',
  styleUrl: './legal-page-view.scss',
})
export class LegalPageView {
  readonly i18n = inject(I18nService);
  readonly legal = inject(LegalPageService);

  readonly info = LEGAL_INFO;
  readonly stand = LEGAL_STAND;
  readonly reportKinds = REPORT_KINDS;

  // --- Meldeformular (Art. 16 DSA) ---
  // Bewusst ohne eigene Tabelle: Das Formular baut eine E-Mail an die Kontaktadresse. So geht es
  // auch ohne Konto und ohne Datenbank-Migration, und die Meldung liegt dort, wo auch die
  // Antwort an den Meldenden herausgeht.
  readonly reportKind = signal<string>(REPORT_KINDS[0]);
  readonly reportWhere = signal('');
  readonly reportWhy = signal('');
  readonly reportName = signal('');
  readonly reportEmail = signal('');
  readonly reportGoodFaith = signal(false);

  readonly reportReady = computed(
    () =>
      !!this.info.email &&
      this.reportWhere().trim().length > 0 &&
      this.reportWhy().trim().length > 0 &&
      this.reportGoodFaith(),
  );

  readonly reportMailto = computed(() => {
    const body = [
      `Art des Inhalts: ${this.reportKind()}`,
      '',
      'Wo genau steht der Inhalt?',
      this.reportWhere().trim(),
      '',
      'Warum ist der Inhalt rechtswidrig bzw. verstößt gegen die Nutzungsbedingungen?',
      this.reportWhy().trim(),
      '',
      `Name: ${this.reportName().trim() || '-'}`,
      `E-Mail: ${this.reportEmail().trim() || '-'}`,
      '',
      'Ich bin in gutem Glauben davon überzeugt, dass die Angaben in dieser Meldung richtig und vollständig sind.',
    ].join('\n');
    return (
      `mailto:${this.info.email}` +
      `?subject=${encodeURIComponent('Statsfinity: Meldung eines Inhalts')}` +
      `&body=${encodeURIComponent(body)}`
    );
  });

  sendReport(): void {
    if (!this.reportReady()) return;
    window.location.href = this.reportMailto();
  }

  inputValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
  }
}
