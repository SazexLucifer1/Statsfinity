import { Injectable, inject } from '@angular/core';
import { sleep, normalizeCardName } from './array-utils';
import { EffectSelection, effectSelectionActive, effectSelectionQuery } from './card-effect-filters';
import { foldCardText } from './card-search-text';
import { ColorSelection } from './color-filter-match';
import { ArtLanguageService } from './art-language.service';
import { CustomCommanderService } from './custom-commander.service';
import { ArtLang } from './art-languages';
import { DeckFormat, SCRYFALL_FORMAT } from './models';
import { supabase } from './supabase.client';
import { typeFilterQuery } from './ui/type-filter/type-filter';
import { statFilterQuery } from './ui/stat-filter/stat-filter';

/**
 * Eigene (selbst erstellte) Commander zuerst - die tippt man gezielt, und unter zwölf
 * Scryfall-Treffern fände man sie sonst nicht. Doppelte Namen nur einmal.
 */
function mitEigenenCommandern(custom: string[], scryfall: string[]): string[] {
  const seen = new Set(custom.map((n) => n.toLowerCase()));
  return [...custom, ...scryfall.filter((n) => !seen.has(n.toLowerCase()))].slice(0, 12);
}

export interface ScryfallCard {
  name: string;
  /**
   * Gedruckter Name des angezeigten Drucks ("Sonnenring"), nur bei nicht-englischer
   * Artwork-Sprache. Reine Anzeige - gerechnet wird immer mit `name`.
   */
  printedName?: string;
  imageUrl?: string;
  typeLine?: string;
  cmc?: number;
  manaCost?: string;
  colorIdentity?: string[];
  /**
   * Farben, die die Karte an Mana erzeugen kann (W/U/B/R/G/C); fehlt bei Karten ohne Mana.
   * Grundlage der Manaquellen-Verteilung.
   */
  producedMana?: string[];
  /** Teil der offiziellen Commander-Bracket-"Game Changers"-Liste (von Scryfall selbst gepflegt). */
  gameChanger?: boolean;
  oracleText?: string;
  /** Native Scryfall-Fähigkeiten-Liste ("Flying", "Lifelink", ...) - kein Tagger-Tag, kommt direkt mit jeder Karte. */
  keywords?: string[];
  /**
   * Nur bei echten Doppelkarten (Transform/MDFC) mit eigenem Rückseitenbild, nicht bei
   * Adventure/Split.
   */
  backImageUrl?: string;
  backTypeLine?: string;
  /** Regeltext der Rückseite (Transform/Modal-DFC) - z. B. ob ein MDFC-Land getappt kommt. */
  backOracleText?: string;
  /** Von Scryfall mitgelieferte verwandte Karten (u.a. Marken, die diese Karte erzeugt) - component "token" ist der für den Marken-Scan relevante Fall. */
  allParts?: { id: string; component: string; name: string; typeLine?: string }[];
  /**
   * Scryfalls druckübergreifende ID - bei Marken nötig, weil viele verschiedene Marken gleich
   * heißen.
   */
  oracleId?: string;
}

/** Ein Eintrag im Vorschlags-Dropdown der Kartensuche. */
export interface CardSuggestion {
  /** Englischer Kartenname - damit arbeitet die App weiter (Decklisten, Statistik, Scryfall). */
  name: string;
  /** Gedruckter Name, über den der Treffer gefunden wurde ("Sonnenring") - nur zur Anzeige. */
  printedName?: string;
}

export interface ScryfallPrinting {
  id: string;
  setName: string;
  setCode: string;
  /** Sammlernummer, z. B. "255" - für die Suche in der Artwork-Auswahl. */
  collectorNumber: string;
  releasedAt: string | null;
  imageUrl: string | null;
  /** Rückseite doppelseitiger Karten (nur wenn der Druck zwei Bildseiten hat), sonst null. */
  backImageUrl?: string | null;
}

export interface ScryfallSet {
  id: string;
  code: string;
  name: string;
  released_at?: string;
  set_type?: string;
  /** Karten im Set - für den Fortschritt "12 / 281" in der Sammlung. */
  card_count?: number;
}

/** Welche der 5 Partner-Commander-Mechaniken eine Karte trägt - siehe ScryfallService.partnerProfile(). */
interface PartnerProfile {
  plainPartner: boolean;
  partnerWithName: string | null;
  partnerDesignator: string | null;
  friendsForever: boolean;
  chooseBackground: boolean;
  isBackground: boolean;
  doctorsCompanion: boolean;
  isTimeLordDoctor: boolean;
}

const API = 'https://api.scryfall.com';

/**
 * Suchfelder, die an einem Druck hängen statt an der Karte (Scryfall-Syntax in Klammern):
 * Künstler (a:), Artwork-Tag aus Scryfalls Tagger (art:, beschreibt, was auf dem Bild zu sehen
 * ist), Flavortext (ft:) und Lore (lore: - Name, Flavortext und Regeltext zusammen, wie Scryfalls
 * „Lore Finder"). Leere Felder zählen nicht.
 */
export interface PrintSearch {
  artist?: string;
  artTag?: string;
  flavor?: string;
  lore?: string;
}

export const EMPTY_PRINT_SEARCH: PrintSearch = {};

export function printSearchActive(search: PrintSearch | undefined): boolean {
  return printSearchQuery(search).length > 0;
}

/** Art eines Flavor-Themas für Bracket 1: Artwork-Tag oder Wort im Flavortext. */
export type FlavorThemeKind = 'art' | 'ft';

/**
 * Flavor-Thema als gespeichertes Scryfall-Glied (decks.flavor_theme), dieselbe Schreibweise wie
 * die Kartensuche (printSearchQuery). Leerer Begriff → null.
 */
export function flavorThemeClause(kind: FlavorThemeKind, term: string): string | null {
  const teile = printSearchQuery(kind === 'art' ? { artTag: term } : { flavor: term });
  return teile[0] ?? null;
}

