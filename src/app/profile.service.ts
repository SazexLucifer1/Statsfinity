import { UPLOAD_MAX_EDGE, shrinkImage } from './image-shrink';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { supabase } from './supabase.client';
import { AuthService } from './auth.service';
import { NavigationService } from './navigation.service';
import { ArtLang, istArtLang } from './art-languages';

/** Gewähltes Artwork eines Lieblingscommanders (ein bestimmter Druck statt des Standardbilds). */
export interface FavoriteCommanderArt {
  imageUrl: string;
  backImageUrl?: string | null;
}

/** Kartenname -> gewähltes Artwork; fehlt ein Name, gilt das Standardbild. */
export type FavoriteCommanderArtMap = Record<string, FavoriteCommanderArt>;

export interface Profile {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  favoriteCommanders: string[];
  /** Artwork je Lieblingscommander (profiles.favorite_commander_art, sql/lieblingscommander-artwork-2026-12-16.sql). */
  favoriteCommanderArt: FavoriteCommanderArtMap;
  /** Lieblingsfarben als Manabuchstaben (profiles.favorite_colors, sql/profil-lieblingsfarben-2026-12-17.sql). */
  favoriteColors: string[];
  language: 'de' | 'en';
  /**
   * Sprache der KARTENBILDER (Scryfall-Sprachcode, Standard 'en') - nicht die Oberflächensprache.
   * Undefined, solange sql/artwork-sprache-2026-09-22.sql noch nicht gelaufen ist; dann gilt nur
   * der Gerätewert aus dem localStorage (siehe art-language.service.ts).
   */
  artLanguage?: ArtLang;
  /** IDs der schon gesehenen/übersprungenen Einführungs-Touren (z.B. "intro", "match", "deckDetail", ...) - siehe tutorial.service.ts. */
  tutorialsSeen: string[];
  /** Developer-Flag (manuell in Supabase gesetzt, kein Selbstbedienungs-Feature) - nur für den/die
   * App-Betreiber:in gedacht. Schaltet neben der Feedback-Inbox (siehe feedback.service.ts) auch
   * per RLS einen Schreibzugriff auf FREMDE profiles-Zeilen frei (siehe sql/roles-permissions-*.sql)
   * - für Support/Debugging, nicht für normale Gruppen-Admins. */
  isDeveloper: boolean;
}

