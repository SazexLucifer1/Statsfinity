import { DestroyRef, Injectable, computed, effect, signal, untracked } from '@angular/core';

export type AppTab = 'match' | 'search' | 'stats' | 'group' | 'profile';

/** Erkennt eine Deck-ID in der Adresse - alles andere wird ignoriert, statt es zu öffnen. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Eine Stelle, die zum „Wo bin ich?“ gehört (offenes Deck, Sammlung, fremdes Profil, Person im
 * Statistik-Tab …). `value` liest den Zustand (null = nichts offen), `restore` stellt einen
 * gespeicherten Wert wieder her, `id` macht daraus einen Vergleichsschlüssel (Standard: JSON) -
 * ein neu geladenes Deck mit derselben ID ist kein neuer Schritt.
 * Mit `tab` gilt die Stelle nur in diesem Tab (Komponenten, die mit dem Tab verschwinden).
 */
export interface NavPlace<T = unknown> {
  tab?: AppTab;
  value: () => T | null;
  restore: (value: T | null) => void;
  id?: (value: T) => string;
}

/** Ein Schritt im Verlauf: Tab plus die Werte aller Stellen, die gerade etwas offen haben. */
interface NavEntry {
  tab: AppTab;
  values: Record<string, unknown>;
  key: string;
  scroll: number;
}

/** Steuert, welcher der vier Haupt-Tabs aktiv ist - liegt in einem Service statt direkt in App,
 * damit auch andere Komponenten (z.B. "Profil ansehen" aus dem Gruppen-Tab) dorthin wechseln können. */
@Injectable({ providedIn: 'root' })
export class NavigationService {
  readonly activeTab = signal<AppTab>('match');

  /**
   * Deck, das gleich beim Start geöffnet werden soll, weil jemand einen Deck-Link aufgerufen hat
   * (z.B. den QR-Code eines Steckbriefs abgescannt). Der öffentliche Deck-Browser greift es auf,
   * öffnet das Deck und setzt es zurück.
   */
  readonly pendingPublicDeckId = signal<string | null>(null);

  /**
   * Wunsch, im Statistik-Tab die eigene persönliche Statistik zu zeigen (Knopf im Profil, seit die
   * Statistik dort ausgezogen ist). Der Statistik-Tab greift es auf und setzt es zurück.
   */
  readonly personalStatsRequested = signal(false);

  /**
   * Dieses Fenster ist der Fernseher des Jahresquiz (`?quizscreen`, zweite und letzte Ausnahme
   * neben `?deck`): Der Quizmaster öffnet es vom Pult aus, zieht es auf den Fernseher und sieht
   * dort nur die Show (year-quiz-screen/). Der Parameter bleibt in der Adresse, damit das Fenster
   * nach dem Neuladen wieder der Fernseher ist.
   */
  readonly quizScreen = signal(false);

  constructor() {
    this.deckLinkLesen();
    this.startHistory();
    try {
      this.quizScreen.set(new URLSearchParams(window.location.search).has('quizscreen'));
    } catch {
      // ohne lesbare Adresse eben die normale App
    }
  }

  /** Fernseher-Fenster des Jahresquiz öffnen (vom Pult des Quizmasters). */
  openQuizScreen(): void {
    window.open(
      `${window.location.origin}${window.location.pathname}?quizscreen`,
      'statsfinity-quiz-screen',
      'popup,width=1280,height=720',
    );
  }

  /** Name eines Spielers der aktiven Gruppe, dessen Personen-Seite der Statistik-Tab öffnen soll. */
  readonly personStatsRequested = signal<string | null>(null);

  /**
   * Personen-Seite eines Spielers der aktiven Gruppe im Statistik-Tab öffnen (aus dem Profil und
   * aus den Spiel-Analysen). Eine Seite je Person statt eigener Zahlenblöcke an jedem Ort.
   */
  openPersonStats(groupName: string): void {
    this.personStatsRequested.set(groupName);
    this.goToTab('stats');
  }

