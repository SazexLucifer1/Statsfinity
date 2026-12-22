import { CustomCommanderService } from './custom-commander.service';
import { Injectable, inject } from '@angular/core';
import { supabase } from './supabase.client';
import { chunk, normalizeCardName } from './array-utils';
import {
  CardSearchFilters,
  printSearchActive,
  ScryfallCard,
  ScryfallService,
  SearchProgress,
} from './scryfall.service';
import { ArtLanguageService } from './art-language.service';
import { colorMask, foldCardText, LEGALITY_FORMATS, rarityMask } from './card-search-text';
import { COLORLESS } from './color-filter-match';
import { printImageUrl } from './collection-coverage';
import { SCRYFALL_FORMAT } from './models';
import type { SpellbookBracketTag } from './commander-spellbook.service';

/**
 * Die drei kuratierten Spellbook-Markierungen, die Scryfall nicht hat (sync-spellbook-bracket.js,
 * sql/spellbook-cache-2026-09-06.sql).
 */
export interface SpellbookCardFlags {
  massLandDenial: boolean;
  extraTurn: boolean;
  tutor: boolean;
}

/**
 * Die fünf Kategorien der offiziellen Game-Changer-Liste (Bracket-Update vom 14.12.2026). Nur
 * 'fast_mana' zählt für die Regeln (Bracket 3: keine, Bracket 4: höchstens drei), die übrigen
 * gliedern die Anzeige.
 */
export type GameChangerCategory = 'disruption' | 'tutor' | 'resource' | 'fast_mana' | 'combo';

export const GAME_CHANGER_CATEGORIES: readonly GameChangerCategory[] = [
  'fast_mana',
  'tutor',
  'combo',
  'resource',
  'disruption',
];

/** Zwei-Karten-Combo aus Spellbook; cardA/cardB sind normalisierte Vorderseiten-Namen. */
export interface SpellbookTwoCardCombo {
  id: string;
  cardA: string;
  cardB: string;
  /** true = die Combo zählt nur, wenn diese Karte der Commander ist. */
  aMustBeCommander: boolean;
  bMustBeCommander: boolean;
  /** Zusätzlich nötiges Mana, um die Combo abzuschließen. */
  manaValueNeeded: number | null;
  /** Spellbooks Note für DIESE Combo (R/S/P/O/C/E/B) - bewertet Tempo und Härte der Combo. */
  bracketTag: SpellbookBracketTag | null;
  popularity: number | null;
}

/** Combo-Finder-Zeile: eine Combo, der genau eine Karte fehlt (normalisierte Namen). */
export interface ComboSuggestionRow {
  comboId: string;
  /** Die eine Karte, die dem Deck für diese Combo noch fehlt. */
  missing: string;
  /** Die Karten der Combo, die das Deck schon hat. */
  present: string[];
  cardCount: number;
  /** Was die Combo am Ende erzeugt, in Spellbooks Benennung ("Infinite mana", ...). */
  produces: string[];
  /** Der Ablauf, ein Schritt je Zeile. */
  description: string;
  /** Zusätzlich nötiges Mana in Kartenschreibweise ("{1}{R}{R}"), null = keins nötig. */
  manaNeeded: string | null;
  manaValueNeeded: number | null;
  popularity: number | null;
  /** Wie viele Combos dieselbe fehlende Karte insgesamt freischaltet. */
  comboCount: number;
  /** Wie viele fehlende Karten die Suche insgesamt gefunden hat (vor dem Farbfilter). */
  totalCards: number;
}

/**
 * Lesezugriff auf den eigenen, nachts gefüllten Kartenbestand (sync-scryfall-bulk.js,
 * sql/scryfall-cache-2026-09-06.sql). Ersetzt ~100 Scryfall-Suchen je Deck durch eine Abfrage.
 * Getrennt von ScryfallService, der nur mit Scryfall spricht.
 */
