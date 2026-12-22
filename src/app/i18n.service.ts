import { Injectable, effect, inject, signal } from '@angular/core';
import { ProfileService } from './profile.service';

import { TEXTS as EN_TEXTS } from './i18n/generated/en';

export type Lang = 'de' | 'en';

/** localStorage-Key der Sprachwahl. */
const STORAGE_KEY = 'mtg-lang';
/** Gesetzt beim Registrieren: das neue Konto übernimmt die gerade gezeigte Sprache, statt dass
 * der Standard der Datenbank (profiles.language = 'de') sie beim ersten Laden umwirft. */
const NEW_ACCOUNT_KEY = 'mtg-lang-new-account';

/**
 * Die Übersetzungen liegen nach Bereichen getrennt in ./i18n/, beide Sprachen je Datei nebeneinander
 * - eine Textänderung muss dadurch nur die betroffene Datei öffnen. Namensschema der Keys:
 * "bereich.beschreibung"; der Bereich entscheidet, in welcher Datei der Key steht.
 *
 * Geladen wird aber je Sprache EIN Wörterbuch aus ./i18n/generated/ (scripts/generate-i18n.js, bei
 * jedem start/build/test erzeugt): Englisch liegt im Startpaket, Deutsch (~51 kB komprimiert) kommt
 * erst, wenn es gebraucht wird - vorher lagen immer beide Sprachen im Startpaket (Performance-Prüfung
 * 21.12.2026). Wer mit Deutsch gespeichert ist, bekommt es vor dem Start (preloadStoredLanguage()
 * in main.ts), damit nichts kurz auf Englisch aufblitzt.
 *
 * Startsprache (Wunsch des Users, 21.12.2026): neue Besucher und neue Konten Englisch. Bestehende
 * Konten behalten ihre Sprache (profiles.language). Wer schon angemeldet ist, aber auf diesem Gerät
 * nie eine Sprache gespeichert hat, startet Deutsch - das war bis dahin der Standard jedes Kontos.
 */
let preloadedDe: Record<string, string> | null = null;

function loadGerman(): Promise<Record<string, string>> {
  return import('./i18n/generated/de').then((m) => m.TEXTS);
}

/** Sprache, mit der die App startet, bevor ein Profil geladen ist. */
function storedLang(): Lang {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === 'en' || stored === 'de') return stored;
  return hasStoredSession() ? 'de' : 'en';
}

/** Liegt auf dem Gerät schon eine Supabase-Anmeldung (sb-<projekt>-auth-token)? Dann ist es ein
 * Konto von vor dem Wechsel auf Englisch - die Sprache des Profils kommt gleich nach. */
function hasStoredSession(): boolean {
  if (localStorage.getItem(NEW_ACCOUNT_KEY)) return false;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith('sb-') && key.endsWith('-auth-token')) return true;
  }
  return false;
}

/** Vor dem App-Start: ist Deutsch eingestellt, das Wörterbuch schon holen. Fehler sind egal - dann
 * lädt I18nService es selbst nach und zeigt bis dahin Englisch. */
export async function preloadStoredLanguage(): Promise<void> {
  if (storedLang() !== 'de') return;
  try {
    preloadedDe = await loadGerman();
  } catch {
    preloadedDe = null;
  }
}

@Injectable({ providedIn: 'root' })
export class I18nService {
  private readonly profileService = inject(ProfileService);

  /** Geladene Wörterbücher - ein Signal, damit t()/tIn() in computed/effect neu rechnen, sobald
   * Deutsch nachgeladen ist. */
  private readonly dictionaries = signal<Partial<Record<Lang, Record<string, string>>>>({
    en: EN_TEXTS,
    ...(preloadedDe ? { de: preloadedDe } : {}),
  });
  private germanLoading: Promise<void> | null = null;

  /** Eingestellte Sprache. Deutsch wird erst gesetzt, wenn sein Wörterbuch da ist (siehe use()). */
  readonly lang = signal<Lang>(storedLang() === 'de' && preloadedDe ? 'de' : 'en');