  /** Gruppe, deren Seite „Gruppe verwalten“ (group-admin-view/) gerade offen ist. */
  readonly groupAdminGroupId = signal<string | null>(null);

  /** Wunsch, im Statistik-Tab die Gruppen-Ansicht zu zeigen („Ansehen als …“). */
  readonly groupStatsRequested = signal(false);

  openGroupAdmin(groupId: string): void {
    this.groupAdminGroupId.set(groupId);
  }

  closeGroupAdmin(): void {
    this.groupAdminGroupId.set(null);
  }

  openGroupStats(): void {
    this.groupAdminGroupId.set(null);
    this.groupStatsRequested.set(true);
    this.goToTab('stats');
  }

  openPersonalStats(): void {
    this.personalStatsRequested.set(true);
    this.goToTab('stats');
  }

  goToTab(tab: AppTab): void {
    // Gemerkte Werte von Komponenten des alten Tabs verfallen: Wer den Tab später neu antippt,
    // beginnt dort von vorn (nur der Zurück-Knopf holt den alten Stand wieder).
    if (tab !== this.activeTab()) this.dropKeptOutside(tab);
    // Ein neuer Tab beginnt oben: Sonst bliebe die Scrollhöhe des vorigen stehen, und man landete
    // z.B. mitten im Profil, unterhalb des Postfachs mit den Freundesanfragen.
    if (tab !== this.activeTab()) window.scrollTo(0, 0);
    this.activeTab.set(tab);
  }

  /**
   * Baut den Link auf ein Deck - die Adresse, die im QR-Code des Steckbriefs steckt.
   *
   * Bewusst die aktuelle Herkunft statt einer fest eingetragenen Domain: Im Repo steht heute
   * nirgends eine, es ist öffentlich, und der vorhandene "App teilen"-QR im Profil macht es
   * genauso. Preis dafür: Ein Steckbrief, der auf einer Cloudflare-Preview erzeugt wird, trägt
   * einen QR auf genau diese Preview. Wer ein Bild zum Teilen macht, macht es aus der Live-App.
   */
  deckLink(deckId: string): string {
    return `${window.location.origin}/?deck=${deckId}`;
  }

  /**
   * Der EINZIGE Ort, an dem diese App eine Adresse auswertet.
   *
   * Die Navigation läuft sonst komplett über activeTab - kein Router, keine Routen, keine
   * URL-Parameter (siehe CLAUDE.md). Diese eine Ausnahme gibt es, weil ein QR-Code ohne Adresse
   * nicht geht: Er muss auf etwas zeigen. Bewusst KEIN Router dafür - eine Routing-Tabelle für
   * einen einzigen Parameter wäre ein Gerüst um eine Schraube herum.
   *
   * Geöffnet wird immer die öffentliche Deck-Ansicht: Wer einen QR-Code scannt, ist im Zweifel
   * gar nicht eingeloggt, und nicht-private Decks darf auch ein Fremder sehen.
   */
  /** Ein öffentliches Deck öffnen, wie über einen QR-Code - z. B. aus den Neuigkeiten von Freunden. */
  openPublicDeck(deckId: string): void {
    this.pendingPublicDeckId.set(deckId);
    this.activeTab.set('search');
  }

  private deckLinkLesen(): void {
    let deckId: string | null = null;
    try {
      deckId = new URLSearchParams(window.location.search).get('deck');
    } catch {
      return;
    }
    if (!deckId || !UUID.test(deckId)) return;

    this.pendingPublicDeckId.set(deckId);
    this.activeTab.set('search');

    // Den Parameter wieder aus der Adresse nehmen: Sonst landet man nach jedem Neuladen und über
    // jeden Zurück-Schritt wieder in diesem Deck, auch wenn man längst woanders war.
    try {
      history.replaceState(history.state, '', window.location.pathname);
    } catch {
      // Zur Not bleibt der Parameter stehen - das Deck öffnet sich dann eben erneut.
    }
  }