@Injectable({ providedIn: 'root' })
export class CardDataService {
  private readonly scryfall = inject(ScryfallService);
  private readonly customCommanders = inject(CustomCommanderService);
  private readonly artLang = inject(ArtLanguageService);

  /** Spalten, aus denen sich ein vollständiges ScryfallCard zusammensetzen lässt (siehe toCard()). */
  private static readonly KARTEN_SPALTEN =
    'oracle_id, name, front_name_normalized, type_line, cmc, mana_cost, color_identity, produced_mana, game_changer, oracle_text, keywords, image_url, back_image_url, back_type_line, back_oracle_text, all_parts';

  /**
   * Schlüssel ist der normalisierte Vorderseiten-Name (front_name_normalized), "A // B" träfe nie.
   */
  private lookupKey(cardName: string): string {
    return normalizeCardName(cardName.split(' // ')[0].trim());
  }

  /**
   * 75 Namen je Abfrage, innerhalb eines Blocks seitenweise (siehe effectCategories()) - bei rund
   * 70 Kategorien reicht die Blockgröße allein nicht mehr unter die 1000-Zeilen-Grenze.
   */
  private static readonly NAMEN_PRO_ABFRAGE = 75;
  /** PostgREST liefert höchstens 1000 Zeilen je Anfrage. */
  private static readonly ZEILEN_PRO_SEITE = 1000;

  /** false, sobald die Tabelle scryfall_card_art_tags fehlt (sql/flavor-art-tags-2026-12-19.sql). */
  private artTagsVerfuegbar = true;