  constructor() {
    // Deutsch gespeichert, aber das Vorladen in main.ts ist gescheitert: hier noch einmal.
    if (storedLang() === 'de') void this.use('de');
    // Dem Browser sagen, welche Sprache da steht (Übersetzungsangebot, Vorlesen, Trennung).
    effect(() => {
      document.documentElement.lang = this.lang();
    });
    effect(() => {
      const profileLang = this.profileService.profile()?.language;
      if (!profileLang) return;
      // Frisch registriert: Das Profil trägt den Datenbank-Standard, nicht die Wahl des Besuchers.
      const chosen = localStorage.getItem(NEW_ACCOUNT_KEY);
      if (chosen === 'de' || chosen === 'en') {
        localStorage.removeItem(NEW_ACCOUNT_KEY);
        if (chosen !== profileLang) {
          void this.setLang(chosen);
          return;
        }
      }
      localStorage.setItem(STORAGE_KEY, profileLang);
      void this.use(profileLang);
    });
  }

  /** Vor dem Registrieren: die gerade gezeigte Sprache soll die des neuen Kontos werden. */
  rememberForNewAccount(): void {
    localStorage.setItem(NEW_ACCOUNT_KEY, this.lang());
  }

  /** Registrieren gescheitert: nichts übernehmen. */
  forgetNewAccount(): void {
    localStorage.removeItem(NEW_ACCOUNT_KEY);
  }

  /** Lädt das Wörterbuch einer Sprache, falls nötig. */
  private ensure(lang: Lang): Promise<void> {
    if (this.dictionaries()[lang]) return Promise.resolve();
    this.germanLoading ??= loadGerman()
      .then((de) => this.dictionaries.update((d) => ({ ...d, de })))
      .catch((err) => {
        console.error('Konnte die deutschen Texte nicht laden:', err);
        this.germanLoading = null;
      });
    return this.germanLoading;
  }

  /** Schaltet auf eine Sprache um, sobald ihr Wörterbuch geladen ist. */
  private async use(lang: Lang): Promise<void> {
    await this.ensure(lang);
    if (this.dictionaries()[lang]) this.lang.set(lang);
  }

  async setLang(lang: Lang): Promise<void> {
    await this.use(lang);
    localStorage.setItem(STORAGE_KEY, lang);
    await this.profileService.updateLanguage(lang);
  }

  toggleLang(): void {
    this.setLang(this.lang() === 'de' ? 'en' : 'de');
  }

  /** Übersetzt einen Key in die aktuell aktive Sprache, ersetzt optional {{platzhalter}} durch vars. */
  t(key: string, vars?: Record<string, string | number>): string {
    return this.tIn(this.lang(), key, vars);
  }

  /**
   * Übersetzt einen Key in eine BESTIMMTE Sprache, unabhängig von der eingestellten.
   *
   * Gibt es für Inhalte, die die App verlassen und woanders gelesen werden: Das Steckbrief-Bild
   * ist immer englisch, egal in welcher Sprache die App gerade läuft - es landet in Beiträgen auf
   * Reddit und Discord, und dort liest es niemand auf Deutsch. Für alles, was in der App selbst
   * steht, ist weiterhin t() richtig.
   */
  tIn(lang: Lang, key: string, vars?: Record<string, string | number>): string {
    const dicts = this.dictionaries();
    const dict = dicts[lang];
    // Noch nicht geladen (nur Deutsch möglich): nachladen und so lange Englisch zeigen - das
    // Signal oben lässt den Aufrufer neu rechnen, sobald es da ist.
    if (!dict) void this.ensure(lang);
    const text = dict?.[key] ?? EN_TEXTS[key] ?? key;
    if (!vars) return text;
    return Object.entries(vars).reduce(
      (result, [name, value]) => result.replaceAll(`{{${name}}}`, String(value)),
      text,
    );
  }

  /**
   * Prüft den in einem "Tippe LÖSCHEN zum Bestätigen"-Dialog eingegebenen Text gegen das
   * sprachabhängige Bestätigungswort (stats.deleteConfirmWord) - gemeinsam genutzt vom
   * Hard-Reset (Stats-Tab), Gruppe-löschen (Gruppen-Tab) und Account-löschen (Profil-Tab).
   */
  isDeleteConfirmed(input: string): boolean {
    return input.trim().toUpperCase() === this.t('stats.deleteConfirmWord');
  }
}