  // --- Verlauf: ein Zurück, das Schritt für Schritt zurückgeht (Wunsch des Users, 17.12.2026) ---
  //
  // Jeder Wechsel des Bildschirms (Tab, Deck, Sammlung, Cube, Person im Statistik-Tab, fremdes
  // Profil, Deck im Stöbern …) ist ein Eintrag hier UND im Browser-Verlauf. So gehen der
  // Zurück-Knopf der App, die Wisch-Geste auf dem iPhone und die Zurück-Taste unter Android
  // denselben Weg: immer genau einen Schritt zurück, statt auf eine feste Seite zu springen.
  // Weiterhin ohne Router und ohne Adressen - gespeichert wird nur eine Nummer in history.state.

  private readonly places = signal(new Map<string, NavPlace>());
  /**
   * Werte von Stellen, deren Komponente gerade nicht da ist (z. B. die Person im Statistik-Tab,
   * während darüber ein Deck offen ist). Meldet sich die Komponente wieder an, bekommt sie den Wert.
   */
  private readonly kept = signal(new Map<string, { tab?: AppTab; value: unknown }>());
  private entries: NavEntry[] = [];
  private scrollAtTap = 0;
  private tapAt = 0;
  /** Seit dem letzten Zurück selbst gescrollt/getippt - dann nicht mehr nachträglich verschieben. */
  private userScrolled = false;
  private index = -1;
  /** Ein Schritt zurück ist möglich - der Zurück-Knopf im Kopf erscheint. */
  readonly canGoBack = signal(false);

  private readonly current = computed<NavEntry>(() => {
    const tab = this.activeTab();
    const values: Record<string, unknown> = {};
    const keys: Record<string, string> = {};
    for (const [name, k] of this.kept()) {
      if (k.tab && k.tab !== tab) continue;
      values[name] = k.value;
    }
    for (const [name, place] of this.places()) {
      if (place.tab && place.tab !== tab) continue;
      const v = place.value();
      if (v == null) continue;
      values[name] = v;
    }
    for (const name of Object.keys(values).sort()) {
      const place = this.places().get(name);
      const v = values[name];
      keys[name] = place?.id ? place.id(v) : JSON.stringify(v);
    }
    return { tab, values, key: JSON.stringify([tab, keys]), scroll: 0 };
  });

  /**
   * Eine Stelle anmelden. Aus einem Service einmal im Konstruktor, aus einer Komponente mit deren
   * DestroyRef - dann merkt sich der Verlauf ihren Wert, solange sie nicht zu sehen ist.
   */
  registerPlace<T>(name: string, place: NavPlace<T>, destroyRef?: DestroyRef): void {
    const kept = this.kept().get(name);
    untracked(() => {
      if (kept) {
        place.restore(kept.value as T);
        this.kept.update((m) => {
          const next = new Map(m);
          next.delete(name);
          return next;
        });
      }
      this.places.update((m) => new Map(m).set(name, place as NavPlace));
    });
    destroyRef?.onDestroy(() => {
      if (this.places().get(name) !== place) return;
      const value = untracked(() => place.value());
      this.places.update((m) => {
        const next = new Map(m);
        next.delete(name);
        return next;
      });
      if (value != null && (!place.tab || place.tab === this.activeTab())) {
        this.kept.update((m) => new Map(m).set(name, { tab: place.tab, value }));
      }
    });
  }

  /** Einen Schritt zurück. Ohne vorigen Schritt (z. B. direkt per Deck-Link gekommen) `fallback`. */
  back(fallback?: () => void): void {
    if (this.index > 0) {
      history.back();
      return;
    }
    fallback?.();
  }