  /**
   * Artwork-Tags je Karte aus dem Nachtlauf (Teil 6) für den Flavor-Vorschlag. Schlüssel wie
   * spellbookKey(). Bei Fehler oder fehlender Tabelle eine leere Map - dann gibt es schlicht keinen
   * Vorschlag; das eingetippte Thema geht weiter live über Scryfall.
   */
  async artTags(cardNames: string[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    const keys = [...new Set(cardNames.map((n) => this.lookupKey(n)).filter(Boolean))];
    if (keys.length === 0 || !this.artTagsVerfuegbar) return result;

    for (const block of chunk(keys, CardDataService.NAMEN_PRO_ABFRAGE)) {
      const { data, error } = await supabase
        .from('scryfall_card_art_tags')
        .select('name_normalized, tags')
        .in('name_normalized', block);
      if (error) {
        if (['42P01', 'PGRST205'].includes(error.code ?? '')) this.artTagsVerfuegbar = false;
        else console.warn('Artwork-Tags konnten nicht geladen werden:', error.message);
        return new Map();
      }
      for (const row of data ?? []) result.set(row.name_normalized, row.tags ?? []);
    }
    return result;
  }

  /**
   * Je Kategorie-Key die zutreffenden Namen. Bei Fehler eine leere Map - der Aufrufer fällt dann
   * auf Scryfall zurück.
   */
  async effectCategories(cardNames: string[]): Promise<Map<string, Set<string>>> {
    const result = new Map<string, Set<string>>();
    const keys = [...new Set(cardNames.map((n) => this.lookupKey(n)).filter(Boolean))];
    if (keys.length === 0) return result;

    for (const block of chunk(keys, CardDataService.NAMEN_PRO_ABFRAGE)) {
      // Seitenweise: Seit es rund 70 Kategorien gibt (05.11.2026), kann ein Block mehr als die
      // 1000 Zeilen haben, bei denen PostgREST still abschneidet.
      for (let from = 0; ; from += CardDataService.ZEILEN_PRO_SEITE) {
        const { data, error } = await supabase
          .from('scryfall_card_effects')
          .select('category, front_name_normalized')
          .in('front_name_normalized', block)
          .order('category')
          .order('front_name_normalized')
          .range(from, from + CardDataService.ZEILEN_PRO_SEITE - 1);

        if (error) {
          console.warn(
            'Effekt-Kategorien konnten nicht geladen werden, Rückfall auf Scryfall:',
            error.message,
          );
          return new Map();
        }

        for (const row of data ?? []) {
          const menge = result.get(row.category) ?? new Set<string>();
          menge.add(row.front_name_normalized);
          result.set(row.category, menge);
        }
        if ((data ?? []).length < CardDataService.ZEILEN_PRO_SEITE) break;
      }
    }

    return result;
  }

  /**
   * Welche Namen kennt der Abgleich? Unterscheidet "kein Tag" von "Karte unbekannt" (neue Karten
   * gehen an Scryfall).
   */
  async knownCardNames(cardNames: string[]): Promise<Set<string>> {
    const bekannt = new Set<string>();
    const keys = [...new Set(cardNames.map((n) => this.lookupKey(n)).filter(Boolean))];
    if (keys.length === 0) return bekannt;

    // Hier kommt höchstens EINE Zeile je Name zurück, deshalb dürfen die Blöcke größer sein als
    // bei effectCategories() - begrenzt nur noch durch die URL-Länge der GET-Anfrage.
    for (const block of chunk(keys, 200)) {
      const { data, error } = await supabase
        .from('scryfall_cards')
        .select('front_name_normalized')
        .in('front_name_normalized', block);

      if (error) {
        console.warn(
          'Kartenbestand konnte nicht geprüft werden, Rückfall auf Scryfall:',
          error.message,
        );
        return new Set();
      }

      for (const row of data ?? []) bekannt.add(row.front_name_normalized);
    }

    return bekannt;
  }

  /** Wandelt eine Tabellenzeile in dasselbe ScryfallCard um, das ScryfallService.toCard() liefert. */
  private toCard(row: Record<string, unknown>): ScryfallCard {
    const wert = <T>(feld: string): T | undefined => (row[feld] ?? undefined) as T | undefined;
    return {
      name: row['name'] as string,
      imageUrl: wert<string>('image_url'),
      typeLine: wert<string>('type_line'),
      cmc: wert<number>('cmc'),
      manaCost: wert<string>('mana_cost'),
      colorIdentity: wert<string[]>('color_identity'),
      producedMana: wert<string[]>('produced_mana'),
      gameChanger: wert<boolean>('game_changer'),
      oracleText: wert<string>('oracle_text'),
      keywords: wert<string[]>('keywords'),
      backImageUrl: wert<string>('back_image_url'),
      backTypeLine: wert<string>('back_type_line'),
      backOracleText: wert<string>('back_oracle_text'),
      allParts: wert<ScryfallCard['allParts']>('all_parts'),
      oracleId: wert<string>('oracle_id'),
    };
  }

  /**
   * Wie ScryfallService.findCardsBulk(), aber zuerst aus der eigenen DB. Verhindert auch halb
   * gefüllte Analysen, wenn Scryfall mit 429 still Chunks verschluckt. Schlüssel: voller Name klein
   * (wie dort), nachgeschlagen über den normalisierten Vorderseiten-Namen.
   */
  /** `failed` sammelt Namen, deren Scryfall-Abfrage scheiterte (z. B. gedrosselt) - nicht "gibt es nicht". */
  async findCardsBulk(
    cardNames: string[],
    failed?: Set<string>,
  ): Promise<Map<string, ScryfallCard>> {
    const result = new Map<string, ScryfallCard>();
    const unique = [...new Set(cardNames.map((n) => n.trim()).filter(Boolean))];
    if (unique.length === 0) return result;

    const keyToOriginal = new Map<string, string>();
    for (const name of unique) keyToOriginal.set(this.lookupKey(name), name);

    for (const block of chunk([...keyToOriginal.keys()], 200)) {
      const { data, error } = await supabase
        .from('scryfall_cards')
        .select(CardDataService.KARTEN_SPALTEN)
        .in('front_name_normalized', block);

      if (error) {
        // Ganz auf Scryfall zurückfallen statt mit halben Daten weiterzumachen.
        console.warn(
          'Kartendaten konnten nicht geladen werden, Rückfall auf Scryfall:',
          error.message,
        );
        return this.scryfall.findCardsBulk(unique, failed);
      }

      for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
        const original = keyToOriginal.get(row['front_name_normalized'] as string);
        if (original) result.set(original.toLowerCase(), this.toCard(row));
      }
    }

    // Selbst erstellte Commander (CustomCommanderService) kennt Scryfall nicht - erst dort
    // nachsehen, sonst ginge jeder eigene Commander live an Scryfall und käme leer zurück.
    let fehlend = unique.filter((name) => !result.has(name.toLowerCase()));
    if (fehlend.length > 0) {
      for (const [key, card] of await this.customCommanders.cardsFor(fehlend))
        result.set(key, card);
      fehlend = fehlend.filter((name) => !result.has(name.toLowerCase()));
    }
    // Was der nächtliche Abgleich noch nicht kennt (frische Spoiler), kommt weiterhin live dazu.
    if (fehlend.length > 0) {
      for (const [key, card] of await this.scryfall.findCardsBulk(fehlend, failed)) {
        result.set(key, card);
      }
    }

    await this.applyGameChangerList(result.values());
    // Die Tabelle kennt nur englische Bilder; bei anderer Artwork-Sprache gebündelt tauschen.
    return this.scryfall.karteMapInKartensprache(result);
  }

