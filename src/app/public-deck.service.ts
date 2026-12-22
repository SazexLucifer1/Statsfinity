import { Injectable, Injector, inject } from '@angular/core';
import { supabase } from './supabase.client';
import { DeckService } from './deck.service';
import { StatsAccessService } from './stats-access.service';
import { AuthService } from './auth.service';

export interface PublicDeck {
  id: string;
  /** Account des Besitzers - null bei Decks accountloser Spieler. Nur dafür da, dem Besitzer unter seinem eigenen Deck den Löschknopf an fremden Kommentaren zu zeigen (siehe deck-comments). */
  userId: string | null;
  name: string;
  format: string | null;
  updatedAt: string;
  edhrecTag: string | null;
  colorIdentity: string[];
  commanderTypes: string[];
  /** Name + individuell gewähltes Artwork (deck_cards.image_url) jedes markierten Commanders - dieselbe Priorität wie deck-list.ts' commanderImageUrl, damit das Bild hier mit dem in der Deck-Ansicht übereinstimmt. */
  commanders: { name: string; imageUrl: string | null }[];
}

export interface PublicDeckStats {
  games: number;
  wins: number;
  winRate: number;
}

export interface PublicDeckFilters {
  name?: string;
  /** Exakte Farbidentität - sortiert, für den eq()-Vergleich gegen decks.color_identity. */
  colors?: string[];
  /** decks.edhrec_tag, exakt (siehe archetypeOptions()). */
  archetype?: string | null;
  /** Muss in decks.commander_types enthalten sein. */
  creatureType?: string | null;
  sort: 'recent' | 'winRate';
}

/** Obergrenze für die Grundmenge, über die "neu"/"Winrate" sortiert wird - siehe searchPublicDecks(). */
const MAX_RESULTS = 300;

/**
 * Schlanker, eigenständiger Service für den öffentlichen "Decks"-Suchreiter (alle nicht-privaten
 * Decks aller Nutzer, auch ohne Login lesbar - siehe sql/public-deck-browse-2026-08-26.sql für die
 * nötige RLS-Änderung). Bewusst NICHT DeckService erweitert - der ist auf eingeloggte
 * Nutzer/eigene Decks zugeschnitten (Erstellen/Löschen/Umbenennen); hier geht es rein um Lesen
 * über ALLE Nutzer hinweg.
 */
@Injectable({ providedIn: 'root' })
export class PublicDeckService {
  /** Lazy: DeckService und Freigaben braucht nur der Rückfall für Decks der eigenen Gruppen. */
  private readonly injector = inject(Injector);

  /**
   * Sucht öffentliche Decks über die gegebenen Filter. Begrenzt auf die MAX_RESULTS zuletzt
   * aktualisierten Treffer, bevor sortiert/angezeigt wird - eine "Winrate"-Sortierung über
   * wirklich JEDES öffentliche Deck aller Zeiten bräuchte eine serverseitige Sortier-/
   * Aggregations-Lösung; dieselbe bewusste Grenze (Grundmenge laden, Winrate clientseitig
   * nachsortieren) nutzt bereits deck-list.ts für die eigene Deck-Liste.
   *
   * Die Zahlen kommen als eigenes Promise: Nur die Sortierung nach Winrate braucht sie sofort,
   * sonst stünde die Liste erst nach der langsamsten Abfrage da. `onIds` meldet die Treffer,
   * sobald sie feststehen, damit der Aufrufer Weiteres gleichzeitig laden kann.
   */
  async searchPublicDecks(
    filters: PublicDeckFilters,
    onIds?: (deckIds: string[]) => void,
  ): Promise<{ decks: PublicDeck[]; stats: Promise<Map<string, PublicDeckStats>> }> {
    // Gelöschte Decks (Grabsteine, siehe DeckService.deleteDeck()) gehören nicht ins Stöbern: Sie
    // zählen zwar in den Ranglisten weiter, haben aber keine Kartenliste mehr zum Ansehen.
    const abfrage = () => {
      let query = DeckService.nurLebende(
        supabase
          .from('decks')
          .select('id, user_id, name, format, updated_at, edhrec_tag, color_identity, commander_types')
          .eq('is_private', false)
          // Importierte Precons gehören nicht ins Stöbern (Wunsch des Users, 16.12.2026): Sie
          // füllten die Liste, und es gibt dafür den eigenen Reiter "Precons".
          .not('is_precon', 'is', true)
          .order('updated_at', { ascending: false })
          .limit(MAX_RESULTS)
      );

      const name = filters.name?.trim();
      if (name) query = query.ilike('name', `%${name}%`);
      if (filters.colors && filters.colors.length > 0) {
        // .eq() serialisiert ein JS-Array NICHT als Postgres-Array-Literal (nur String(array), also
        // "B,G" ohne geschweifte Klammern) - das scheitert am text[]-Cast der Spalte und lässt die
        // Query mit Fehler fehlschlagen, was searchPublicDecks() dann als leeres Ergebnis behandelt.
        // Deshalb hier selbst das Literal-Format "{B,G}" bauen.
        const sorted = [...filters.colors].sort();
        query = query.eq('color_identity', `{${sorted.join(',')}}`);
      }
      if (filters.archetype) query = query.eq('edhrec_tag', filters.archetype);
      if (filters.creatureType) query = query.contains('commander_types', [filters.creatureType]);
      return query;
    };

    let { data, error } = await abfrage();
    // Steht die Grabstein-Migration noch aus, kennt Postgres deleted_at nicht - dann ohne den
    // Filter erneut, statt die Suche leer zu lassen (dieselbe Mechanik wie in DeckService).
    if (DeckService.fehlendeSpalteAbgeschaltet(error)) ({ data, error } = await abfrage());

    if (error || !data) {
      console.error('Konnte öffentliche Decks nicht laden:', error);
      return { decks: [], stats: Promise.resolve(new Map()) };
    }

    const deckIds = (data as any[]).map((row) => row.id as string);
    onIds?.(deckIds);
    const stats = this.getStats(
      deckIds,
      (data as any[]).map((row) => ({ id: row.id as string, userId: row.user_id as string | null })),
    );
    const commanders = await this.getCommanders(deckIds);

    const decks: PublicDeck[] = (data as any[]).map((row) => ({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      format: row.format,
      updatedAt: row.updated_at,
      edhrecTag: row.edhrec_tag,
      colorIdentity: row.color_identity ?? [],
      commanderTypes: row.commander_types ?? [],
      commanders: commanders.get(row.id) ?? [],
    }));

    if (filters.sort === 'winRate') {
      const zahlen = await stats;
      decks.sort((a, b) => {
        const sa = zahlen.get(a.id) ?? { games: 0, wins: 0, winRate: 0 };
        const sb = zahlen.get(b.id) ?? { games: 0, wins: 0, winRate: 0 };
        return sb.winRate - sa.winRate || sb.games - sa.games;
      });
    }

    return { decks, stats };
  }