  private startHistory(): void {
    this.registerPlace<string>('groupAdmin', {
      value: () => this.groupAdminGroupId(),
      restore: (v) => this.groupAdminGroupId.set(v),
    });
    try {
      // Scrollhöhe selbst wiederherstellen - der Browser kennt die Seiten dieser App nicht.
      history.scrollRestoration = 'manual';
    } catch {
      // ältere Browser: dann eben nicht
    }
    window.addEventListener(
      'scroll',
      () => {
        const entry = this.entries[this.index];
        if (entry) entry.scroll = window.scrollY;
      },
      { passive: true },
    );
    // Die Scrollhöhe beim Antippen, BEVOR der Knopf etwas tut: Viele Wege nach vorn springen
    // selbst nach oben (goToTab, Deck öffnen), und das Scroll-Ereignis dazu kann vor dem neuen
    // Eintrag ankommen - dann stünde beim alten Eintrag schon 0.
    const remember = () => {
      this.scrollAtTap = window.scrollY;
      this.tapAt = Date.now();
      this.userScrolled = true;
    };
    document.addEventListener('pointerdown', remember, { capture: true, passive: true });
    document.addEventListener('keydown', remember, { capture: true, passive: true });
    window.addEventListener('wheel', () => (this.userScrolled = true), { passive: true });
    window.addEventListener('touchmove', () => (this.userScrolled = true), { passive: true });
    window.addEventListener('popstate', (event) => {
      const i = (event.state as { navIndex?: unknown } | null)?.navIndex;
      if (typeof i !== 'number' || !this.entries[i]) return;
      const leaving = this.entries[this.index];
      if (leaving) leaving.scroll = window.scrollY;
      this.index = i;
      this.canGoBack.set(i > 0);
      this.restore(this.entries[i]);
    });
    effect(() => {
      const entry = this.current();
      untracked(() => this.record(entry));
    });
  }

  private record(entry: NavEntry): void {
    const now = this.entries[this.index];
    if (now && now.key === entry.key) {
      // Gleicher Bildschirm (z. B. Deck neu geladen): aktuelle Werte übernehmen, kein neuer Schritt.
      this.entries[this.index] = { ...entry, scroll: now.scroll };
      return;
    }
    const first = this.index < 0;
    if (now && Date.now() - this.tapAt < 2000) now.scroll = this.scrollAtTap;
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push({ ...entry, scroll: 0 });
    this.index = this.entries.length - 1;
    this.canGoBack.set(this.index > 0);
    try {
      const state = { ...(history.state ?? {}), navIndex: this.index };
      if (first) history.replaceState(state, '');
      else history.pushState(state, '');
    } catch {
      // ohne History-API geht nur der Knopf nicht - die App läuft weiter
    }
  }

  private restore(entry: NavEntry): void {
    if (entry.tab !== this.activeTab()) {
      this.dropKeptOutside(entry.tab);
      this.activeTab.set(entry.tab);
    }
    const places = this.places();
    const kept = new Map<string, { tab?: AppTab; value: unknown }>();
    for (const [name, value] of Object.entries(entry.values)) {
      if (!places.has(name)) kept.set(name, { tab: entry.tab, value });
    }
    this.kept.set(kept);
    for (const [name, place] of places) {
      if (place.tab && place.tab !== entry.tab) continue;
      const want = entry.values[name] ?? null;
      const have = place.value();
      const same =
        want === have ||
        (want != null &&
          have != null &&
          (place.id
            ? place.id(want) === place.id(have)
            : JSON.stringify(want) === JSON.stringify(have)));
      if (!same) place.restore(want);
    }
    this.restoreScroll(entry.scroll);
  }

  /**
   * Scrollhöhe wiederherstellen, sobald die Seite wieder hoch genug ist - Listen laden oft erst
   * nach. Höchstens 6 s lang, und nur, solange man nicht selbst scrollt oder tippt.
   */
  private restoreScroll(top: number): void {
    this.userScrolled = false;
    let tries = 0;
    const attempt = () => {
      if (this.userScrolled) return;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo({ top: Math.min(top, Math.max(0, max)) });
      if (max >= top || tries >= 60) return;
      tries++;
      setTimeout(attempt, 100);
    };
    setTimeout(attempt);
  }

  private dropKeptOutside(tab: AppTab): void {
    const kept = this.kept();
    if (![...kept.values()].some((k) => k.tab && k.tab !== tab)) return;
    this.kept.set(new Map([...kept].filter(([, k]) => !k.tab || k.tab === tab)));
  }
}