  /**
   * Wie ScryfallService.findCard(), erst exakt in der DB. Der Scryfall-Rückfall fängt Tippfehler
   * und fremdsprachige Namen auf (Fuzzy-Suche).
   */
  async findCard(cardName: string): Promise<ScryfallCard | null> {
    if (!cardName.trim()) return null;

    const { data, error } = await supabase
      .from('scryfall_cards')
      .select(CardDataService.KARTEN_SPALTEN)
      .eq('front_name_normalized', this.lookupKey(cardName))
      .limit(1);

    if (!error && data && data.length > 0) {
      const karte = this.toCard(data[0] as unknown as Record<string, unknown>);
      await this.applyGameChangerList([karte]);
      return (await this.scryfall.inKartensprache([karte]))[0];
    }
    // Vor Scryfalls Fuzzy-Suche: die fände zu einem eigenen Commander womöglich eine echte Karte
    // mit ähnlichem Namen.
    const custom = (await this.customCommanders.cardsFor([cardName])).get(
      cardName.trim().toLowerCase(),
    );
    if (custom) return custom;
    const live = await this.scryfall.findCard(cardName);
    if (live) await this.applyGameChangerList([live]);
    return live;
  }

  /** false, sobald die Funktion card_search() fehlt (sql/eigene-kartensuche-2026-12-22.sql). */
  private suchindexVerfuegbar = true;
  /** Treffer je Seite - wie bei Scryfall. */
  private static readonly TREFFER_PRO_SEITE = 175;

  /**
   * Kartensuche (Suche-Tab, Deck-Editor): zuerst im eigenen Suchindex, Scryfall nur, wenn der
   * nichts findet (frische Spoiler), nicht verfügbar ist oder nach Künstler, Artwork, Flavortext
   * oder Lore gesucht wird - die kennt nur Scryfall. Höchstens 175 Treffer.
   */
  async searchCards(
    query: string,
    filters: CardSearchFilters,
    progress: SearchProgress<ScryfallCard> = {},
  ): Promise<ScryfallCard[]> {
    const own = await this.searchIndex(query, filters, 1, false, progress);
    if (progress.signal?.aborted) return [];
    return own?.cards ?? this.scryfall.searchCards(query, filters, progress);
  }