  /**
   * Ein einzelnes öffentliches Deck über seine ID - für den Deck-Link aus dem QR-Code des
   * Steckbriefs (siehe NavigationService.deckLink()). Das gescannte Deck steht in keiner
   * Trefferliste, es muss also einzeln geholt werden.
   *
   * null heißt "gibt es nicht, ist gelöscht oder ist privat" - und zwar ohne Unterschied: Wer den
   * Link nicht öffnen darf, soll aus der Antwort nicht ablesen können, dass es das Deck gibt. Die
   * RLS-Regel (sql/public-deck-browse-2026-08-26.sql) sorgt ohnehin dafür, dass hier nichts
   * Privates ankommt; der is_private-Filter steht trotzdem da, weil der Besitzer selbst sein
   * privates Deck sonst über diesen Weg in der ÖFFENTLICHEN Ansicht öffnen könnte - und dort dann
   * Kommentare unter einem Deck stünden, das niemand sonst sieht.
   */
  async getPublicDeck(deckId: string): Promise<PublicDeck | null> {
    const abfrage = () =>
      DeckService.nurLebende(
        supabase
          .from('decks')
          .select('id, user_id, name, format, updated_at, edhrec_tag, color_identity, commander_types')
          .eq('id', deckId)
          .eq('is_private', false),
      ).maybeSingle();

    let { data, error } = await abfrage();
    if (DeckService.fehlendeSpalteAbgeschaltet(error)) ({ data, error } = await abfrage());

    if (error) {
      console.error('Konnte öffentliches Deck nicht laden:', error);
      return null;
    }
    if (!data) return null;

    const row = data as any;
    const commanders = await this.getCommanders([row.id]);
    return {
      id: row.id,
      userId: row.user_id,
      name: row.name,
      format: row.format,
      updatedAt: row.updated_at,
      edhrecTag: row.edhrec_tag,
      colorIdentity: row.color_identity ?? [],
      commanderTypes: row.commander_types ?? [],
      commanders: commanders.get(row.id) ?? [],
    };
  }

  /**
   * Alle markierten Commander pro Deck (nicht nur der erste - wichtig für Partner-Decks), inklusive
   * des individuell gewählten Artworks (deck_cards.image_url). Wird für die Kartenbild-Anzeige
   * gebraucht - ein reiner Namens-Lookup bei Scryfall (frühere Version) liefert das generische/
   * neueste Artwork zum Namen, das vom tatsächlich im Deck hinterlegten Bild abweichen kann (z.B.
   * nach Nutzung des Artwork-Pickers im Deck-Editor).
   */
  private async getCommanders(deckIds: string[]): Promise<Map<string, { name: string; imageUrl: string | null }[]>> {
    const result = new Map<string, { name: string; imageUrl: string | null }[]>();
    if (deckIds.length === 0) return result;

    const { data, error } = await supabase
      .from('deck_cards')
      .select('deck_id, card_name, image_url')
      .eq('is_commander', true)
      .in('deck_id', deckIds);

    if (error || !data) {
      console.error('Konnte Commander nicht laden:', error);
      return result;
    }

    for (const row of data as any[]) {
      const list = result.get(row.deck_id) ?? [];
      list.push({ name: row.card_name, imageUrl: row.image_url });
      result.set(row.deck_id, list);
    }
    return result;
  }