@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly auth = inject(AuthService);
  private readonly navigation = inject(NavigationService);

  readonly profile = signal<Profile | null>(null);
  readonly loading = signal<boolean>(true);

  /**
   * Alpha-Tester sehen die EDHREC-Funktionen (Empfehlungen, Themen-Tags) - alle anderen nicht,
   * solange nicht geklärt ist, ob EDHREC das in einer öffentlichen App duldet. Wer dazugehört,
   * entscheidet public.is_alpha_tester() (sql/alpha-tester-2026-09-29.sql): Developer, von Hand
   * freigeschaltete Accounts und alle, die mit einem Developer in einer Gruppe sind. Nicht
   * eingeloggt = kein Alpha-Tester.
   */
  readonly isAlphaTester = signal(false);

  /** Wer den Benutzernamen-Dialog schon beantwortet hat, je Gerät. */
  private readonly usernameAnswered = signal<string | null>(ProfileService.leseUsernameAntwort());

  /**
   * true, solange das eigene Profil noch den Namen trägt, den die Datenbank beim Registrieren
   * vergibt: den Teil der E-Mail vor dem @. Dann fragt username-prompt/ nach einem eigenen Namen -
   * vorher musste man selbst darauf kommen, ihn im Profil zu ändern. Trifft auch ältere Konten,
   * die ihren Namen nie geändert haben; wer bewusst denselben Namen eintippt, wird nicht wieder
   * gefragt.
   */
  readonly needsUsername = computed(() => {
    const profile = this.profile();
    const email = this.auth.currentUser()?.email;
    if (!profile || !email || this.usernameAnswered() === profile.id) return false;
    const automatisch = email.split('@')[0].trim().toLowerCase();
    return profile.displayName.trim().toLowerCase() === automatisch;
  });

  dismissUsernamePrompt(): void {
    const id = this.profile()?.id ?? null;
    this.usernameAnswered.set(id);
    try {
      if (id) localStorage.setItem(ProfileService.USERNAME_KEY, id);
    } catch {
      // Ohne Speicher gilt die Antwort nur bis zum Neuladen.
    }
  }

  private static readonly USERNAME_KEY = 'statsfinity.usernameAnswered';

  private static leseUsernameAntwort(): string | null {
    try {
      return localStorage.getItem(ProfileService.USERNAME_KEY);
    } catch {
      return null;
    }
  }

  /** Ist gesetzt, während im Profil-Tab statt des eigenen Profils das eines anderen Users
   * (nur lesend) angezeigt wird - z.B. nach "Profil ansehen" aus dem Gruppen-Tab. */
  readonly viewingUserId = signal<string | null>(null);
  readonly viewingProfile = signal<{
    displayName: string;
    avatarUrl: string | null;
    favoriteCommanders: string[];
    favoriteCommanderArt: FavoriteCommanderArtMap;
    favoriteColors: string[];
  } | null>(null);
  readonly viewingBusy = signal(false);

  /** Ist gesetzt, während im Profil-Tab statt eines echten Accounts das "Profil" eines NPCs
   * (accountloser Spieler) angezeigt wird - siehe group-tab.ts openNpcProfileView(). Anders als
   * viewingUserId gibt es dafür keinen eigenen Ladevorgang: Name/Lieblingscommander kommen direkt
   * aus MtgService, das für die aktive Gruppe schon reaktiv geladen ist (siehe profile-tab.ts). */
  readonly viewingPlayerId = signal<string | null>(null);
  readonly viewingPlayerName = signal<string | null>(null);

  async viewProfile(userId: string): Promise<void> {
    this.viewingPlayerId.set(null);
    this.viewingPlayerName.set(null);
    this.viewingUserId.set(userId);
    this.viewingBusy.set(true);
    const profile = await this.loadPublicProfile(userId);
    // Inzwischen den Tab verlassen oder ein anderes Profil geöffnet: die Antwort gehört zu nichts mehr.
    if (this.viewingUserId() !== userId) return;
    this.viewingProfile.set(profile);
    this.viewingBusy.set(false);
  }

  viewNpcProfile(playerId: string, playerName: string): void {
    this.viewingUserId.set(null);
    this.viewingProfile.set(null);
    this.viewingPlayerId.set(playerId);
    this.viewingPlayerName.set(playerName);
  }

  /** Zurück-Knopf im fremden Profil: einen Schritt im Verlauf zurück, sonst zum eigenen Profil. */
  backFromProfile(): void {
    this.navigation.back(() => this.stopViewingProfile());
  }

  stopViewingProfile(): void {
    this.viewingUserId.set(null);
    this.viewingProfile.set(null);
    this.viewingPlayerId.set(null);
    this.viewingPlayerName.set(null);
    this.viewingBusy.set(false);
  }

  /** Account-ID des zuletzt ERFOLGREICH geladenen Profils - verhindert unnötige Neuladungen. */
  private loadedUserId: string | null = null;
  /** Zähler gegen Race Conditions, siehe loadProfile(). */
  private loadSeq = 0;

  constructor() {
    // Ein fremdes Profil ist ein Schritt im Verlauf (nur im Profil-Tab).
    this.navigation.registerPlace<{ userId: string | null; playerId: string | null; name: string | null }>('profile', {
      tab: 'profile',
      value: () => {
        const userId = this.viewingUserId();
        const playerId = this.viewingPlayerId();
        return userId || playerId ? { userId, playerId, name: this.viewingPlayerName() } : null;
      },
      restore: (v) => {
        if (v?.userId) void this.viewProfile(v.userId);
        else if (v?.playerId) this.viewNpcProfile(v.playerId, v.name ?? '');
        else this.stopViewingProfile();
      },
    });
    // Ein fremdes Profil ist ein Abstecher, kein Zustand des Tabs: Wer den Profil-Tab verlässt und
    // später wieder antippt, soll sein eigenes Profil sehen. Alle Wege ins fremde Profil wechseln
    // erst den Tab und setzen dann das Profil, deshalb löscht das hier nichts zu früh.
    effect(() => {
      if (this.navigation.activeTab() !== 'profile') this.stopViewingProfile();
    });

    effect(() => {
      const user = this.auth.currentUser();
      if (!user) {
        this.loadedUserId = null;
        this.profile.set(null);
        this.isAlphaTester.set(false);
        this.loading.set(false);
        return;
      }
      // Supabase feuert currentUser() während Session-Wiederherstellung/Token-Refresh mehrfach mit
      // einem NEUEN User-Objekt für denselben eingeloggten Account (INITIAL_SESSION,
      // TOKEN_REFRESHED, SIGNED_IN, ...) - ohne diese Prüfung würde jedes Mal unnötig neu geladen,
      // was das Race-Fenster in loadProfile() unnötig vergrößert.
      if (this.loadedUserId === user.id && this.profile() !== null) return;
      this.loadProfile(user.id);
    });
  }

  private async loadProfile(userId: string): Promise<void> {
    // Überlappende Aufrufe (siehe Kommentar im Effect oben) sind trotzdem möglich - ohne diese
    // Sequenznummer könnte eine spät ankommende Antwort einer ÄLTEREN Anfrage ein bereits
    // erfolgreich geladenes Profil mit einem Fehler überschreiben, obwohl inzwischen eine neuere
    // Anfrage läuft/schon fertig ist. Nur das Ergebnis der zuletzt gestarteten Anfrage zählt.
    const seq = ++this.loadSeq;
    this.loading.set(true);
    let { data, error } = await supabase
      .from('profiles')
      .select(ProfileService.profilSpalten())
      .eq('id', userId)
      .single();

    // Die Artwork-Spalte kommt aus sql/artwork-sprache-2026-09-22.sql, und dieses Skript läuft
    // NICHT automatisch mit dem Deployment. Stünde sie fest in der Select-Liste, würde PostgREST
    // bis dahin JEDES Profil-Laden mit "column does not exist" (42703) ablehnen - die App wäre für
    // alle unbenutzbar. Beim ersten 42703 wird sie deshalb für die Sitzung abgeschaltet und die
    // Abfrage ohne sie wiederholt (gleiche Mechanik wie bei den Bracket-Spalten in deck.service.ts).
    if (ProfileService.istFehlendeArtSpalte(error)) {
      ({ data, error } = await supabase
        .from('profiles')
        .select(ProfileService.profilSpalten())
        .eq('id', userId)
        .single());
    }

    if (seq !== this.loadSeq) return;

    if (error) {
      console.error('Konnte Profil nicht laden:', error);
      this.profile.set(null);
    } else {
      // Die Spaltenliste steht erst zur Laufzeit fest (siehe profilSpalten()), damit verliert
      // supabase-js die Typisierung der Zeile - deshalb der Cast auf einen schlichten Record.
      const zeile = data as unknown as Record<string, unknown>;
      this.profile.set({
        id: zeile['id'] as string,
        displayName: zeile['display_name'] as string,
        avatarUrl: (zeile['avatar_url'] as string | null) ?? null,
        favoriteCommanders: (zeile['favorite_commanders'] as string[] | null) ?? [],
        favoriteCommanderArt: {},
        favoriteColors: [],
        language: zeile['language'] === 'en' ? 'en' : 'de',
        artLanguage: istArtLang(zeile['art_language']) ? zeile['art_language'] : undefined,
        tutorialsSeen: (zeile['tutorials_seen'] as string[] | null) ?? [],
        isDeveloper: (zeile['is_developer'] as boolean | null) ?? false,
      });
      this.loadedUserId = userId;
      void this.loadAlphaTester(seq);
      void this.fetchFavoriteArt(userId).then((art) => {
        if (seq !== this.loadSeq || !art) return;
        this.profile.update((p) => (p ? { ...p, favoriteCommanderArt: art } : p));
      });
      void this.fetchFavoriteColors(userId).then((colors) => {
        if (seq !== this.loadSeq || !colors) return;
        this.profile.update((p) => (p ? { ...p, favoriteColors: colors } : p));
      });
    }
    this.loading.set(false);
  }

  /**
   * Fragt den Alpha-Status ab. Fehlt die Funktion noch (Skript nicht gelaufen), gilt als
   * Rückfall nur der Developer als Alpha-Tester - so verliert der Betreiber die Funktion nicht,
   * und öffentlich ist sie trotzdem nicht.
   */
  private async loadAlphaTester(seq: number): Promise<void> {
    const { data, error } = await supabase.rpc('is_alpha_tester');
    if (seq !== this.loadSeq) return;
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        console.warn('Funktion is_alpha_tester fehlt noch - sql/alpha-tester-2026-09-29.sql im Supabase-SQL-Editor ausführen.');
      } else {
        console.error('Konnte Alpha-Status nicht laden:', error);
      }
      this.isAlphaTester.set(this.profile()?.isDeveloper === true);
      return;
    }
    this.isAlphaTester.set(data === true);
  }

  /** In-App-Fallback für den Fehlerzustand im Profil-Tab, falls das Laden doch mal fehlschlägt (z.B. echter Netzwerkfehler) - erspart einen kompletten Seiten-Reload. */
  retryLoadProfile(): void {
    const user = this.auth.currentUser();
    if (user) this.loadProfile(user.id);
  }

  /** Siehe istFehlendeArtSpalte() - einmal je Sitzung umgelegt, nicht je Abfrage. */
  private static artSpalteVerfuegbar = true;

  private static readonly BASIS_SPALTEN =
    'id, display_name, avatar_url, favorite_commanders, language, tutorials_seen, is_developer';

  private static profilSpalten(): string {
    return ProfileService.artSpalteVerfuegbar
      ? `${ProfileService.BASIS_SPALTEN}, art_language`
      : ProfileService.BASIS_SPALTEN;
  }

  /**
   * true = der Fehler kam von der noch fehlenden Spalte art_language und der Aufrufer soll es
   * ohne sie erneut versuchen. Prüft die Meldung mit, damit nicht irgendein anderer 42703 die
   * Artwork-Sprache stillschweigend abschaltet.
   */
  private static istFehlendeArtSpalte(error: { code?: string; message?: string } | null): boolean {
    if (!error || !ProfileService.artSpalteVerfuegbar) return false;
    if (error.code !== '42703') return false;
    if (!(error.message ?? '').includes('art_language')) return false;
    console.warn(
      'Spalte art_language fehlt noch - sql/artwork-sprache-2026-09-22.sql im Supabase-SQL-Editor ausführen. Die Artwork-Sprache gilt solange nur auf diesem Gerät.'
    );
    ProfileService.artSpalteVerfuegbar = false;
    return true;
  }

  /**
   * Speichert die Artwork-Sprache am Account. Fehlt die Spalte noch, ist das KEIN Fehlerfall:
   * die Einstellung bleibt dann einfach im localStorage und gilt nur auf diesem Gerät.
   */
  async updateArtLanguage(artLanguage: ArtLang): Promise<boolean> {
    const current = this.profile();
    if (!current || !ProfileService.artSpalteVerfuegbar) return false;

    const { error } = await supabase
      .from('profiles')
      .update({ art_language: artLanguage })
      .eq('id', current.id);

    if (error) {
      if (!ProfileService.istFehlendeArtSpalte(error)) {
        console.error('Konnte Artwork-Sprache nicht speichern:', error);
      }
      return false;
    }

    this.profile.update((p) => (p ? { ...p, artLanguage } : p));
    return true;
  }

  /** Speichert die bevorzugte Sprache am Account, damit sie geräteübergreifend gilt. */
  async updateLanguage(language: 'de' | 'en'): Promise<boolean> {
    const current = this.profile();
    if (!current) return false;

    const { error } = await supabase
      .from('profiles')
      .update({ language })
      .eq('id', current.id);

    if (error) {
      console.error('Konnte Sprache nicht speichern:', error);
      return false;
    }

    this.profile.update((p) => (p ? { ...p, language } : p));
    return true;
  }

  /** Maximal 3 Lieblings-Commander. */
  async updateFavoriteCommanders(commanders: string[]): Promise<boolean> {
    const current = this.profile();
    if (!current) return false;

    const trimmed = commanders.slice(0, 3);

    const { error } = await supabase
      .from('profiles')
      .update({ favorite_commanders: trimmed })
      .eq('id', current.id);

    if (error) {
      console.error('Konnte Lieblings-Commander nicht speichern:', error);
      return false;
    }

    this.profile.update((p) => (p ? { ...p, favoriteCommanders: trimmed } : p));

    // Artwork entfernter Commander mit aufräumen, sonst wächst die Zuordnung still weiter.
    const art = current.favoriteCommanderArt;
    const kept = Object.fromEntries(Object.entries(art).filter(([name]) => trimmed.includes(name)));
    if (Object.keys(kept).length !== Object.keys(art).length) await this.saveFavoriteArt(kept);
    return true;
  }

  /** false, sobald die Spalte favorite_commander_art fehlt (Migration nicht gelaufen) - dann gibt es keine Artwork-Wahl. */
  readonly favoriteArtAvailable = signal(true);

  /** Setzt (oder mit null: entfernt) das Artwork eines Lieblingscommanders im eigenen Profil. */
  async setFavoriteCommanderArt(name: string, art: FavoriteCommanderArt | null): Promise<boolean> {
    const current = this.profile();
    if (!current) return false;
    const next = { ...current.favoriteCommanderArt };
    if (art) next[name] = art;
    else delete next[name];
    return this.saveFavoriteArt(next);
  }

  private async saveFavoriteArt(next: FavoriteCommanderArtMap): Promise<boolean> {
    const current = this.profile();
    if (!current || !this.favoriteArtAvailable()) return false;
    const { error } = await supabase
      .from('profiles')
      .update({ favorite_commander_art: next })
      .eq('id', current.id);
    if (error) {
      if (!this.isMissingFavoriteArtColumn(error)) console.error('Konnte Artwork nicht speichern:', error);
      return false;
    }
    this.profile.update((p) => (p ? { ...p, favoriteCommanderArt: next } : p));
    return true;
  }

  /**
   * Liest die Artwork-Zuordnung eines Profils. Eigene Abfrage statt einer Spalte mehr in der
   * Profil-Abfrage: Fehlt die Migration, soll nur die Artwork-Wahl verschwinden, nicht das Profil.
   * null = nicht lesbar (fehlende Spalte, gesperrt für Besucher ohne Login).
   */
  private async fetchFavoriteArt(userId: string): Promise<FavoriteCommanderArtMap | null> {
    if (!this.favoriteArtAvailable()) return null;
    const { data, error } = await supabase
      .from('profiles')
      .select('favorite_commander_art')
      .eq('id', userId)
      .maybeSingle();
    if (error) {
      if (!this.isMissingFavoriteArtColumn(error)) console.error('Konnte Artwork nicht laden:', error);
      return null;
    }
    return data ? toArtMap((data as { favorite_commander_art?: unknown }).favorite_commander_art) : null;
  }

  private isMissingFavoriteArtColumn(error: { code?: string; message?: string }): boolean {
    if (error.code !== '42703' && error.code !== 'PGRST204') return false;
    if (!(error.message ?? '').includes('favorite_commander_art')) return false;
    console.warn(
      'Spalte favorite_commander_art fehlt noch - sql/lieblingscommander-artwork-2026-12-16.sql im Supabase-SQL-Editor ausführen.',
    );
    this.favoriteArtAvailable.set(false);
    return true;
  }

  /** false, sobald die Spalte favorite_colors fehlt (Migration nicht gelaufen) - dann gibt es keine Farbwahl. */
  readonly favoriteColorsAvailable = signal(true);

  /** Speichert die Lieblingsfarben des eigenen Profils (in fester Reihenfolge WUBRG, dann C). */
  async setFavoriteColors(colors: string[]): Promise<boolean> {
    const current = this.profile();
    if (!current || !this.favoriteColorsAvailable()) return false;
    const next = sortFavoriteColors(colors);
    const { error } = await supabase.from('profiles').update({ favorite_colors: next }).eq('id', current.id);
    if (error) {
      if (!this.isMissingFavoriteColorsColumn(error)) console.error('Konnte Lieblingsfarben nicht speichern:', error);
      return false;
    }
    this.profile.update((p) => (p ? { ...p, favoriteColors: next } : p));
    return true;
  }

  /** Eigene Abfrage wie beim Artwork: fehlt die Spalte, verschwindet nur die Farbwahl. */
  private async fetchFavoriteColors(userId: string): Promise<string[] | null> {
    if (!this.favoriteColorsAvailable()) return null;
    const { data, error } = await supabase
      .from('profiles')
      .select('favorite_colors')
      .eq('id', userId)
      .maybeSingle();
    if (error) {
      if (!this.isMissingFavoriteColorsColumn(error)) console.error('Konnte Lieblingsfarben nicht laden:', error);
      return null;
    }
    return data ? toColorList((data as { favorite_colors?: unknown }).favorite_colors) : null;
  }

  private isMissingFavoriteColorsColumn(error: { code?: string; message?: string }): boolean {
    if (error.code !== '42703' && error.code !== 'PGRST204') return false;
    if (!(error.message ?? '').includes('favorite_colors')) return false;
    console.warn('Spalte favorite_colors fehlt noch - sql/profil-lieblingsfarben-2026-12-17.sql im Supabase-SQL-Editor ausführen.');
    this.favoriteColorsAvailable.set(false);
    return true;
  }

  /** false, sobald notice_mark_seen() fehlt (sql/hinweise-gesehen-2026-12-22.sql nicht gelaufen). */
  private noticesAvailable = true;

  /**
   * Einmalige Hinweise (neue Rechtstexte, Bracket-Update) je KONTO statt je Gerät (Wunsch des
   * Users, 22.12.2026): true = der Hinweis ist für dieses Konto neu und soll jetzt gezeigt werden.
   * Markiert ihn dabei als gesehen (profiles.seen_notices). Der Merker im localStorage bleibt als
   * schneller Weg und als Rückfall ohne Migration; wer ihn auf einem Gerät schon hat, trägt den
   * Hinweis nur noch am Konto nach, damit er auf den anderen Geräten nicht mehr kommt.
   */
  async claimNotice(noticeId: string, localKey: string): Promise<boolean> {
    let seenHere = false;
    try {
      seenHere = !!localStorage.getItem(localKey);
      localStorage.setItem(localKey, '1');
    } catch {
      return false;
    }
    if (!this.noticesAvailable) return !seenHere;
    const { data, error } = await supabase.rpc('notice_mark_seen', { p_notice: noticeId });
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883' || error.code === '42703') {
        console.warn('Funktion notice_mark_seen fehlt noch - sql/hinweise-gesehen-2026-12-22.sql im Supabase-SQL-Editor ausführen.');
        this.noticesAvailable = false;
      } else {
        console.error('Konnte Hinweis nicht als gesehen speichern:', error);
      }
      return !seenHere;
    }
    return !seenHere && data === true;
  }

  async updateDisplayName(newName: string): Promise<boolean> {
    const trimmed = newName.trim();
    if (!trimmed) return false;

    const current = this.profile();
    if (!current) return false;

    const { error } = await supabase
      .from('profiles')
      .update({ display_name: trimmed })
      .eq('id', current.id);

    if (error) {
      console.error('Konnte Namen nicht ändern:', error);
      return false;
    }

    this.profile.update((p) => (p ? { ...p, displayName: trimmed } : p));
    return true;
  }

  /** Lädt ein neues Profilbild in den "avatars"-Storage-Bucket hoch und verknüpft es mit dem Profil. */
  async uploadAvatar(file: File): Promise<boolean> {
    const current = this.profile();
    if (!current) return false;
    // Gleiches Limit wie bei uploadCustomCardArt()/uploadBackground() - hier zusätzlich zur
    // clientseitigen Prüfung in profile-tab.ts (onAvatarSelected), falls diese Methode künftig
    // von woanders aufgerufen wird.
    if (!file.type.startsWith('image/') || file.size > 10 * 1024 * 1024) return false;

    const image = await shrinkImage(file, UPLOAD_MAX_EDGE.avatar);
    const ext = image.name.split('.').pop() ?? 'jpg';
    const path = `${current.id}/avatar.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(path, image, { upsert: true, contentType: image.type });

    if (uploadError) {
      console.error('Konnte Profilbild nicht hochladen:', uploadError);
      return false;
    }

    const { data } = supabase.storage.from('avatars').getPublicUrl(path);
    // Cache-Busting, sonst zeigt der Browser nach einem erneuten Upload das alte Bild aus dem Cache.
    const avatarUrl = `${data.publicUrl}?t=${Date.now()}`;

    const { error: updateError } = await supabase
      .from('profiles')
      .update({ avatar_url: avatarUrl })
      .eq('id', current.id);

    if (updateError) {
      console.error('Konnte Profilbild-URL nicht speichern:', updateError);
      return false;
    }

    this.profile.update((p) => (p ? { ...p, avatarUrl } : p));
    return true;
  }

  /**
   * Setzt eine fertige Bildadresse als Profilbild - z. B. Scryfalls Artwork-Ausschnitt eines
   * Commanders (siehe avatar-picker/). Kein Upload, dieselbe Spalte wie beim eigenen Bild.
   */
  async setAvatarUrl(avatarUrl: string): Promise<boolean> {
    const current = this.profile();
    if (!current) return false;
    const { error } = await supabase.from('profiles').update({ avatar_url: avatarUrl }).eq('id', current.id);
    if (error) {
      console.error('Konnte Profilbild-URL nicht speichern:', error);
      return false;
    }
    this.profile.update((p) => (p ? { ...p, avatarUrl } : p));
    return true;
  }

  /**
   * Sammelt die eigenen Daten für den Selbstbedienungs-Export (Art. 20 DSGVO) und liefert sie als
   * einfaches JSON-Objekt - der Aufrufer bietet es zum Download an (siehe profile-tab.ts). Deckt
   * die Kern-Tabellen ab, bei denen die Zuordnung zum eigenen Account eindeutig ist: eigenes
   * Profil, eigene Spieler-Zeilen (players.user_id, gruppenübergreifend), selbst besessene Decks
   * (decks.user_id - Decks virtueller Spieler laufen bewusst NICHT mit, die gehören administrativ
   * zur Gruppe statt direkt zum Account), zugehörige Kartenlisten/Änderungshistorie,
   * Match-Teilnahmen inkl. der jeweiligen Match-Daten sowie Turnier-Teilnahmen. RLS sorgt ohnehin
   * dafür, dass jede Abfrage nur Zeilen liefert, auf die der eingeloggte Account Zugriff hat.
   */
  async exportMyData(): Promise<Record<string, unknown>> {
    const userId = this.auth.currentUser()?.id;
    if (!userId) return {};

    const [{ data: profileRow }, { data: playerRows }] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
      supabase.from('players').select('*').eq('user_id', userId),
    ]);
    const playerIds = (playerRows ?? []).map((p: any) => p.id);

    const [{ data: ownedDecks }, { data: matchParticipations }, { data: tournamentParticipations }, { data: tournamentMatchParticipations }] =
      await Promise.all([
        supabase.from('decks').select('*').eq('user_id', userId),
        playerIds.length
          ? supabase.from('match_players').select('*, matches (*)').in('player_id', playerIds)
          : Promise.resolve({ data: [] as any[] }),
        playerIds.length
          ? supabase.from('tournament_participants').select('*').in('player_id', playerIds)
          : Promise.resolve({ data: [] as any[] }),
        playerIds.length
          ? supabase.from('tournament_match_players').select('*').in('player_id', playerIds)
          : Promise.resolve({ data: [] as any[] }),
      ]);
    const deckIds = (ownedDecks ?? []).map((d: any) => d.id);

    const [{ data: deckCards }, { data: deckChangeLog }] = await Promise.all([
      deckIds.length ? supabase.from('deck_cards').select('*').in('deck_id', deckIds) : Promise.resolve({ data: [] as any[] }),
      deckIds.length ? supabase.from('deck_change_log').select('*').in('deck_id', deckIds) : Promise.resolve({ data: [] as any[] }),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      profile: profileRow,
      players: playerRows,
      decks: ownedDecks,
      deckCards,
      deckChangeLog,
      matchParticipations,
      tournamentParticipations,
      tournamentMatchParticipations,
    };
  }

  /** Lädt die öffentlich sichtbaren Profildaten eines beliebigen Users (nur lesend, keine Bearbeitung). */
  async loadPublicProfile(
    userId: string
  ): Promise<{
    displayName: string;
    avatarUrl: string | null;
    favoriteCommanders: string[];
    favoriteCommanderArt: FavoriteCommanderArtMap;
    favoriteColors: string[];
  } | null> {
    const [{ data, error }, art, colors] = await Promise.all([
      supabase
        .from('profiles')
        .select('display_name, avatar_url, favorite_commanders')
        .eq('id', userId)
        .maybeSingle(),
      this.fetchFavoriteArt(userId),
      this.fetchFavoriteColors(userId),
    ]);

    if (!error && data) {
      return {
        displayName: data.display_name,
        avatarUrl: data.avatar_url,
        favoriteCommanders: data.favorite_commanders ?? [],
        favoriteCommanderArt: art ?? {},
        favoriteColors: colors ?? [],
      };
    }

    // Ohne Login (und je nach RLS auch für Fremde) ist profiles gesperrt - dann über die
    // SECURITY-DEFINER-Funktion public_profile() (sql/oeffentliches-profil-2026-09-23.sql), die
    // nur Name, Avatar und Lieblingscommander herausgibt. Gebraucht wird das, weil die Deck-Suche
    // unter jedem Deck auf das Profil des Besitzers verlinkt, auch für nicht eingeloggte Besucher.
    const rpc = await supabase.rpc('public_profile', { p_user_id: userId });
    const row = ((rpc.data as PublicProfileRow[] | null) ?? [])[0];
    if (rpc.error || !row) {
      console.error('Konnte Profil nicht laden:', error ?? rpc.error);
      return null;
    }

    return {
      displayName: row.display_name ?? '',
      avatarUrl: row.avatar_url,
      favoriteCommanders: row.favorite_commanders ?? [],
      favoriteCommanderArt: toArtMap(row.favorite_commander_art),
      favoriteColors: toColorList(row.favorite_colors),
    };
  }
}

/** Liest eine gespeicherte Artwork-Zuordnung defensiv ein (nur Einträge mit Bildadresse). */
function toArtMap(raw: unknown): FavoriteCommanderArtMap {
  if (!raw || typeof raw !== 'object') return {};
  const out: FavoriteCommanderArtMap = {};
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    const v = value as { imageUrl?: unknown; backImageUrl?: unknown } | null;
    if (v && typeof v.imageUrl === 'string') {
      out[name] = { imageUrl: v.imageUrl, backImageUrl: typeof v.backImageUrl === 'string' ? v.backImageUrl : null };
    }
  }
  return out;
}

/** Reihenfolge der Lieblingsfarben, wie Magic Farben üblicherweise nennt. */
export const FAVORITE_COLOR_ORDER = ['W', 'U', 'B', 'R', 'G', 'C'] as const;

function sortFavoriteColors(colors: readonly string[]): string[] {
  return FAVORITE_COLOR_ORDER.filter((c) => colors.includes(c));
}

/** Liest gespeicherte Farben defensiv ein (nur bekannte Buchstaben, feste Reihenfolge). */
function toColorList(raw: unknown): string[] {
  return Array.isArray(raw) ? sortFavoriteColors(raw.filter((c): c is string => typeof c === 'string')) : [];
}

/** Rohform einer Zeile aus public_profile(). */
interface PublicProfileRow {
  display_name: string | null;
  avatar_url: string | null;
  favorite_commanders: string[] | null;
  /** Erst ab sql/lieblingscommander-artwork-2026-12-16.sql. */
  favorite_commander_art?: unknown;
  /** Erst ab sql/profil-lieblingsfarben-2026-12-17.sql. */
  favorite_colors?: unknown;
}