  /** Wie searchCards(), aber zum Blättern durch alle Karten, auch ohne Filter (Cube-Builder). */
  async browseCards(
    query: string,
    filters: CardSearchFilters,
    page = 1,
    progress: SearchProgress<ScryfallCard> = {},
  ): Promise<{ cards: ScryfallCard[]; total: number; hasMore: boolean }> {
    const own = await this.searchIndex(query, filters, page, true, progress);
    if (progress.signal?.aborted) return { cards: [], total: 0, hasMore: false };
    return own ?? this.scryfall.browseCards(query, filters, page, progress);
  }

  /** Eine Seite aus dem Suchindex; null = Scryfall fragen. */
  private async searchIndex(
    query: string,
    filters: CardSearchFilters,
    page: number,
    paperOnly: boolean,
    progress: SearchProgress<ScryfallCard>,
  ): Promise<{ cards: ScryfallCard[]; total: number; hasMore: boolean } | null> {
    if (!this.suchindexVerfuegbar || (filters.print && printSearchActive(filters.print)))
      return null;
    const words = foldCardText(query).split(' ').filter(Boolean);
    // Nur Satzzeichen getippt ("+2") - im Index stehen keine.
    if (query.trim() && words.length === 0) return null;

    const { colors, effects } = filters;
    const format =
      filters.format === undefined
        ? filters.commanderOnly === false
          ? null
          : 'Commander'
        : filters.format;
    const params = {
      words,
      types: [
        ...(filters.types ?? []),
        ...(filters.creatureType?.trim() ? [filters.creatureType.trim()] : []),
      ],
      power: [...(filters.power ?? [])],
      toughness: [...(filters.toughness ?? [])],
      cmc: filters.cmc ?? undefined,
      keyword: filters.keyword || undefined,
      colors: colors?.colors.length
        ? colorMask(colors.colors.filter((c) => c !== COLORLESS))
        : undefined,
      colorsExact: colors?.mode !== 'atLeast' || colors.colors.includes(COLORLESS),
      within: filters.colorIdentitySubset ? colorMask(filters.colorIdentitySubset) : undefined,
      rarities: filters.rarities?.size ? rarityMask(filters.rarities) : undefined,
      legal: format ? 1 << LEGALITY_FORMATS.indexOf(SCRYFALL_FORMAT[format]) : undefined,
      effects: effects ? [...effects.keys] : [],
      effectsAll: effects?.mode !== 'any',
      paper: paperOnly,
      order: filters.order ?? 'name',
      page,
      size: CardDataService.TREFFER_PRO_SEITE,
    };
    let request = supabase.rpc('card_search', { p: params });
    if (progress.signal) request = request.abortSignal(progress.signal);
    const { data, error } = await request;
    if (error) {
      if (['PGRST202', '42883', '42P01'].includes(error.code)) this.suchindexVerfuegbar = false;
      return null;
    }
    const { total, cards: rows } = data as { total: number; cards: Record<string, unknown>[] };
    // Auch ein noch leerer Index (Migration gelaufen, Nachtlauf noch nicht) landet hier.
    if (total === 0) return null;

    const german = this.artLang.lang() === 'de';
    let cards = rows.map((row) => {
      const card = this.toCard(row);
      const print = row['de_print'] as string | null;
      if (!german || !print) return card;
      // Deutsches Bild und deutscher Name stehen im Index - keine Anfrage an Scryfall nötig.
      return {
        ...card,
        imageUrl: printImageUrl(print),
        backImageUrl: card.backImageUrl && printImageUrl(print).replace('/front/', '/back/'),
        printedName: (row['printed_de'] as string | null) ?? undefined,
      };
    });
    await this.applyGameChangerList(cards);
    if (!german) cards = await this.scryfall.trefferInKartensprache(cards, [], progress);
    return { cards, total, hasMore: page * CardDataService.TREFFER_PRO_SEITE < total };
  }

  /** Einmal je Sitzung geladen (59 Zeilen, ändert sich nur bei einem Bracket-Update). */
  private gameChangerPromise: Promise<Map<string, GameChangerCategory>> | null = null;