  /** Liest die vorab aggregierten Sieg-/Partienzahlen über die deck_public_stats()-Funktion (SECURITY
   * DEFINER mit fest gesetztem search_path, siehe deck-public-stats-function-2026-08-30.sql - vorher
   * eine View, die der Supabase Security Advisor als "Security Definer View" kritisch einstufte). */
  private async getStats(
    deckIds: string[],
    owners: { id: string; userId: string | null }[] = [],
  ): Promise<Map<string, PublicDeckStats>> {
    const result = new Map<string, PublicDeckStats>();
    if (deckIds.length === 0) return result;

    const { data, error } = await supabase.rpc('deck_public_stats', { p_deck_ids: deckIds });

    if (error || !data) {
      console.error('Konnte Deck-Statistiken nicht laden:', error);
      return result;
    }

    // Decks von Personen aus meinen Gruppen kommen ohne Zahlen (R6, sql/statistik-server-2026-12-15.sql):
    // für sie gelten die Freigaben der Gruppe, eigene Decks zählen ganz (R1).
    const groupDeckIds: string[] = [];
    for (const row of data as any[]) {
      if (row.in_my_group === true) {
        groupDeckIds.push(row.deck_id);
        continue;
      }
      const games = Number(row.games ?? 0);
      const wins = Number(row.wins ?? 0);
      result.set(row.deck_id, { games, wins, winRate: games > 0 ? (wins / games) * 100 : 0 });
    }
    if (groupDeckIds.length > 0) {
      const deckService = this.injector.get(DeckService);
      const access = this.injector.get(StatsAccessService);
      const me = this.injector.get(AuthService).currentUser()?.id;
      const ownerOf = new Map(owners.map((o) => [o.id, o.userId]));
      const own = groupDeckIds.filter((id) => !!me && ownerOf.get(id) === me);
      const others = groupDeckIds.filter((id) => !own.includes(id));
      await access.ready();
      const [ownStats, otherStats] = await Promise.all([
        deckService.getDeckStatsForDecks(own),
        deckService.getDeckStatsForDecks(others, (m) => access.countsForOthers(m)),
      ]);
      for (const id of groupDeckIds) {
        const s = ownStats.get(id) ?? otherStats.get(id) ?? { games: 0, wins: 0, winRate: 0 };
        result.set(id, { games: s.games, wins: s.wins, winRate: s.winRate });
      }
    }
    return result;
  }

  /**
   * Kartenliste eines einzelnen öffentlichen Decks (Hauptdeck und Companion, ohne Maybeboard) - für
   * die Leseansicht. Der Companion steht in deck_cards zugleich im Maybeboard (siehe
   * sql/deck-companion-2026-12-19.sql) und kommt deshalb über das `or` mit.
   */
  async loadDeckCards(
    deckId: string,
  ): Promise<{ name: string; quantity: number; isCommander: boolean; isCompanion: boolean }[]> {
    const abfrage = () => {
      const mitCompanion = DeckService.companionSpalteVerfuegbar;
      let q = supabase
        .from('deck_cards')
        .select(mitCompanion ? 'card_name, quantity, is_commander, is_companion' : 'card_name, quantity, is_commander')
        .eq('deck_id', deckId)
        .eq('is_token', false);
      q = mitCompanion ? q.or('is_maybeboard.eq.false,is_companion.eq.true') : q.eq('is_maybeboard', false);
      return q;
    };
    let { data, error } = await abfrage();
    if (DeckService.companionSpalteVerfuegbar && DeckService.istCompanionSpaltenFehler(error)) {
      DeckService.companionSpalteVerfuegbar = false;
      ({ data, error } = await abfrage());
    }

    if (error || !data) {
      console.error('Konnte Deckliste nicht laden:', error);
      return [];
    }
    return (data as any[]).map((row) => ({
      name: row.card_name,
      quantity: row.quantity,
      isCommander: row.is_commander,
      isCompanion: row.is_companion === true,
    }));
  }

  /** Distinkte Archetyp-Werte (decks.edhrec_tag) unter allen öffentlichen Decks - für das Archetyp-Dropdown. */
  async archetypeOptions(): Promise<string[]> {
    const abfrage = () =>
      DeckService.nurLebende(supabase.from('decks').select('edhrec_tag'))
        .eq('is_private', false)
        .not('edhrec_tag', 'is', null);

    let { data, error } = await abfrage();
    if (DeckService.fehlendeSpalteAbgeschaltet(error)) ({ data, error } = await abfrage());

    if (error || !data) return [];
    return [...new Set((data as any[]).map((row) => row.edhrec_tag as string))].sort();
  }
}
