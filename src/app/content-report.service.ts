import { Injectable, computed, signal } from '@angular/core';
import { supabase } from './supabase.client';

/** Eine Meldung aus dem Formular „Inhalt melden“ (Art. 16 DSA). */
export interface ContentReport {
  id: string;
  createdAt: string;
  kind: string;
  location: string;
  reason: string;
  reporterName: string | null;
  reporterEmail: string | null;
  status: 'open' | 'done';
}

export interface NewContentReport {
  kind: string;
  location: string;
  reason: string;
  reporterName: string;
  reporterEmail: string;
}

interface ContentReportRow {
  id: string;
  created_at: string;
  kind: string;
  location: string;
  reason: string;
  reporter_name: string | null;
  reporter_email: string | null;
  status: 'open' | 'done';
}

/** Tabelle fehlt (sql/inhaltsmeldungen-2026-12-21.sql noch nicht ausgeführt). */
function tabelleFehlt(error: { code?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205';
}

/**
 * Inhaltsmeldungen: Absenden geht auch ohne Konto, lesen nur der Developer (Liste im Profil unter
 * dem Feedback). Fehlt die Tabelle, meldet send() 'missing' - das Formular öffnet dann wie früher
 * eine E-Mail.
 */
@Injectable({ providedIn: 'root' })
export class ContentReportService {
  readonly entries = signal<ContentReport[]>([]);
  readonly loading = signal(false);
  readonly available = signal(true);
  readonly showDone = signal(false);

  readonly visibleEntries = computed(() =>
    this.showDone() ? this.entries() : this.entries().filter((e) => e.status === 'open'),
  );

  async send(report: NewContentReport): Promise<'ok' | 'missing' | 'error'> {
    const { error } = await supabase.from('content_reports').insert({
      kind: report.kind,
      location: report.location.trim(),
      reason: report.reason.trim(),
      reporter_name: report.reporterName.trim() || null,
      reporter_email: report.reporterEmail.trim() || null,
    });
    if (!error) return 'ok';
    if (tabelleFehlt(error)) return 'missing';
    console.error('Konnte Meldung nicht senden:', error);
    return 'error';
  }

  async load(): Promise<void> {
    this.loading.set(true);
    const { data, error } = await supabase
      .from('content_reports')
      .select<string, ContentReportRow>(
        'id, created_at, kind, location, reason, reporter_name, reporter_email, status',
      )
      .order('created_at', { ascending: false });
    this.loading.set(false);
    if (error) {
      if (tabelleFehlt(error)) this.available.set(false);
      else console.error('Konnte Meldungen nicht laden:', error);
      return;
    }
    this.entries.set(
      (data ?? []).map((r) => ({
        id: r.id,
        createdAt: r.created_at,
        kind: r.kind,
        location: r.location,
        reason: r.reason,
        reporterName: r.reporter_name,
        reporterEmail: r.reporter_email,
        status: r.status,
      })),
    );
  }

  async setStatus(id: string, status: 'open' | 'done'): Promise<void> {
    const { error } = await supabase.from('content_reports').update({ status }).eq('id', id);
    if (error) {
      console.error('Konnte Meldung nicht ändern:', error);
      return;
    }
    this.entries.update((list) => list.map((e) => (e.id === id ? { ...e, status } : e)));
  }

  async remove(id: string): Promise<void> {
    const { error } = await supabase.from('content_reports').delete().eq('id', id);
    if (error) {
      console.error('Konnte Meldung nicht löschen:', error);
      return;
    }
    this.entries.update((list) => list.filter((e) => e.id !== id));
  }
}