  /**
   * Die offizielle Game-Changer-Liste mit Kategorie, je normalisiertem Vorderseiten-Namen
   * (game_changers, sql/bracket-update-2026-12-15.sql). Leer = Tabelle fehlt noch, dann gilt
   * Scryfalls Kennzeichen. Gepflegt wird sie von Hand bei jedem Bracket-Update - Scryfall kennt
   * keine Kategorien und zieht das Ja/Nein erst Tage später nach.
   */
  async gameChangers(): Promise<Map<string, GameChangerCategory>> {
    this.gameChangerPromise ??= (async () => {
      const { data, error } = await supabase
        .from('game_changers')
        .select('name_normalized, category');
      if (error) {
        console.warn(
          'Game-Changer-Liste nicht verfügbar (sql/bracket-update-2026-12-15.sql ausführen), es gilt Scryfalls Kennzeichen:',
          error.message,
        );
        return new Map<string, GameChangerCategory>();
      }
      return new Map(
        (data ?? []).map((row) => [
          row.name_normalized as string,
          row.category as GameChangerCategory,
        ]),
      );
    })();
    return this.gameChangerPromise;
  }

  /** Kategorie einer Karte, null = kein Game Changer (oder Liste fehlt). */
  gameChangerCategory(
    list: Map<string, GameChangerCategory>,
    cardName: string,
  ): GameChangerCategory | null {
    return list.get(this.lookupKey(cardName)) ?? null;
  }

  /**
   * Setzt gameChanger nach der eigenen Liste - so stimmen GC-Abzeichen, Analyse und Bracket am
   * Tag eines Updates, auch wenn Scryfall noch die alte Liste führt.
   */
  private async applyGameChangerList(cards: Iterable<ScryfallCard>): Promise<void> {
    const list = await this.gameChangers();
    if (list.size === 0) return;
    for (const card of cards) card.gameChanger = list.has(this.lookupKey(card.name));
  }

  /** false, sobald die Preistabelle fehlt (Migration noch nicht gelaufen) - dann nur Scryfall. */
  private preiseVerfuegbar = true;

  /**
   * Wie ScryfallService.cheapestPrices(), aber zuerst aus der eigenen DB (scryfall_card_prices,
   * nächtlich aus Scryfalls default_cards, sql/karten-cache-ausbau-2026-10-22.sql). Nur Karten,
   * die der Nachtlauf gar nicht kennt (frische Spoiler), gehen noch live an Scryfall - eine Karte
   * ohne Preis steht dort mit null und wird nicht erneut erfragt. Schlüssel wie dort.
   */
  async cheapestPrices(
    cardNames: string[],
  ): Promise<{ prices: Map<string, number>; incomplete: boolean }> {
    if (!this.preiseVerfuegbar) return this.scryfall.cheapestPrices(cardNames);
    const prices = new Map<string, number>();
    const byKey = new Map<string, string>();
    for (const name of cardNames) if (name.trim()) byKey.set(this.lookupKey(name), name);
    const bekannt = new Set<string>();
    for (const block of chunk([...byKey.keys()], 200)) {
      const { data, error } = await supabase
        .from('scryfall_card_prices')
        .select('name_normalized, eur')
        .in('name_normalized', block);
      if (error) {
        if (['42P01', 'PGRST205'].includes(error.code ?? '')) this.preiseVerfuegbar = false;
        return this.scryfall.cheapestPrices(cardNames);
      }
      for (const row of data ?? []) {
        bekannt.add(row.name_normalized);
        if (row.eur != null) prices.set(row.name_normalized, Number(row.eur));
      }
    }
    const fehlend = [...byKey].filter(([key]) => !bekannt.has(key)).map(([, name]) => name);
    if (fehlend.length === 0) return { prices, incomplete: false };
    const live = await this.scryfall.cheapestPrices(fehlend);
    for (const [key, eur] of live.prices) prices.set(key, eur);
    return { prices, incomplete: live.incomplete };
  }

