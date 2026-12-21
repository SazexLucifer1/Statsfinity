import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { ContentReportService } from '../content-report.service';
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
  private readonly reports = inject(ContentReportService);

  readonly info = LEGAL_INFO;
  readonly stand = LEGAL_STAND;
  readonly reportKinds = REPORT_KINDS;

  // --- Meldeformular (Art. 16 DSA) ---
  // Die Meldung landet in `content_reports` (auch ohne Konto, ContentReportService); der
  // Developer sieht sie im Profil. Fehlt die Tabelle noch, öffnet das Formular wie früher eine
  // fertige E-Mail im Mailprogramm.
  readonly reportKind = signal<string>(REPORT_KINDS[0]);
  readonly reportWhere = signal('');
  readonly reportWhy = signal('');
  readonly reportName = signal('');
  readonly reportEmail = signal('');
  readonly reportGoodFaith = signal(false);
  readonly reportState = signal<'idle' | 'sending' | 'sent' | 'error'>('idle');
  readonly reportSentWithEmail = signal(false);

  readonly reportReady = computed(
    () =>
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

  async sendReport(): Promise<void> {
    if (!this.reportReady() || this.reportState() === 'sending') return;
    this.reportState.set('sending');
    const result = await this.reports.send({
      kind: this.reportKind(),
      location: this.reportWhere(),
      reason: this.reportWhy(),
      reporterName: this.reportName(),
      reporterEmail: this.reportEmail(),
    });
    if (result === 'missing') {
      this.reportState.set('idle');
      window.location.href = this.reportMailto();
      return;
    }
    if (result === 'error') {
      this.reportState.set('error');
      return;
    }
    this.reportSentWithEmail.set(this.reportEmail().trim().length > 0);
    this.reportState.set('sent');
    this.reportWhere.set('');
    this.reportWhy.set('');
    this.reportGoodFaith.set(false);
  }

  resetReport(): void {
    this.reportState.set('idle');
  }

  inputValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
  }
}