/** Gegenrichtung für das Eingabefeld: "art:foot" → { kind: 'art', term: 'foot' }. */
export function parseFlavorTheme(theme: string | null): { kind: FlavorThemeKind; term: string } {
  if (!theme) return { kind: 'art', term: '' };
  const kind: FlavorThemeKind = theme.startsWith('ft:') ? 'ft' : 'art';
  return { kind, term: theme.slice(theme.indexOf(':') + 1).replace(/"/g, '') };
}

/** Die Scryfall-Glieder zu einer PrintSearch, ohne leere Felder. */
export function printSearchQuery(search: PrintSearch | undefined): string[] {
  if (!search) return [];
  const text = (v: string | undefined) => v?.trim().replace(/"/g, '') ?? '';
  // Tags schreibt Scryfall klein und mit Bindestrich ("full-moon"), getippt wird "full moon".
  const tag = (search.artTag ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const teile: string[] = [];
  if (text(search.artist)) teile.push(`a:"${text(search.artist)}"`);
  if (tag) teile.push(`art:${tag}`);
  if (text(search.flavor)) teile.push(`ft:"${text(search.flavor)}"`);
  if (text(search.lore)) teile.push(`lore:"${text(search.lore)}"`);
  return teile;
}

@Injectable({ providedIn: 'root' })
export class ScryfallService {
  private readonly artLang = inject(ArtLanguageService);
  private readonly customCommanders = inject(CustomCommanderService);

  private cachedSets: ScryfallSet[] | null = null;

  /**
   * Cache je (Sprache, Vorderseitenname) für druckeInSprache(): Rohdruck oder null = "in dieser
   * Sprache nicht gedruckt" (das null spart die meisten Wiederholungsanfragen).
   */
  private readonly druckCache = new Map<string, unknown | null>();

  private buildHeaders(): HeadersInit {
    return {
      Accept: 'application/json',
      'User-Agent': 'MTG-App/1.0',
    };
  }

  /**
   * Fetch mit Wiederholung und wachsender Pause bei JEDEM Fehler: Scryfalls 429 kommt ohne
   * CORS-Header und ist im Browser nicht von anderen Fehlern zu unterscheiden.
   */
  async fetchWithRetry(url: string, retries = 2, init?: RequestInit): Promise<Response | null> {
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (init?.signal?.aborted) return null;
      try {
        const res = await fetch(url, { ...init, headers: { ...this.buildHeaders(), ...init?.headers } });
        if (res.ok || res.status === 404) return res;
      } catch {
        // Von Scryfall geblockte 429-Antworten kommen als Promise-Rejection an - abfangen und unten erneut versuchen.
      }
      // Abgebrochen (es wurde weitergetippt): nicht warten und nicht wiederholen.
      if (init?.signal?.aborted) return null;
      if (attempt < retries) await sleep(3000 * (attempt + 1));
    }
    return null;
  }

  /** Liefert alle Sets (caching) */
  async allSets(): Promise<ScryfallSet[]> {
    if (this.cachedSets) return this.cachedSets;
    try {
      const res = await fetch(`${API}/sets`, {
        headers: this.buildHeaders(),
      });
      if (!res.ok) return [];
      const data = await res.json();
      this.cachedSets = (data.data ?? []) as ScryfallSet[];
      return this.cachedSets;
    } catch {
      return [];
    }
  }

  private cachedCreatureTypes: string[] | null = null;

  /**
   * Katalog aller Kreaturtypen (/catalog/creature-types), alphabetisch, zwischengespeichert wie
   * allSets().
   */
  async creatureTypes(): Promise<string[]> {
    if (this.cachedCreatureTypes) return this.cachedCreatureTypes;
    const res = await this.fetchWithRetry(`${API}/catalog/creature-types`);
    if (!res?.ok) return [];
    const data = await res.json();
    this.cachedCreatureTypes = ((data.data as string[]) ?? []).slice().sort((a, b) => a.localeCompare(b));
    return this.cachedCreatureTypes;
  }

  /** Entfernt Apostrophe/Akzente, damit z.B. "Baldurs" auch "Baldur's" findet. */
  private normalizeForSearch(text: string): string {
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '') // Akzente entfernen (é -> e)
      .replace(/['’‘´`]/g, '');        // alle Apostroph-Varianten entfernen
  }

  /**
   * Set-Typen, die als Draft-/Play-Booster verkauft werden (ohne Token-, Promo-, Precon-,
   * Duel-Deck- und Alchemy-Sets).
   */
  private readonly DRAFTABLE_SET_TYPES = new Set(['core', 'expansion', 'draft_innovation', 'masters']);

  private isDraftable(set: ScryfallSet): boolean {
    return this.DRAFTABLE_SET_TYPES.has(set.set_type ?? '');
  }

  /** Suche Sets über die Scryfall-Sets-Liste. Name/Code und Jahr arbeiten unabhängig voneinander. */
  async searchSets(query: string, year?: number | null): Promise<ScryfallSet[]> {
    const normalizedQuery = this.normalizeForSearch(query.trim());
    const normalizedYear = year === null || year === undefined || Number.isNaN(Number(year)) ? null : Number(year);

    const sets = await this.allSets();
    let filtered = sets.filter((set) => this.isDraftable(set));

    if (normalizedQuery) {
      filtered = filtered.filter((set) => {
        const haystack = this.normalizeForSearch(`${set.name} ${set.code}`);
        return haystack.includes(normalizedQuery);
      });
    }

    if (normalizedYear !== null) {
      filtered = filtered.filter((set) => {
        if (!set.released_at) return false;
        return new Date(set.released_at).getFullYear() === normalizedYear;
      });
    }

    return filtered.slice(0, 30);
  }

  /**
   * Autovervollständigung für Commander (is:commander = Regel 903.3). Englische Namen direkt,
   * zusätzlich über gedruckte Namen (Deutsch); geliefert wird der englische Name.
   */
  async autocomplete(query: string): Promise<string[]> {
    const [custom, scryfall] = await Promise.all([this.customCommanders.search(query), this.autocompleteScryfall(query)]);
    return mitEigenenCommandern(custom, scryfall);
  }

  private async autocompleteScryfall(query: string): Promise<string[]> {
    if (query.trim().length < 2) return [];
    try {
      const eigene = await this.namenAusIndex(query, 'commander');
      if (eigene) return eigene.map((treffer) => treffer.name);
      const english =
        (await this.namenAusCache(query, 'commander')) ?? (await this.searchCommanderNamesByName(query));
      if (english.length >= 5) return english;

      // Wenige/keine englischen Treffer: zusätzlich deutsche gedruckte Namen durchsuchen
      const german = await this.searchGermanPrintedNames(query);
      return [...new Set([...english, ...german])].slice(0, 12);
    } catch {
      return [];
    }
  }

  /**
   * Wie autocomplete(), aber inkl. Backgrounds (die sind selbst nicht is:commander) - für den
   * zweiten Commander.
   */
  async autocompleteSecondCommander(query: string): Promise<string[]> {
    const [custom, scryfall] = await Promise.all([
      this.customCommanders.search(query),
      this.autocompleteSecondCommanderScryfall(query),
    ]);
    return mitEigenenCommandern(custom, scryfall);
  }

  private async autocompleteSecondCommanderScryfall(query: string): Promise<string[]> {
    if (query.trim().length < 2) return [];
    try {
      const eigene = await this.namenAusIndex(query, 'commanderOrBackground');
      if (eigene) return eigene.map((treffer) => treffer.name);
      const english =
        (await this.namenAusCache(query, 'commanderOrBackground')) ??
        (await this.searchCommanderNamesByName(query, true));
      if (english.length >= 5) return english;

      const german = await this.searchGermanPrintedNames(query, 'commanderOrBackground');
      return [...new Set([...english, ...german])].slice(0, 12);
    } catch {
      return [];
    }
  }

  /**
   * Autovervollständigung für jede Karte über Scryfalls Endpoint (nur englisch), bei wenigen
   * Treffern zusätzlich über gedruckte Namen. Liefert englischen und gedruckten Namen. Die Suche
   * nach gedruckten Namen dauert Sekunden - `onPartial` bekommt die englischen Treffer vorher.
   */
  async autocompleteAnyCard(query: string, progress: SearchProgress<CardSuggestion> = {}): Promise<CardSuggestion[]> {
    if (query.trim().length < 2) return [];
    const eigene = await this.namenAusIndex(query, 'any', progress.signal);
    if (progress.signal?.aborted) return [];
    if (eigene) return eigene;
    const english = await this.englischeNamen(query, progress.signal);
    if (progress.signal?.aborted) return [];
    const vorschlaege: CardSuggestion[] = english.map((name) => ({ name }));
    if (english.length >= 5) return vorschlaege;
    if (vorschlaege.length > 0) progress.onPartial?.([...vorschlaege]);

    const gedruckt = await this.searchPrintedNames(query, 'any', progress.signal);
    const bekannt = new Set(english.map((name) => name.toLowerCase()));
    for (const vorschlag of gedruckt) {
      if (bekannt.has(vorschlag.name.toLowerCase())) continue;
      bekannt.add(vorschlag.name.toLowerCase());
      vorschlaege.push(vorschlag);
    }
    return vorschlaege.slice(0, 12);
  }

  /**
   * Englische Namen zu einem Teilwort: zuerst der eigene Karten-Cache. Der liest die ganze Tabelle
   * und braucht nach einer Pause mehrere Sekunden - antwortet er nicht in NAME_CACHE_HEAD_START_MS
   * oder findet nichts, fragt die App zusätzlich Scryfall, und die erste Antwort mit Treffern gilt.
   */
  private async englischeNamen(query: string, signal?: AbortSignal): Promise<string[]> {
    const cache = this.namenAusCache(query, 'any', signal).catch(() => null);
    const vorsprung = await Promise.race([cache, sleep(NAME_CACHE_HEAD_START_MS).then(() => null)]);
    if (vorsprung || signal?.aborted) return vorsprung ?? [];

    const live = this.scryfallNamen(query, signal);
    const treffer = async (quelle: Promise<string[] | null>) => {
      const namen = await quelle;
      if (!namen?.length) throw new Error('keine Treffer');
      return namen;
    };
    return Promise.any([treffer(cache), treffer(live)]).catch(() => []);
  }

  /** Scryfalls Namensvorschläge (nur englisch, höchstens 20) - die schnellste Abfrage dort. */
  private async scryfallNamen(query: string, signal?: AbortSignal): Promise<string[]> {
    const res = await this.fetchWithRetry(
      `${API}/cards/autocomplete?q=${encodeURIComponent(query.trim())}`,
      2,
      { signal }
    );
    if (!res?.ok) return [];
    try {
      return ((await res.json()).data as string[]) ?? [];
    } catch {
      return []; // während des Lesens abgebrochen
    }
  }

  /** false, sobald die Funktion card_name_search() fehlt (sql/eigene-kartensuche-2026-12-22.sql). */
  private namenIndexVerfuegbar = true;

  /**
   * Englische und deutsche Namen aus dem eigenen Suchindex, beides in einer schnellen Abfrage.
   * null = nichts gefunden, nicht verfügbar oder (bei einer dritten Artwork-Sprache, deren Namen
   * der Index nicht kennt) zu wenige Treffer - dann der Weg über Scryfall.
   */
  private async namenAusIndex(
    query: string,
    kind: 'any' | 'commander' | 'commanderOrBackground',
    signal?: AbortSignal
  ): Promise<CardSuggestion[] | null> {
    const text = foldCardText(query);
    if (!this.namenIndexVerfuegbar || text.length < 2) return null;
    const anfrage = supabase.rpc('card_name_search', { p_text: text, p_kind: kind, p_limit: 12 });
    const { data, error } = await (signal ? anfrage.abortSignal(signal) : anfrage);
    if (error) {
      if (['PGRST202', '42883', '42P01'].includes(error.code)) this.namenIndexVerfuegbar = false;
      return null;
    }
    const treffer = ((data ?? []) as { name: string; printed_de: string | null }[]).map((zeile) => ({
      name: zeile.name,
      printedName: zeile.printed_de ?? undefined,
    }));
    const genug = ['de', 'en'].includes(this.artLang.lang()) ? 1 : 5;
    return treffer.length >= genug ? treffer : null;
  }

  /** false, sobald die Funktion card_name_suggestions() fehlt - dann nur noch Scryfall. */
  private namenCacheVerfuegbar = true;

  /**
   * Englische Kartennamen aus dem nächtlichen Karten-Cache (sql/karten-cache-ausbau-2026-10-22.sql),
   * Treffer am Wortanfang zuerst. null = nichts gefunden oder nicht verfügbar - dann wie bisher
   * Scryfall: frische Spoiler kennt der Cache noch nicht, und bis zum ersten Nachtlauf nach der
   * Migration ist die Commander-Liste leer.
   */
  private async namenAusCache(
    query: string,
    kind: 'any' | 'commander' | 'commanderOrBackground',
    signal?: AbortSignal
  ): Promise<string[] | null> {
    if (!this.namenCacheVerfuegbar) return null;
    const anfrage = supabase.rpc('card_name_suggestions', {
      p_query: query.trim(),
      p_kind: kind,
      p_limit: 12,
    });
    const { data, error } = await (signal ? anfrage.abortSignal(signal) : anfrage);
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883' || error.code === '42P01') {
        this.namenCacheVerfuegbar = false;
      }
      return null;
    }
    const namen = ((data ?? []) as { name: string }[]).map((zeile) => zeile.name);
    return namen.length > 0 ? namen : null;
  }

  /** Sucht englische Kartennamen, die als Commander erlaubt sind (Regel 903.3). */
  private async searchCommanderNamesByName(query: string, includeBackgrounds = false): Promise<string[]> {
    const safeQuery = query.trim().replace(/"/g, '');
    if (!safeQuery) return [];
    const legality = includeBackgrounds ? '(is:commander or type:background)' : 'is:commander';
    const q = encodeURIComponent(`${legality} name:"${safeQuery}"`);
    const res = await this.fetchWithRetry(`${API}/cards/search?q=${q}&unique=cards&order=name`);
    if (!res?.ok) return [];
    const data = await res.json();
    return ((data.data as { name: string }[]) ?? []).map((c) => c.name).slice(0, 12);
  }

  /**
   * Karte per Name (auch deutsch); geliefert wird immer der englische Druck (englischerDruck()).
   */
  async findCard(name: string): Promise<ScryfallCard | null> {
    if (!name.trim()) return null;

    // Fuzzy-Suche matcht auch viele gedruckte fremdsprachige Namen
    const res = await this.fetchWithRetry(`${API}/cards/named?fuzzy=${encodeURIComponent(name)}`);
    if (res?.ok) {
      return this.einzelnInKartensprache(await res.json());
    }

    // Fallback: exakte Suche über gedruckte Namen in beliebiger Sprache
    const q = encodeURIComponent(`lang:any !"${name}"`);
    const searchRes = await this.fetchWithRetry(`${API}/cards/search?q=${q}&unique=cards`);
    if (searchRes?.ok) {
      const data = await searchRes.json();
      if (data.data?.length > 0) {
        return this.einzelnInKartensprache(data.data[0]);
      }
    }
    return null;
  }

  /** inKartensprache() für ein einzelnes Scryfall-Rohobjekt. */
  private async einzelnInKartensprache(roh: any): Promise<ScryfallCard> {
    const [karte] = await this.inKartensprache(
      [this.toCard(roh)],
      [roh?.lang as string | undefined]
    );
    return karte;
  }

  /**
   * Löst unsaubere Kandidaten ("Sovereign Okinec Ahau +1/+1 Markendeck") zu einem Commander-Namen
   * auf: schneidet Wörter vom Ende ab und sucht je Länge Commander, erst englisch, dann deutsch;
   * bricht beim ersten Treffer ab. Englische Treffer zählen nur, wenn ihr Name mit dem Ausschnitt
   * BEGINNT (Scryfalls name: ist eine Teilstring-Suche). Zuletzt Fuzzy-Suche für Tippfehler.
   */
  async resolveCommanderCandidate(candidate: string): Promise<string | null> {
    const words = candidate.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return null;

    // Nacheinander mit Pause, sonst greift Scryfalls Rate-Limit.
    for (let len = words.length; len >= 1; len--) {
      const attempt = words.slice(0, len).join(' ');
      const normalizedAttempt = normalizeCardName(attempt);

      const english = await this.searchCommanderNamesByName(attempt);
      const englishMatch = english.find((name) => normalizeCardName(name).startsWith(normalizedAttempt));
      if (englishMatch) return englishMatch;
      await sleep(400);

      const german = await this.searchGermanPrintedNames(attempt);
      if (german.length > 0) return german[0];
      await sleep(400);
    }

    const fuzzy = await this.findCard(candidate);
    return fuzzy?.name ?? null;
  }

  /**
   * Sucht gedruckte deutsche Namen und liefert englische. `scope`: nur Commander,
   * Commander+Backgrounds oder jede Karte. Unter lang:de vergleicht name:"..." den gedruckten
   * Namen.
   */
  private async searchGermanPrintedNames(
    query: string,
    scope: 'commander' | 'commanderOrBackground' | 'any' = 'commander'
  ): Promise<string[]> {
    return (await this.searchPrintedNames(query, scope)).map((vorschlag) => vorschlag.name);
  }

  /**
   * Wie searchGermanPrintedNames(), liefert zusätzlich den gedruckten Namen fürs Dropdown (wer
   * "Sonnenring" tippt, will das lesen).
   */
  private async searchPrintedNames(
    query: string,
    scope: 'commander' | 'commanderOrBackground' | 'any' = 'commander',
    signal?: AbortSignal
  ): Promise<CardSuggestion[]> {
    const safeQuery = query.trim().replace(/"/g, '');
    if (!safeQuery) return [];
    const legality =
      scope === 'any' ? '' : scope === 'commanderOrBackground' ? '(is:commander or type:background) ' : 'is:commander ';
    const sprachklausel = this.gedruckteSuchsprachen()
      .map((lang) => `lang:${lang} name:"${safeQuery}"`)
      .join(' or ');
    const q = encodeURIComponent(`${legality}(${sprachklausel})`);
    const res = await this.fetchWithRetry(`${API}/cards/search?q=${q}&unique=cards&order=name`, 2, { signal });
    if (!res?.ok) return [];
    const data = await res.json().catch(() => ({})); // während des Lesens abgebrochen
    return ((data.data as any[]) ?? [])
      .map((c) => ({ name: c.name as string, printedName: c.printed_name as string | undefined }))
      .slice(0, 12);
  }

  /**
   * Sprachen für die Suche nach gedruckten Namen: immer Deutsch, dazu die Artwork-Sprache - in
   * einer Anfrage.
   */
  private gedruckteSuchsprachen(): ArtLang[] {
    const art = this.artLang.lang();
    return art === 'de' || art === 'en' ? ['de'] : ['de', art];
  }
  /**
   * Kartendaten für viele Namen per Collection-Endpoint (75 je Anfrage). Nicht gefundene Karten
   * fehlen einfach. `failed` sammelt Namen, deren Anfrage scheiterte (Rate-Limit) - die dürfen
   * nicht als "gibt es nicht" gecacht werden.
   */
  async findCardsBulk(names: string[], failed?: Set<string>): Promise<Map<string, ScryfallCard>> {
    const unique = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
    const result = new Map<string, ScryfallCard>();

    // Der Endpoint matcht Doppelkarten nur über die Vorderseite; abgelegt wird unter dem vollen
    // Namen.
    const frontFaceName = (name: string) => name.split(' // ')[0].trim();
    // normalizeCardName() wegen abweichender Apostroph-Varianten zwischen Scryfall und Importen.
    const searchNameToOriginal = new Map<string, string>();
    for (const name of unique) {
      searchNameToOriginal.set(normalizeCardName(frontFaceName(name)), name);
    }
    const searchNames = [...new Set(unique.map(frontFaceName))];

    const chunks: string[][] = [];
    for (let i = 0; i < searchNames.length; i += 75) chunks.push(searchNames.slice(i, i + 75));

    // Chunks parallel statt nacheinander abfragen - bei größeren Decks/Kartenlisten (mehr als ein
    // Chunk) spart das spürbar Zeit, da jeder Chunk ein eigener, unabhängiger Request ist.
    await Promise.all(
      chunks.map(async (chunk) => {
        const res = await this.fetchWithRetry(`${API}/cards/collection`, 2, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifiers: chunk.map((name) => ({ name })) }),
        });
        if (!res?.ok) {
          // Chunk übersprungen (auch nach Wiederholungen fehlgeschlagen) - betroffene Karten bleiben einfach ohne Bild.
          for (const name of chunk) failed?.add(searchNameToOriginal.get(normalizeCardName(name)) ?? name);
          return;
        }
        const data = await res.json();
        for (const card of (data.data as any[]) ?? []) {
          const original = searchNameToOriginal.get(normalizeCardName(frontFaceName(card.name as string)));
          const key = original?.toLowerCase() ?? (card.name as string).toLowerCase();
          result.set(key, this.toCard(card));
        }
      })
    );

    // Der Endpoint liefert englisch; bei anderer Artwork-Sprache werden die Bilder gebündelt
    // getauscht (auf Englisch ohne Zusatzanfrage).
    return this.karteMapInKartensprache(result);
  }

  /** inKartensprache() für eine fertige Name->Karte-Map (Reihenfolge und Schlüssel bleiben). */
  async karteMapInKartensprache(
    karten: Map<string, ScryfallCard>
  ): Promise<Map<string, ScryfallCard>> {
    if (this.artLang.lang() === 'en' || karten.size === 0) return karten;
    const schluessel = [...karten.keys()];
    const uebersetzt = await this.inKartensprache(schluessel.map((k) => karten.get(k)!));
    const ergebnis = new Map<string, ScryfallCard>();
    schluessel.forEach((k, i) => ergebnis.set(k, uebersetzt[i]));
    return ergebnis;
  }

  /**
   * Lädt genau die per Set + Sammelnummer benannten Drucke ("Sol Ring (SOC) 128") fürs gewählte
   * Artwork. Zugeordnet über den zurückgegebenen Kartennamen, nicht das Set-Kürzel (Scryfall
   * antwortet mit dem kanonischen Set). Falsche Nummern fehlen einfach. Schlüssel: übergebener Name
   * klein.
   */
  async findPrintingsBySetAndNumber(
    requests: { name: string; setCode: string; collectorNumber: string }[]
  ): Promise<Map<string, ScryfallCard>> {
    const result = new Map<string, ScryfallCard>();
    const frontFaceName = (name: string) => name.split(' // ')[0].trim();

    const searchNameToOriginal = new Map<string, string>();
    const identifiers = new Map<string, { set: string; collector_number: string }>();
    for (const { name, setCode, collectorNumber } of requests) {
      const set = setCode.trim().toLowerCase();
      const collector_number = collectorNumber.trim().toLowerCase();
      if (!name.trim() || !set || !collector_number) continue;
      searchNameToOriginal.set(normalizeCardName(frontFaceName(name)), name);
      identifiers.set(`${set}|${collector_number}`, { set, collector_number });
    }

    const alle = [...identifiers.values()];
    const chunks: { set: string; collector_number: string }[][] = [];
    for (let i = 0; i < alle.length; i += 75) chunks.push(alle.slice(i, i + 75));

    await Promise.all(
      chunks.map(async (chunk) => {
        const res = await this.fetchWithRetry(`${API}/cards/collection`, 2, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifiers: chunk }),
        });
        // Fehlgeschlagen oder unbekannter Druck: kein Fehler, der Aufrufer nimmt dann das Bild
        // aus der Namenssuche.
        if (!res?.ok) return;
        const data = await res.json();
        for (const card of (data.data as any[]) ?? []) {
          const original = searchNameToOriginal.get(normalizeCardName(frontFaceName(card.name as string)));
          if (!original) continue;
          result.set(original.toLowerCase(), this.toCard(card));
        }
      })
    );

    return result;
  }

  /**
   * Druck-IDs zu Set + Sammlernummer (z. B. aus CubeCobras CSV-Export), gebündelt zu je 75 über
   * /cards/collection. Schlüssel "set/nummer" in Kleinbuchstaben; was Scryfall nicht kennt, fehlt.
   * `aliases` sind Alternativnamen des Drucks (flavor_name, z. B. "Thunderjaw" für Meteor Golem
   * aus einem Secret Lair) - unter denen führen Cube-Seiten die Karte oft.
   */
  async printsBySetNumber(
    prints: { set: string; collectorNumber: string }[]
  ): Promise<Map<string, { id: string; name: string; aliases: string[] }>> {
    const result = new Map<string, { id: string; name: string; aliases: string[] }>();
    for (let i = 0; i < prints.length; i += 75) {
      const chunk = prints.slice(i, i + 75);
      const res = await this.fetchWithRetry(`${API}/cards/collection`, 2, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifiers: chunk.map((p) => ({ set: p.set, collector_number: p.collectorNumber })),
        }),
      });
      if (!res?.ok) continue;
      const data = await res.json();
      for (const card of (data.data as any[]) ?? []) {
        const aliases = [
          card.flavor_name,
          card.printed_name,
          ...((card.card_faces as any[]) ?? []).flatMap((f) => [f.flavor_name, f.printed_name]),
        ].filter((n): n is string => !!n);
        result.set(`${card.set}/${card.collector_number}`.toLowerCase(), {
          id: card.id as string,
          name: card.name as string,
          aliases,
        });
      }
    }
    return result;
  }

  /** Kartendaten für viele Scryfall-IDs (z. B. Marken aus all_parts), eindeutig statt per Name. */
  async findCardsByIds(ids: string[]): Promise<Map<string, ScryfallCard>> {
    const unique = [...new Set(ids.filter(Boolean))];
    const result = new Map<string, ScryfallCard>();

    const chunks: string[][] = [];
    for (let i = 0; i < unique.length; i += 75) chunks.push(unique.slice(i, i + 75));

    await Promise.all(
      chunks.map(async (chunk) => {
        const res = await this.fetchWithRetry(`${API}/cards/collection`, 2, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifiers: chunk.map((id) => ({ id })) }),
        });
        if (!res?.ok) return;
        const data = await res.json();
        for (const card of (data.data as any[]) ?? []) {
          result.set(card.id as string, this.toCard(card));
        }
      })
    );

    return result;
  }

  /** Suchglieder für searchCards() und browseCards() - eine Fassung der Filter-Übersetzung. */
  private searchParts(
    trimmed: string,
    creatureType: string | undefined,
    druckTeile: string[],
    filters: CardSearchFilters
  ): string[] {
    const parts: string[] = [];
    if (filters.format !== undefined) {
      if (filters.format) parts.push(`legal:${SCRYFALL_FORMAT[filters.format]}`);
    } else if (filters.commanderOnly !== false) {
      parts.push('legal:commander');
    }
    // Name gegen englischen UND gedruckten deutschen Namen in einer Anfrage. Das lang:en ist nötig:
    // sobald ein lang: im Query steht, sucht Scryfall mehrsprachig und fände sonst auch
    // italienische/französische Drucke.
    // Jedes Wort einzeln (name:"a" name:"b"), nicht der ganze Text als ein Stück: sonst findet
    // "Ezuri Claw" (ohne Komma) oder "Daxos Returned" (Wort ausgelassen) gar nichts, nur der
    // vollständige, exakt geschriebene Name.
    const woerter = trimmed.replace(/"/g, '').split(/\s+/).filter(Boolean);
    if (woerter.length) {
      const name = woerter.map((w) => `name:"${w}"`).join(' ');
      parts.push(`((lang:en ${name}) or (lang:de ${name}))`);
    }
    parts.push(...typeFilterQuery(filters.types));
    parts.push(...statFilterQuery('pow', filters.power));
    parts.push(...statFilterQuery('tou', filters.toughness));
    if (creatureType) parts.push(`type:"${creatureType.replace(/"/g, '')}"`);
    if (filters.cmc != null) parts.push(filters.cmc >= 7 ? 'cmc>=7' : `cmc:${filters.cmc}`);
    if (filters.colors?.colors.length) {
      // id= bzw. id>= statt des mehrdeutigen id: (Teilmenge).
      const { colors, mode } = filters.colors;
      const operator = mode === 'atLeast' ? '>=' : '=';
      parts.push(colors.includes('C') ? 'id:c' : `id${operator}${colors.join('')}`);
    }
    const effekte = filters.effects && effectSelectionQuery(filters.effects);
    if (effekte) parts.push(effekte);
    if (filters.keyword) parts.push(`keyword:"${filters.keyword.replace(/"/g, '')}"`);
    // Eine Karte zählt, wenn es irgendeinen Druck in dieser Seltenheit gibt (Scryfalls r:).
    if (filters.rarities?.size) parts.push(`(${[...filters.rarities].map((r) => `r:${r}`).join(' or ')})`);
    if (filters.colorIdentitySubset) {
      parts.push(filters.colorIdentitySubset.length > 0 ? `id<=${filters.colorIdentitySubset.join('')}` : 'id:c');
    }
    parts.push(...druckTeile);
    return parts;
  }

  /**
   * Druck-Suche (Künstler, Artwork, Flavortext, Lore) für Stellen, die lokal filtern (Sammlung):
   * Scryfall liefert die passenden Artworks (unique=art), verglichen wird danach über Druck-ID und
   * illustration_id - so passt auch ein fremdsprachiger Druck mit demselben Bild. Höchstens
   * `maxPages` Seiten zu 175; null = Anfrage gescheitert (Filter dann nicht anwenden).
   */
  async printSearchMatches(
    search: PrintSearch,
    maxPages = 8
  ): Promise<{ ids: Set<string>; illustrations: Set<string> } | null> {
    const parts = printSearchQuery(search);
    if (!parts.length) return { ids: new Set(), illustrations: new Set() };
    const q = encodeURIComponent([...parts, 'game:paper', 'include:extras'].join(' '));
    let url: string | null = `${API}/cards/search?q=${q}&unique=art`;
    const ids = new Set<string>();
    const illustrations = new Set<string>();
    for (let page = 0; url && page < maxPages; page++) {
      const res = await this.fetchWithRetry(url);
      // 404 = keine Treffer, das ist eine Antwort und kein Fehler.
      if (res?.status === 404) break;
      if (!res?.ok) return page === 0 ? null : { ids, illustrations };
      const data = await res.json();
      for (const c of (data.data as any[]) ?? []) {
        ids.add(c.id);
        const ill = c.illustration_id ?? c.card_faces?.[0]?.illustration_id;
        if (ill) illustrations.add(ill);
      }
      url = data.has_more ? data.next_page : null;
    }
    return { ids, illustrations };
  }

  /**
   * Blättern durch ALLE Karten (Cube-Builder, cube-view/): wie searchCards(), aber auch ohne jeden
   * Filter (dann alle Papierkarten) und seitenweise - Scryfall liefert 175 je Seite.
   */
  async browseCards(
    query: string,
    filters: CardSearchFilters,
    page = 1,
    progress: SearchProgress<ScryfallCard> = {}
  ): Promise<{ cards: ScryfallCard[]; total: number; hasMore: boolean }> {
    const parts = this.searchParts(
      query.trim(),
      filters.creatureType?.trim(),
      printSearchQuery(filters.print),
      filters
    );
    if (parts.every((p) => p.startsWith('legal:'))) parts.push('game:paper');
    const q = encodeURIComponent(parts.join(' '));
    const res = await this.fetchWithRetry(
      `${API}/cards/search?q=${q}&unique=cards&order=${filters.order ?? 'name'}&page=${page}`,
      2,
      { signal: progress.signal }
    );
    if (!res?.ok) return { cards: [], total: 0, hasMore: false };
    const data = await res.json().catch(() => ({})); // während des Lesens abgebrochen
    const rohdaten = (data.data as any[]) ?? [];
    const cards = await this.trefferInKartensprache(
      rohdaten.map((c) => this.toCard(c)),
      rohdaten.map((c) => c.lang as string | undefined),
      progress
    );
    return { cards, total: data.total_cards ?? cards.length, hasMore: !!data.has_more };
  }

  /**
   * Kartensuche zum Hinzufügen: nur im Deck-Format legale Karten (legal:<format>), optional in der
   * Farbidentität (id<=, leer = nur farblos).
   */
  async searchCards(
    query: string,
    filters: {
      /** Kartentypen (Scryfall-Begriffe wie "creature"), alle müssen zutreffen - siehe ui/type-filter. */
      types?: ReadonlySet<string>;
      /** Stärke bzw. Widerstandskraft 0–7 (7 = 7 oder mehr), siehe ui/stat-filter. */
      power?: ReadonlySet<number>;
      toughness?: ReadonlySet<number>;
      creatureType?: string;
      cmc?: number | null;
      /** Auswahl des Farbfilters samt Lesart (siehe color-filter-match.ts). */
      colors?: ColorSelection;
      colorIdentitySubset?: string[] | null;
      /** Auswahl des Effekt-Filters, siehe card-effect-filters.ts. */
      effects?: EffectSelection;
      /** Fähigkeits-Keyword wie "lifelink" oder "first strike" (native Scryfall-Abfrage, kein Tagger-Tag). */
      keyword?: string;
      /** Seltenheiten (Scryfall-Schlüssel wie "rare"); leer = alle. Siehe ui/rarity-filter. */
      rarities?: ReadonlySet<string>;
      /** Suche nach Künstler, Artwork, Flavortext und Lore - siehe PrintSearch. */
      print?: PrintSearch;
      /** Sortierung der Ergebnisliste - Default 'name' (alphabetisch), 'cmc' sortiert nach Manawert aufsteigend. */
      order?: 'name' | 'cmc';
      /** Default true (bestehendes Verhalten fürs Deck-Hinzufügen). false = auch Nicht-Commander-legale Karten (öffentliche Suche ohne Format-Bezug). */
      commanderOnly?: boolean;
      /**
       * Deck-Format: nur dort erlaubte Karten. null = ohne Einschränkung; fehlt der Schlüssel,
       * entscheidet commanderOnly.
       */
      format?: DeckFormat | null;
    },
    progress: SearchProgress<ScryfallCard> = {}
  ): Promise<ScryfallCard[]> {
    const trimmed = query.trim();
    const creatureType = filters.creatureType?.trim();
    const druckTeile = printSearchQuery(filters.print);
    if (
      !trimmed &&
      druckTeile.length === 0 &&
      !filters.types?.size &&
      !filters.power?.size &&
      !filters.toughness?.size &&
      !creatureType &&
      filters.cmc == null &&
      !filters.colors?.colors.length &&
      !(filters.effects && effectSelectionActive(filters.effects)) &&
      !filters.keyword &&
      !filters.rarities?.size
    ) {
      return [];
    }

    const parts = this.searchParts(trimmed, creatureType, druckTeile, filters);

    // Künstler, Artwork, Flavortext und Lore hängen am Druck, nicht an der Karte: dann jedes
    // Artwork einzeln (unique=art) statt eines beliebigen Drucks je Karte - der stammte oft gar
    // nicht vom gesuchten Künstler bzw. trug einen anderen Flavortext.
    const nachBild = druckTeile.length > 0;
    const q = encodeURIComponent(parts.join(' '));
    const res = await this.fetchWithRetry(
      `${API}/cards/search?q=${q}&unique=${nachBild ? 'art' : 'cards'}&order=${filters.order ?? 'name'}`,
      2,
      { signal: progress.signal }
    );
    if (!res?.ok) return [];
    const data = await res.json().catch(() => ({})); // während des Lesens abgebrochen
    // Scryfall liefert pro Seite ohnehin maximal 175 Treffer - keine zusätzliche Begrenzung nötig,
    // die Aufteilung in Seiten für die Anzeige übernimmt deck-edit.service.ts (pagedAddCardResults).
    const rohdaten = (data.data as any[]) ?? [];
    // Kein Tausch in die Artwork-Sprache: Der sucht zum Namen irgendeinen Druck in dieser Sprache
    // und ersetzte damit genau das Bild, nach dem gesucht wurde.
    if (nachBild) return rohdaten.map((c) => this.toCard(c));
    return this.trefferInKartensprache(
      rohdaten.map((c) => this.toCard(c)),
      rohdaten.map((c) => c.lang as string | undefined),
      progress
    );
  }

  /**
   * Treffer einer Suche in der Artwork-Sprache. Das Nachladen der Bilder läuft in 25er-Blöcken
   * nacheinander (bis zu 7 je Seite) - `onPartial` bekommt die Treffer deshalb sofort, dann mit den
   * fertigen Bildern der ersten Bildschirmseite; zurück kommt der vollständige Stand.
   */
  async trefferInKartensprache(
    karten: ScryfallCard[],
    sprachen: (string | undefined)[],
    { signal, onPartial }: SearchProgress<ScryfallCard>
  ): Promise<ScryfallCard[]> {
    if (onPartial && !signal?.aborted) {
      onPartial(karten);
      if (karten.length > FIRST_PAGE_CARDS) {
        const vorne = await this.inKartensprache(
          karten.slice(0, FIRST_PAGE_CARDS),
          sprachen.slice(0, FIRST_PAGE_CARDS),
          signal
        );
        if (signal?.aborted) return karten;
        onPartial([...vorne, ...karten.slice(FIRST_PAGE_CARDS)]);
      }
    }
    return this.inKartensprache(karten, sprachen, signal);
  }

  /**
   * Welche Partner-Mechanik eine Karte trägt (nur Text/Typzeile): Partner (bare, pairt mit jedem
   * bare-Partner), Partner with X (nur mit X), Partner—Designator (gleicher Designator), Friends
   * forever, Choose a Background + Background, Doctor's companion + Time Lord Doctor.
   */
  private partnerProfile(card: ScryfallCard): PartnerProfile {
    const text = card.oracleText ?? '';
    const lines = text.split('\n').map((l) => l.trim());

    const partnerWithMatch = text.match(/Partner with ([^(\n]+)/);
    const designatorMatch = text.match(/Partner—([^(\n]+)/);
    // Reminder-Text in Klammern ist erlaubt, "Partner with X"/"Partner—X" nicht.
    const barePartnerLine = /^Partner(\s*\(.*\))?$/;

    return {
      plainPartner: lines.some((l) => barePartnerLine.test(l)),
      partnerWithName: partnerWithMatch ? partnerWithMatch[1].trim().replace(/[.,]$/, '').toLowerCase() : null,
      partnerDesignator: designatorMatch ? designatorMatch[1].trim().replace(/[.,]$/, '').toLowerCase() : null,
      friendsForever: text.includes('Friends forever'),
      chooseBackground: /Choose a Background/i.test(text),
      isBackground: (card.typeLine ?? '').includes('Background'),
      doctorsCompanion: /Doctor.s companion/i.test(text),
      isTimeLordDoctor: (card.typeLine ?? '').includes('Time Lord Doctor'),
    };
  }

  /** Prüft, ob zwei Karten laut ihrer Partner-Profile ein regelkonformes Commander-Paar bilden können. */
  private partnersCompatible(a: ScryfallCard, pa: PartnerProfile, b: ScryfallCard, pb: PartnerProfile): boolean {
    if (pa.plainPartner && pb.plainPartner) return true;
    if (pa.partnerWithName === b.name.toLowerCase() || pb.partnerWithName === a.name.toLowerCase()) return true;
    if (pa.partnerDesignator && pa.partnerDesignator === pb.partnerDesignator) return true;
    if (pa.friendsForever && pb.friendsForever) return true;
    if ((pa.chooseBackground && pb.isBackground) || (pb.chooseBackground && pa.isBackground)) return true;
    if ((pa.doctorsCompanion && pb.isTimeLordDoctor) || (pb.doctorsCompanion && pa.isTimeLordDoctor)) return true;
    return false;
  }

  /**
   * Erlaubt die Karte einen zweiten Commander? Auch die passive Hälfte zählt (Background, Time Lord
   * Doctor).
   */
  allowsSecondCommander(card: ScryfallCard): boolean {
    const p = this.partnerProfile(card);
    return (
      p.plainPartner ||
      p.partnerWithName !== null ||
      p.partnerDesignator !== null ||
      p.friendsForever ||
      p.chooseBackground ||
      p.isBackground ||
      p.doctorsCompanion ||
      p.isTimeLordDoctor
    );
  }

  /** Prüft, ob zwei Karten zusammen ein regelkonformes Commander-Paar bilden (siehe partnersCompatible()). */
  canBeCommanderPair(a: ScryfallCard, b: ScryfallCard): boolean {
    return this.partnersCompatible(a, this.partnerProfile(a), b, this.partnerProfile(b));
  }

  /**
   * Welche Namen passen zu einer otag:/keyword:-Abfrage - plus welche erfolgreich geprüft wurden
   * ("checked"), damit classifyCards() ein Nein nur nach echter Antwort cacht (ein
   * Rate-Limit-Fehler als "nicht getaggt" korrigierte sich nie).
   */
  private async filterNamesByQueryChecked(
    tagQuery: string,
    cardNames: string[]
  ): Promise<{ matched: Set<string>; checked: Set<string> }> {
    const matched = new Set<string>();
    const checked = new Set<string>();
    const unique = [...new Set(cardNames.map((n) => n.trim()).filter(Boolean))];

    // Chunks nach Länge statt fester Anzahl - Scryfalls undokumentiertes Längenlimit lässt zu lange
    // Anfragen mit 400 scheitern. Mindestens ein Name je Chunk (sonst Endlosschleife).
    const MAX_QUERY_LEN = 800;
    let i = 0;
    while (i < unique.length) {
      if (i > 0) await sleep(300); // Pause zwischen Chunks - vermeidet Bursts gegen Scryfalls Rate-Limit
      const chunk: string[] = [];
      let len = tagQuery.length + 3; // Puffer für umschließende Klammer/Leerzeichen der Namens-Klausel
      while (i < unique.length) {
        const clauseLen = `!"${unique[i].replace(/"/g, '')}"`.length + 4; // + " or "
        if (chunk.length > 0 && len + clauseLen > MAX_QUERY_LEN) break;
        chunk.push(unique[i]);
        len += clauseLen;
        i++;
      }
      const nameClause = '(' + chunk.map((n) => `!"${n.replace(/"/g, '')}"`).join(' or ') + ')';
      const q = encodeURIComponent(`${tagQuery} ${nameClause}`);
      const res = await this.fetchWithRetry(`${API}/cards/search?q=${q}&unique=cards`);
      if (!res) continue; // gescheitert: bleibt ungeprüft, nächster Aufruf versucht es erneut
      for (const name of chunk) checked.add(normalizeCardName(name));
      // 404 = keine Treffer: gültiges Ergebnis, bleibt als geprüft gecacht.
      if (res.status === 404) continue;
      const data = await res.json();
      for (const card of (data.data as any[]) ?? []) {
        // Scryfall liefert bei Doppelkarten "A // B", geprüft wurde mit der Vorderseite.
        matched.add(normalizeCardName((card.name as string).split(' // ')[0].trim()));
      }
    }
    return { matched, checked };
  }

  // Versionsnummer hochzählen, sobald sich eine Abfrage in EFFECT_TAG_CATEGORIES ändert - sonst
  // gelten alte Ergebnisse weiter.
  private static readonly TAG_CACHE_KEY = 'statsfinity-tag-cache-v5';
  private tagCache: Record<string, Record<string, boolean>> | null = null;

  private getTagCache(): Record<string, Record<string, boolean>> {
    if (!this.tagCache) {
      try {
        this.tagCache = JSON.parse(localStorage.getItem(ScryfallService.TAG_CACHE_KEY) ?? '{}');
      } catch {
        this.tagCache = {};
      }
    }
    return this.tagCache!;
  }

  private saveTagCache(): void {
    try {
      localStorage.setItem(ScryfallService.TAG_CACHE_KEY, JSON.stringify(this.tagCache ?? {}));
    } catch {
      // z.B. Speicher voll oder privater Modus - Cache bleibt dann nur für diese Sitzung im Speicher, kein Beinbruch.
    }
  }

  /**
   * Wie filterNamesByQueryChecked(), mit dauerhaftem localStorage-Cache je (Kategorie, Karte) -
   * Tags ändern sich praktisch nie; nur neue Karten fragen Scryfall.
   */
  async classifyCards(categoryKey: string, tagQuery: string, cardNames: string[]): Promise<Set<string>> {
    const cache = this.getTagCache();
    // Nur die Vorderseite: !"A // B" lässt Scryfall mit 400 scheitern (den ganzen Chunk).
    const frontFaceName = (name: string) => name.split(' // ')[0].trim();
    const unique = [...new Set(cardNames.map((n) => normalizeCardName(frontFaceName(n))).filter(Boolean))];
    const matched = new Set<string>();
    const uncached: string[] = [];

    for (const name of unique) {
      const cached = cache[name]?.[categoryKey];
      if (cached === true) matched.add(name);
      else if (cached === undefined) uncached.push(name);
      // cached === false: bewusst weder zu matched hinzufügen noch erneut abfragen.
    }

    if (uncached.length > 0) {
      const { matched: freshlyMatched, checked } = await this.filterNamesByQueryChecked(tagQuery, uncached);
      for (const name of checked) {
        const isMatch = freshlyMatched.has(name);
        cache[name] ??= {};
        cache[name][categoryKey] = isMatch;
        if (isMatch) matched.add(name);
      }
      this.saveTagCache();
    }

    return matched;
  }

  /**
   * Alle Drucke einer Karte, neueste zuerst (Artwork-Auswahl). include:extras, sonst findet die
   * Suche keine Marken. Marken bevorzugt über oracleId (viele heißen gleich), sonst Name + t:token.
   */
  async getPrintings(cardName: string, options?: { isToken?: boolean; oracleId?: string | null }): Promise<ScryfallPrinting[]> {
    const query = options?.oracleId
      ? `oracleid:${options.oracleId} lang:en -is:digital include:extras`
      : (() => {
          const safeName = cardName.replace(/"/g, '');
          const typeClause = options?.isToken ? ' t:token' : '';
          return `!"${safeName}" lang:en -is:digital include:extras${typeClause}`;
        })();
    const q = encodeURIComponent(query);
    // Alle Seiten: Scryfall liefert 175 Drucke je Seite, Standardländer haben über 700 - mit nur
    // der ersten Seite fehlte alles vor Ende 2022 (z. B. die Secret-Lair-Länder von 2021).
    let url: string | null = `${API}/cards/search?q=${q}&unique=prints&order=released&dir=desc`;
    const rows: any[] = [];
    for (let page = 0; url && page < 10; page++) {
      if (page > 0) await sleep(100);
      const res = await this.fetchWithRetry(url);
      if (!res?.ok) break;
      const data = await res.json();
      rows.push(...((data.data as any[]) ?? []));
      url = data.has_more ? data.next_page : null;
    }
    return rows
      .map((c): ScryfallPrinting => ({
        id: c.id as string,
        setName: c.set_name as string,
        setCode: c.set as string,
        collectorNumber: (c.collector_number as string | undefined) ?? '',
        releasedAt: (c.released_at as string | undefined) ?? null,
        imageUrl: c.image_uris?.normal ?? c.card_faces?.[0]?.image_uris?.normal ?? null,
        backImageUrl: c.image_uris ? null : (c.card_faces?.[1]?.image_uris?.normal ?? null),
      }))
      .filter((p) => !!p.imageUrl);
  }

  /**
   * EUR-Preis (Cardmarket über Scryfall) des GÜNSTIGSTEN Drucks je Karte: eur>0, unique:cards,
   * order:eur asc. In Chunks wie filterNamesByQueryChecked(). Schlüssel ist die normalisierte
   * Vorderseite.
   */
  async cheapestPrices(cardNames: string[]): Promise<{ prices: Map<string, number>; incomplete: boolean }> {
    const prices = new Map<string, number>();
    const frontFaceName = (name: string) => name.split(' // ')[0].trim();
    const unique = [...new Set(cardNames.map((n) => frontFaceName(n.trim())).filter(Boolean))];
    let incomplete = false;

    for (let i = 0; i < unique.length; i += 30) {
      if (i > 0) await sleep(300); // Pause zwischen Chunks - vermeidet Bursts gegen Scryfalls Rate-Limit
      const chunk = unique.slice(i, i + 30);
      const nameClause = '(' + chunk.map((n) => `!"${n.replace(/"/g, '')}"`).join(' or ') + ')';
      const q = encodeURIComponent(`${nameClause} eur>0 -is:digital unique:cards order:eur dir:asc`);
      // Geduldiger (4 Versuche) - die einzige Scryfall-Anfrage beim Deck-Öffnen. Scheitert ein
      // Chunk trotzdem, wird das gemeldet statt still eine zu niedrige Summe zu zeigen (so
      // geschehen: 277 statt 388 €). Retry-After ist wegen CORS nicht lesbar.
      const res = await this.fetchWithRetry(`${API}/cards/search?q=${q}`, 4);
      // 404 = kein Druck mit normalem Preis, also kein Fehler - weiter mit dem Foil-Rückfall.
      if (!res?.ok && res?.status !== 404) {
        incomplete = true;
        continue;
      }
      const data = res?.ok ? await res.json() : { data: [] };
      for (const card of (data.data as any[]) ?? []) {
        // Schlüssel ist die Vorderseite, wie bei allen Aufrufern (sonst fielen Doppel-, Split- und
        // Abenteuerkarten still aus der Summe).
        const name = normalizeCardName(frontFaceName(card.name as string));
        const price = parseFloat(card.prices?.eur);
        if (!prices.has(name) && !Number.isNaN(price)) prices.set(name, price);
      }
      // Ohne normalen Preis bei keinem Druck: günstigster Foil-Preis (manche Karten gibt es bei
      // Cardmarket nur als Foil). Betrifft selten mehr als eine Handvoll Namen.
      const ohnePreis = chunk.filter((n) => !prices.has(normalizeCardName(n)));
      if (ohnePreis.length === 0) continue;
      await sleep(300);
      const foilQ = encodeURIComponent(
        '(' + ohnePreis.map((n) => `!"${n.replace(/"/g, '')}"`).join(' or ') + ') -is:digital unique:prints',
      );
      const foilRes = await this.fetchWithRetry(`${API}/cards/search?q=${foilQ}`, 2);
      if (!foilRes?.ok) continue; // 404 = keine Treffer, kein Fehler
      const foilData = await foilRes.json();
      for (const card of (foilData.data as any[]) ?? []) {
        const name = normalizeCardName(frontFaceName(card.name as string));
        const foil = parseFloat(card.prices?.eur_foil);
        const bisher = prices.get(name);
        if (foil > 0 && (bisher == null || foil < bisher)) prices.set(name, foil);
      }
    }

    // incomplete heißt nur "eine Anfrage scheiterte", nicht "eine Karte hat keinen Preis"
    // (Normalfall).
    return { prices, incomplete };
  }

  /**
   * Setzt Bild und gedruckten Namen auf den Druck in der Artwork-Sprache. Alles andere bleibt
   * englisch (Name, Typzeile, Regeltext, Farbidentität) - die App wertet diese Felder aus.
   * `sprachen[i]` = Sprache, in der Treffer i schon vorliegt; auf Englisch macht derselbe Weg
   * deutsche Treffer wieder englisch.
   */
  async inKartensprache(
    karten: ScryfallCard[],
    sprachen?: (string | undefined)[],
    signal?: AbortSignal
  ): Promise<ScryfallCard[]> {
    const ziel = this.artLang.lang();
    const passtSchon = (index: number) => (sprachen?.[index] ?? 'en') === ziel;
    const offen = karten.filter((karte, index) => karte.name && !passtSchon(index));
    if (offen.length === 0) return karten;

    const drucke = await this.druckeInSprache(
      offen.map((karte) => karte.name),
      ziel,
      signal
    );
    return karten.map((karte, index) => {
      if (!karte.name || passtSchon(index)) return karte;
      const druck = drucke.get(ScryfallService.druckSchluessel(ziel, karte.name));
      return druck ? ScryfallService.mitDruckbild(karte, druck) : karte;
    });
  }

  /** Sitzungs-Cache für cardsMatchingTheme(): "glied|name" → trifft / trifft nicht. */
  private readonly themeCache = new Map<string, boolean>();

  /**
   * Welche dieser Karten treffen ein Flavor-Thema ("art:foot", 'ft:"book"')? Für Bracket 1
   * (bracket.ts, FLAVOR_B1_SHARE). Gebündelt wie druckeInSprache(): glied (!"A" or !"B" ...) mit
   * 25 Namen je Anfrage, nacheinander. Scryfall sucht dabei über alle Drucke - eine Karte zählt,
   * wenn irgendein Druck das Thema zeigt. Ergebnis: die Namen (Vorderseite) der Treffer;
   * null, wenn eine Anfrage scheiterte (dann lieber keine Aussage als eine falsche).
   */
  async cardsMatchingTheme(theme: string, namen: string[]): Promise<Set<string> | null> {
    const treffer = new Set<string>();
    const offen: string[] = [];
    for (const name of new Set(namen.map((n) => ScryfallService.vorderseite(n)))) {
      const bekannt = this.themeCache.get(`${theme}|${name.toLowerCase()}`);
      if (bekannt === undefined) offen.push(name);
      else if (bekannt) treffer.add(name);
    }

    for (let i = 0; i < offen.length; i += 25) {
      const block = offen.slice(i, i + 25);
      const namensteil = block.map((name) => `!"${name.replace(/"/g, '')}"`).join(' or ');
      const q = encodeURIComponent(`${theme} (${namensteil})`);
      const res = await this.fetchWithRetry(`${API}/cards/search?q=${q}&unique=cards`);
      if (!res || (!res.ok && res.status !== 404)) return null;

      const gefunden = new Set<string>();
      if (res.ok) {
        const data = await res.json();
        for (const karte of (data.data as any[]) ?? []) {
          gefunden.add(ScryfallService.vorderseite(karte.name as string).toLowerCase());
        }
      }
      for (const name of block) {
        const hit = gefunden.has(name.toLowerCase());
        this.themeCache.set(`${theme}|${name.toLowerCase()}`, hit);
        if (hit) treffer.add(name);
      }
      if (i + 25 < offen.length) await sleep(100);
    }
    return treffer;
  }

  /**
   * Druck in einer Sprache zu englischen Namen, gebündelt als lang:xx (!"A" or !"B" ...) - der
   * Collection-Endpoint kennt keine Sprache. Ohne Druck: null gemerkt, der Aufrufer behält
   * Englisch.
   */
  private async druckeInSprache(namen: string[], lang: ArtLang, signal?: AbortSignal): Promise<Map<string, any>> {
    const ergebnis = new Map<string, any>();
    const offen: string[] = [];
    const gesehen = new Set<string>();

    for (const name of namen) {
      const schluessel = ScryfallService.druckSchluessel(lang, name);
      if (gesehen.has(schluessel)) continue;
      gesehen.add(schluessel);
      if (this.druckCache.has(schluessel)) {
        const treffer = this.druckCache.get(schluessel);
        if (treffer) ergebnis.set(schluessel, treffer);
      } else {
        offen.push(name);
      }
    }
    if (offen.length === 0) return ergebnis;

    // 25 Namen je Anfrage: ab 40 Gliedern meldet Scryfall fälschlich "unclosed parentheses" (400).
    const bloecke: string[][] = [];
    for (let i = 0; i < offen.length; i += 25) bloecke.push(offen.slice(i, i + 25));

    // Nacheinander mit Pause: parallel beantwortet Scryfall die meisten Blöcke mit 429.
    for (const block of bloecke) {
      if (signal?.aborted) break;
      const namensteil = block
        .map((name) => `!"${ScryfallService.vorderseite(name).replace(/"/g, '')}"`)
        .join(' or ');
      const q = encodeURIComponent(`lang:${lang} (${namensteil})`);
      const res = await this.fetchWithRetry(`${API}/cards/search?q=${q}&unique=cards`, 2, { signal });

      // Aufgegeben (null) heißt NICHT "gibt es in dieser Sprache nicht" - würde dieser Block
      // trotzdem als Fehlanzeige im Cache landen, bliebe er für den Rest der Sitzung englisch.
      if (!res) continue;
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (!data) continue; // während des Lesens abgebrochen - ebenso wenig eine Fehlanzeige
        for (const karte of (data.data as any[]) ?? []) {
          // Schlüssel aus dem Namen des Treffers: !"Lightning Bolt" matcht auch Doppelkarten mit
          // dieser Rückseite.
          if (!ScryfallService.hatEchtesBild(karte)) continue;
          const schluessel = ScryfallService.druckSchluessel(lang, karte.name as string);
          if (!ergebnis.has(schluessel)) ergebnis.set(schluessel, karte);
        }
      } else if (res.status !== 404) {
        continue; // 404 = wirklich kein Treffer im ganzen Block, alles andere ist ein Fehler
      }

      for (const name of block) {
        const schluessel = ScryfallService.druckSchluessel(lang, name);
        this.druckCache.set(schluessel, ergebnis.get(schluessel) ?? null);
      }
      if (block !== bloecke[bloecke.length - 1]) await sleep(100);
    }
    return ergebnis;
  }

  /**
   * Scryfall kennt zu vielen fremdsprachigen Drucken kein Bild (Platzhalter, allein deutsch
   * >30.000) - die zählen als "nicht in dieser Sprache". Nur hier filterbar (is:placeholder meint
   * etwas anderes).
   */
  private static hatEchtesBild(druck: any): boolean {
    const status = druck.image_status as string | undefined;
    return status !== 'placeholder' && status !== 'missing';
  }

  /** Nur die Vorderseite - Scryfall matcht "A // B" bei !"..." über die einzelnen Seiten. */
  private static vorderseite(name: string): string {
    return name.split(' // ')[0].trim();
  }

  private static druckSchluessel(lang: ArtLang, name: string): string {
    return `${lang}|${normalizeCardName(ScryfallService.vorderseite(name))}`;
  }

  /** Tauscht Bild (und gedruckten Namen) aus, lässt alle Spieldaten unberührt - siehe inKartensprache(). */
  private static mitDruckbild(karte: ScryfallCard, druck: any): ScryfallCard {
    const vorne =
      druck.image_uris?.normal ??
      druck.card_faces?.[0]?.image_uris?.normal ??
      druck.image_uris?.art_crop ??
      druck.card_faces?.[0]?.image_uris?.art_crop;
    const hinten = druck.card_faces?.[1]?.image_uris?.normal as string | undefined;
    return {
      ...karte,
      imageUrl: (vorne as string | undefined) ?? karte.imageUrl,
      // Die Rückseite nur ersetzen, wenn die Karte überhaupt eine hat (siehe toCard) - sonst
      // bekäme eine Adventure-/Split-Karte plötzlich ein zweites Bild, das es nicht gibt.
      backImageUrl: karte.backImageUrl ? (hinten ?? karte.backImageUrl) : karte.backImageUrl,
      printedName: (druck.printed_name as string | undefined) ?? undefined,
    };
  }

  private toCard(data: any): ScryfallCard {
    const backFace = data.card_faces?.[1];
    // image_uris auf Face 2 fehlt bei Adventure/Split (die teilen sich ein Bild) - nur wenn es
    // eins hat, ist es eine "echte" umdrehbare Rückseite (Transform/Modal-DFC).
    const hasFlippableBack = !!backFace?.image_uris?.normal;
    return {
      name: data.name as string,
      printedName: data.printed_name as string | undefined,
      imageUrl:
        data.image_uris?.normal ??
        data.card_faces?.[0]?.image_uris?.normal ??
        data.image_uris?.art_crop ??
        data.card_faces?.[0]?.image_uris?.art_crop,
      typeLine: data.type_line as string | undefined,
      cmc: data.cmc as number | undefined,
      manaCost: (data.mana_cost || data.card_faces?.[0]?.mana_cost) as string | undefined,
      colorIdentity: data.color_identity as string[] | undefined,
      // Bei doppelseitigen Karten (z.B. MDFC-Ländern) steht produced_mana je nach Karte oben oder
      // nur auf den Faces - beide Quellen zusammenführen, sonst fehlt die halbe Manabasis.
      producedMana: (data.produced_mana as string[] | undefined) ??
        (data.card_faces as any[] | undefined)?.reduce<string[] | undefined>((acc, face) => {
          const produced = face?.produced_mana as string[] | undefined;
          if (!produced) return acc;
          return [...new Set([...(acc ?? []), ...produced])];
        }, undefined),
      gameChanger: data.game_changer as boolean | undefined,
      oracleText: (data.oracle_text || data.card_faces?.[0]?.oracle_text) as string | undefined,
      keywords: data.keywords as string[] | undefined,
      backImageUrl: hasFlippableBack ? (backFace.image_uris?.normal as string) : undefined,
      backTypeLine: hasFlippableBack ? (backFace.type_line as string | undefined) : undefined,
      backOracleText: hasFlippableBack ? (backFace.oracle_text as string | undefined) : undefined,
      allParts: (data.all_parts as any[] | undefined)?.map((p) => ({
        id: p.id as string,
        component: p.component as string,
        name: p.name as string,
        typeLine: p.type_line as string | undefined,
      })),
      oracleId: data.oracle_id as string | undefined,
    };
  }
}

/** So lange hat der eigene Karten-Cache Zeit, bevor zusätzlich Scryfall nach Namen gefragt wird. */
const NAME_CACHE_HEAD_START_MS = 500;
/** Treffer auf der ersten Seite einer Kartensuche - ihre Bilder werden zuerst getauscht. */
const FIRST_PAGE_CARDS = 30;

/**
 * Laufende Suche: `signal` bricht sie ab (es wurde weitergetippt), `onPartial` bekommt Treffer,
 * sobald es welche gibt - vor dem vollständigen Ergebnis und womöglich mehrmals.
 */
export interface SearchProgress<T> {
  signal?: AbortSignal;
  onPartial?: (treffer: T[]) => void;
}

/** Filter der Kartensuche (searchCards(), browseCards()). */
export type CardSearchFilters = Parameters<ScryfallService['searchCards']>[1];