  /** Einmal je Sitzung geladen (~200 Zeilen, ändert sich nur nachts). */
  private spellbookFlagsPromise: Promise<Map<string, SpellbookCardFlags>> | null = null;

  /**
   * Spellbook-Markierungen (MLD, Extra-Turns, Tutoren) je normalisiertem Namen. Bewusst die ganze
   * Tabelle: eine leere Map heißt dann eindeutig "noch kein Nachtlauf", nicht "keine Treffer".
   */
  async spellbookCardFlags(): Promise<Map<string, SpellbookCardFlags>> {
    this.spellbookFlagsPromise ??= (async () => {
      const { data, error } = await supabase
        .from('spellbook_card_flags')
        .select('name_normalized, mass_land_denial, extra_turn, tutor');

      if (error) {
        console.warn(
          'Spellbook-Kartenmarkierungen konnten nicht geladen werden, Rückfall auf die Textnäherung:',
          error.message,
        );
        // Nicht merken: beim nächsten Versuch soll es wieder gehen dürfen (z.B. wenn die
        // Migration zwischenzeitlich ausgeführt wurde).
        this.spellbookFlagsPromise = null;
        return new Map<string, SpellbookCardFlags>();
      }

      return new Map(
        (data ?? []).map((row) => [
          row.name_normalized as string,
          {
            massLandDenial: row.mass_land_denial as boolean,
            extraTurn: row.extra_turn as boolean,
            tutor: row.tutor as boolean,
          },
        ]),
      );
    })();

    return this.spellbookFlagsPromise;
  }

  /** Schlüssel, unter dem eine Karte in spellbookCardFlags() steht. */
  spellbookKey(cardName: string): string {
    return this.lookupKey(cardName);
  }

  /**
   * Anzahl spielbeendender Combos, vollständig im Deck (Win Cons im Deck-Check), über die Funktion
   * winning_combos_in_deck (Namen im Rumpf statt kilobytelanger URL). 0 bei Fehler.
   */
  async winningCombosIn(cardNames: string[], commanderNames: string[]): Promise<number> {
    const keys = [...new Set(cardNames.map((n) => this.lookupKey(n)).filter(Boolean))];
    if (keys.length === 0) return 0;

    const { data, error } = await supabase.rpc('winning_combos_in_deck', {
      deck_names: keys,
      commander_names: [...new Set(commanderNames.map((n) => this.lookupKey(n)).filter(Boolean))],
    });

    if (error) {
      console.warn(
        'Gewinn-Combos konnten nicht gezählt werden, Deck-Check ohne Gewinn-Combos:',
        error.message,
      );
      return 0;
    }
    return typeof data === 'number' ? data : 0;
  }

  /**
   * Zwei-Karten-Combos, deren ERSTE Karte im Deck liegt - reicht, weil eine vollständige Combo
   * beide enthält; die zweite prüft presentCombos(). Bei Fehler leer, die Einstufung läuft ohne
   * Combos weiter.
   */
  async twoCardCombosFor(cardNames: string[]): Promise<SpellbookTwoCardCombo[]> {
    const keys = [...new Set(cardNames.map((n) => this.lookupKey(n)).filter(Boolean))];
    if (keys.length === 0) return [];

    const combos: SpellbookTwoCardCombo[] = [];
    // Blöcke à 40, damit verbreitete Karten (Sol Ring) unter der 1000-Zeilen-Grenze bleiben.
    for (const block of chunk(keys, 40)) {
      const { data, error } = await supabase
        .from('spellbook_two_card_combos')
        .select(
          'id, card_a_normalized, card_b_normalized, a_must_be_commander, b_must_be_commander, mana_value_needed, bracket_tag, popularity',
        )
        .in('card_a_normalized', block);

      if (error) {
        console.warn(
          'Spellbook-Combos konnten nicht geladen werden, Bracket-Einstufung ohne Combo-Kriterium:',
          error.message,
        );
        return [];
      }

      for (const row of data ?? []) {
        combos.push({
          id: row.id as string,
          cardA: row.card_a_normalized as string,
          cardB: row.card_b_normalized as string,
          aMustBeCommander: row.a_must_be_commander as boolean,
          bMustBeCommander: row.b_must_be_commander as boolean,
          manaValueNeeded: (row.mana_value_needed as number | null) ?? null,
          bracketTag: (row.bracket_tag as SpellbookBracketTag | null) ?? null,
          popularity: (row.popularity as number | null) ?? null,
        });
      }
    }

    return combos;
  }

  /**
   * Combo-Finder: Combos, denen genau EINE Karte fehlt, über spellbook_combos_missing_one (die
   * Gruppierung geht nur in der DB). available === false = Funktion/Tabellen fehlen - unterschieden
   * von "keine Treffer".
   */
  async combosMissingOneCard(
    deckNames: string[],
    commanderNames: string[],
  ): Promise<{ rows: ComboSuggestionRow[]; available: boolean }> {
    const keys = [...new Set(deckNames.map((n) => this.lookupKey(n)).filter(Boolean))];
    if (keys.length === 0) return { rows: [], available: true };

    const { data, error } = await supabase.rpc('spellbook_combos_missing_one', {
      deck_names: keys,
      commander_names: [...new Set(commanderNames.map((n) => this.lookupKey(n)).filter(Boolean))],
    });

    if (error) {
      console.warn('Combo-Finder: Suche fehlgeschlagen:', error.message);
      return { rows: [], available: false };
    }

    // Null Treffer: prüfen, ob die Combo-Tabelle überhaupt gefüllt ist (nur im Null-Fall, kostet
    // sonst nichts).
    if ((data ?? []).length === 0) {
      const { data: probe, error: probeError } = await supabase
        .from('spellbook_combos')
        .select('id')
        .limit(1);
      if (probeError || (probe ?? []).length === 0) return { rows: [], available: false };
    }

    return {
      rows: (data ?? []).map((row: Record<string, unknown>) => ({
        comboId: row['combo_id'] as string,
        missing: row['missing_name'] as string,
        present: (row['present_names'] as string[] | null) ?? [],
        cardCount: row['card_count'] as number,
        produces: (row['produces'] as string[] | null) ?? [],
        description: (row['description'] as string | null) ?? '',
        manaNeeded: (row['mana_needed'] as string | null) ?? null,
        manaValueNeeded: (row['mana_value_needed'] as number | null) ?? null,
        popularity: (row['popularity'] as number | null) ?? null,
        comboCount: row['combo_count'] as number,
        totalCards: row['total_cards'] as number,
      })),
      available: true,
    };
  }

  /**
   * Volle Kartendaten zu normalisierten Namen (für Combo-Finder-Vorschläge außerhalb des Decks).
   * Ohne Scryfall-Rückfall - hunderte Einzelabfragen lohnen nicht für ein paar neue Karten.
   */
  async cardsByNormalizedNames(keys: string[]): Promise<Map<string, ScryfallCard>> {
    const result = new Map<string, ScryfallCard>();
    const eindeutig = [...new Set(keys.filter(Boolean))];
    if (eindeutig.length === 0) return result;

    for (const block of chunk(eindeutig, 200)) {
      const { data, error } = await supabase
        .from('scryfall_cards')
        .select(CardDataService.KARTEN_SPALTEN)
        .in('front_name_normalized', block);

      if (error) {
        console.warn('Kartendaten zu den Combo-Vorschlägen fehlen:', error.message);
        return result;
      }

      for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
        result.set(row['front_name_normalized'] as string, this.toCard(row));
      }
    }

    await this.applyGameChangerList(result.values());
    return result;
  }
}
