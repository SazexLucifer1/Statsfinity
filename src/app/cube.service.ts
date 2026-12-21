import { Injectable, effect, inject, signal } from '@angular/core';
import { NavigationService } from './navigation.service';
import { supabase } from './supabase.client';
import { AuthService } from './auth.service';
import { DeckFormat } from './models';
import { CubeColumnKey } from './cube-layout';

/**
 * Cube-Builder: eigene Cubes mit Kartenliste (Wunsch des Users, 17.10.2026, Vorbild CubeCobra).
 * Tabellen und Begründung der schlanken Form: sql/cubes-2026-10-17.sql. Nicht die Gruppen-Cubes
 * aus MtgService.cubes() - die sind nur Namen fürs Erfassen einer Partie.
 *
 * Angezeigt in cube-view/ als eigene Seite wie die Sammlung. Fehlt die Migration, schaltet sich
 * alles beim ersten 42P01/PGRST205 still ab (`available`).
 */

export interface CubeSummary {
  id: string;
  name: string;
  description: string;
  collectionOnly: boolean;
  /** Format des Cubes; null = freier Modus (sql/cube-format-2026-10-19.sql). */
  format: DeckFormat | null;
  cardCount: number;
  updatedAt: string;
  /** Besitzer; fremde Cubes öffnet die Cube-Seite nur lesend. */
  ownerId: string | null;
  /** Nur bei öffentlichen Listen (public_cubes()) gefüllt. */
  ownerName?: string | null;
  /** true = nur der Besitzer sieht ihn (sql/cubes-oeffentlich-2026-10-21.sql). */
  isPrivate: boolean;
  /**
   * Karte, deren Artwork der Kopf des Cubes zeigt; null = wechselnd zufällig
   * (sql/cube-kopf-artwork-2026-12-21.sql).
   */
  bannerArt: string | null;
  /**
   * Sammlung prüfen mit genau dem gewählten Artwork statt nur der Karte (Wunsch des Users,
   * 21.12.2026, z. B. für Flavor-Cubes); gilt nur für Karten mit gewähltem Druck.
   */
  artStrict: boolean;
}

export interface CubeCard {
  cardName: string;
  /** Gewählter Druck fürs Bild; null = Standardbild. */
  scryfallId: string | null;
  quantity: number;
  addedAt: string;
  /** Selbst gesetzte Spalte (CubeCobra-Import); null = gerechnet. */
  colorCategory: CubeColumnKey | null;
}

function isMissingMigration(error: { code?: string } | null): boolean {
  return !!error && ['42P01', 'PGRST205', 'PGRST200'].includes(error.code ?? '');
}

function toSummary(row: any): CubeSummary {
  const cards = (row.cube_list_cards as { quantity: number }[] | null) ?? [];
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    collectionOnly: !!row.collection_only,
    format: (row.format as DeckFormat | null) ?? null,
    cardCount: cards.reduce((sum, c) => sum + (c.quantity ?? 1), 0),
    updatedAt: row.updated_at,
    ownerId: row.user_id ?? null,
    isPrivate: !!row.is_private,
    bannerArt: row.banner_art ?? null,
    artStrict: !!row.art_strict,
  };
}

@Injectable({ providedIn: 'root' })
export class CubeService {
  private readonly auth = inject(AuthService);

  readonly available = signal(true);
  /** Eigene Cubes; null = noch nicht geladen. */
  readonly cubes = signal<CubeSummary[] | null>(null);

  /**
   * Offene Seite: null = zu, `cubeId` null = die Übersicht der eigenen Cubes. `readonly` = ein
   * fremder Cube (Profil, Suche, Neuigkeiten) - nur ansehen, "Zurück" schließt die Seite ganz.
   */
  readonly view = signal<{ cubeId: string | null; readonly?: boolean } | null>(null);
  /** Der gerade angesehene fremde Cube (steht nicht in `cubes`). */
  readonly foreignCube = signal<CubeSummary | null>(null);

  private readonly navigation = inject(NavigationService);

  constructor() {
    // Cube-Seite als Schritt im Verlauf; ein fremder Cube nimmt seine Kopfdaten mit.
    this.navigation.registerPlace<{
      cubeId: string | null;
      readonly?: boolean;
      foreign: CubeSummary | null;
    }>('cube', {
      value: () => {
        const view = this.view();
        return view ? { ...view, foreign: view.readonly ? this.foreignCube() : null } : null;
      },
      id: (v) => JSON.stringify([v.cubeId, !!v.readonly]),
      restore: (v) => {
        this.foreignCube.set(v?.foreign ?? null);
        this.view.set(v ? { cubeId: v.cubeId, ...(v.readonly ? { readonly: true } : {}) } : null);
      },
    });
    // Bei Kontowechsel die Cubes des vorigen Kontos sofort vergessen.
    let uidBefore: string | null = null;
    effect(() => {
      const uid = this.auth.currentUser()?.id ?? null;
      if (uid === uidBefore) return;
      uidBefore = uid;
      this.cubes.set(null);
      this.view.set(null);
    });
  }

  openList(): void {
    this.view.set({ cubeId: null });
  }

  openCube(cubeId: string): void {
    this.view.set({ cubeId });
  }

  /**
   * Öffnet einen beliebigen Cube: den eigenen zum Bearbeiten, einen fremden nur lesend. Mit
   * `known` (aus einer öffentlichen Liste) ohne weitere Anfrage.
   */
  async openAny(cubeId: string, known?: CubeSummary): Promise<void> {
    const me = this.auth.currentUser()?.id ?? null;
    let cube = known ?? null;
    if (!cube) {
      const { data, error } = await supabase
        .from('cube_lists')
        .select(`${this.columns()}, cube_list_cards(quantity)`)
        .eq('id', cubeId)
        .maybeSingle();
      if (error?.code === '42703' && this.dropNewestColumn()) return this.openAny(cubeId);
      if (error) console.error('Konnte Cube nicht laden:', error);
      if (!data) return;
      cube = toSummary(data);
    } else if (this.artSettingsAvailable()) {
      // Öffentliche Listen kennen die Artwork-Einstellungen nicht - einzeln nachfragen.
      const { data } = await supabase
        .from('cube_lists')
        .select('banner_art, art_strict')
        .eq('id', cubeId)
        .maybeSingle();
      cube = {
        ...cube,
        bannerArt: (data?.banner_art as string | null) ?? null,
        artStrict: !!data?.art_strict,
      };
    }
    if (me && cube.ownerId === me) {
      this.foreignCube.set(null);
      this.view.set({ cubeId });
      return;
    }
    this.foreignCube.set(cube);
    this.view.set({ cubeId, readonly: true });
  }

  /** Zurück-Knopf der Cube-Seite: einen Schritt im Verlauf zurück, ohne vorigen Schritt wie back(). */
  stepBack(): void {
    this.navigation.back(() => this.back());
  }

  /** Aus einem Cube zurück zur Übersicht, aus der Übersicht ganz zu - ein fremder Cube ganz zu. */
  back(): void {
    const view = this.view();
    if (view?.readonly) {
      this.view.set(null);
      this.foreignCube.set(null);
      return;
    }
    this.view.set(view?.cubeId ? { cubeId: null } : null);
  }

  /** false, solange sql/cubes-oeffentlich-2026-10-21.sql fehlt - dann gibt es keine öffentlichen Cubes. */
  readonly publicAvailable = signal(true);

  /** Öffentliche Cubes (Suche-Tab) bzw. die eines Besitzers (fremdes Profil), neueste zuerst. */
  async publicCubes(opts: {
    userId?: string;
    query?: string;
    offset?: number;
    limit?: number;
  }): Promise<CubeSummary[]> {
    if (!this.publicAvailable()) return [];
    const { data, error } = await supabase.rpc('public_cubes', {
      p_user_id: opts.userId ?? null,
      p_query: opts.query ?? null,
      p_limit: opts.limit ?? 30,
      p_offset: opts.offset ?? 0,
    });
    if (error) {
      if (['PGRST202', '42883'].includes(error.code ?? '')) this.publicAvailable.set(false);
      else console.error('Konnte öffentliche Cubes nicht laden:', error);
      return [];
    }
    return ((data ?? []) as any[]).map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description ?? '',
      collectionOnly: false,
      format: (r.format as DeckFormat | null) ?? null,
      cardCount: r.card_count ?? 0,
      updatedAt: r.updated_at,
      ownerId: r.owner_id ?? null,
      ownerName: r.owner_name ?? null,
      isPrivate: false,
      bannerArt: null,
      artStrict: false,
    }));
  }

  /** false, solange sql/cube-format-2026-10-19.sql fehlt - dann gibt es keine Formatwahl. */
  readonly formatAvailable = signal(true);

  /** false, solange sql/cubes-oeffentlich-2026-10-21.sql fehlt - dann kein Privat-Schalter. */
  readonly privacyAvailable = signal(true);

  /**
   * false, solange sql/cube-artwork-2026-12-21.sql fehlt - dann wechselt das Kopf-Artwork immer
   * und die Sammlung wird nur nach Karten geprüft.
   */
  readonly artSettingsAvailable = signal(true);

  /** Bei 42703 die jüngste noch abgefragte Spalte abschalten; false = keine mehr übrig. */
  private dropNewestColumn(): boolean {
    if (this.artSettingsAvailable()) this.artSettingsAvailable.set(false);
    else if (this.privacyAvailable()) this.privacyAvailable.set(false);
    else if (this.formatAvailable()) this.formatAvailable.set(false);
    else return false;
    return true;
  }

  private columns(): string {
    return `id, user_id, name, description, collection_only, updated_at${this.formatAvailable() ? ', format' : ''}${this.privacyAvailable() ? ', is_private' : ''}${this.artSettingsAvailable() ? ', banner_art, art_strict' : ''}`;
  }

  async loadCubes(): Promise<CubeSummary[]> {
    const uid = this.auth.currentUser()?.id;
    if (!uid || !this.available()) return [];
    let { data, error } = await supabase
      .from('cube_lists')
      .select(`${this.columns()}, cube_list_cards(quantity)`)
      .eq('user_id', uid)
      .order('updated_at', { ascending: false });
    if (error?.code === '42703' && this.dropNewestColumn()) return this.loadCubes();
    if (error) {
      if (isMissingMigration(error)) this.available.set(false);
      else console.error('Konnte Cubes nicht laden:', error);
      return [];
    }
    const list = (data ?? []).map(toSummary);
    this.cubes.set(list);
    return list;
  }

  async create(name: string, format: DeckFormat | null = null): Promise<CubeSummary | null> {
    const trimmed = name.trim().slice(0, 80);
    if (!trimmed || !this.auth.currentUser()) return null;
    const row: Record<string, unknown> = { name: trimmed };
    if (this.formatAvailable()) row['format'] = format;
    const { data, error } = await supabase
      .from('cube_lists')
      .insert(row)
      .select(this.columns())
      .single();
    if (error) {
      if (isMissingMigration(error)) this.available.set(false);
      console.error('Konnte Cube nicht anlegen:', error);
      return null;
    }
    const cube = toSummary(data);
    this.cubes.update((list) => [cube, ...(list ?? [])]);
    return cube;
  }

  async update(
    id: string,
    patch: Partial<
      Pick<
        CubeSummary,
        | 'name'
        | 'description'
        | 'collectionOnly'
        | 'format'
        | 'isPrivate'
        | 'bannerArt'
        | 'artStrict'
      >
    >,
  ): Promise<boolean> {
    const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) row['name'] = patch.name.trim().slice(0, 80);
    if (patch.description !== undefined) row['description'] = patch.description.slice(0, 2000);
    if (patch.collectionOnly !== undefined) row['collection_only'] = patch.collectionOnly;
    if (patch.format !== undefined && this.formatAvailable()) row['format'] = patch.format;
    if (patch.isPrivate !== undefined && this.privacyAvailable())
      row['is_private'] = patch.isPrivate;
    if (patch.bannerArt !== undefined && this.artSettingsAvailable())
      row['banner_art'] = patch.bannerArt;
    if (patch.artStrict !== undefined && this.artSettingsAvailable())
      row['art_strict'] = patch.artStrict;
    const { error } = await supabase.from('cube_lists').update(row).eq('id', id);
    if (error) {
      console.error('Konnte Cube nicht speichern:', error);
      return false;
    }
    this.cubes.update((list) => list?.map((c) => (c.id === id ? { ...c, ...patch } : c)) ?? null);
    return true;
  }

  async remove(id: string): Promise<boolean> {
    const { error } = await supabase.from('cube_lists').delete().eq('id', id);
    if (error) {
      console.error('Konnte Cube nicht löschen:', error);
      return false;
    }
    this.cubes.update((list) => list?.filter((c) => c.id !== id) ?? null);
    return true;
  }

  /** false, solange sql/cube-packs-2026-10-19.sql fehlt - dann gelten Einstellungen nur bis zum Neuladen. */
  readonly packsAvailable = signal(true);

  /** Booster-Einstellungen und gespeicherte Aufteilung eines Cubes (roh, siehe cube-packs.ts). */
  async loadPackData(cubeId: string): Promise<{ settings: unknown; split: unknown } | null> {
    if (!this.packsAvailable()) return null;
    const { data, error } = await supabase
      .from('cube_lists')
      .select('pack_settings, pack_split')
      .eq('id', cubeId)
      .single();
    if (error) {
      if (error.code === '42703') this.packsAvailable.set(false);
      else console.error('Konnte Booster-Einstellungen nicht laden:', error);
      return null;
    }
    return { settings: data.pack_settings, split: data.pack_split };
  }

  async savePackData(
    cubeId: string,
    patch: { settings?: unknown; split?: unknown },
  ): Promise<void> {
    if (!this.packsAvailable()) return;
    const row: Record<string, unknown> = {};
    if (patch.settings !== undefined) row['pack_settings'] = patch.settings;
    if (patch.split !== undefined) row['pack_split'] = patch.split;
    const { error } = await supabase.from('cube_lists').update(row).eq('id', cubeId);
    if (error) {
      if (error.code === '42703' || error.code === 'PGRST204') this.packsAvailable.set(false);
      else console.error('Konnte Booster-Einstellungen nicht speichern:', error);
    }
  }

  /** false, solange sql/cube-farbkategorie-2026-10-19.sql fehlt. */
  readonly categoryAvailable = signal(true);

  async loadCards(cubeId: string): Promise<CubeCard[]> {
    const all: CubeCard[] = [];
    // In Seiten zu 1000 - so viele liefert PostgREST höchstens auf einmal.
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from('cube_list_cards')
        .select(
          `card_name, scryfall_id, quantity, added_at${this.categoryAvailable() ? ', color_category' : ''}`,
        )
        .eq('cube_id', cubeId)
        .order('card_name')
        .range(from, from + 999);
      if (error?.code === '42703' && this.categoryAvailable()) {
        this.categoryAvailable.set(false);
        return this.loadCards(cubeId);
      }
      if (error) {
        console.error('Konnte Cube-Karten nicht laden:', error);
        return all;
      }
      all.push(
        ...((data ?? []) as any[]).map((r) => ({
          cardName: r.card_name,
          scryfallId: r.scryfall_id ?? null,
          quantity: r.quantity,
          addedAt: r.added_at,
          colorCategory: (r.color_category as CubeColumnKey | null) ?? null,
        })),
      );
      if (!data || data.length < 1000) return all;
    }
  }

  /** Schreibt Karten mit ihrer neuen Anzahl (upsert); Anzahl 0 nimmt sie heraus. */
  async saveCards(
    cubeId: string,
    cards: Pick<CubeCard, 'cardName' | 'scryfallId' | 'quantity' | 'colorCategory'>[],
  ): Promise<boolean> {
    const keep = cards.filter((c) => c.quantity > 0);
    const drop = cards.filter((c) => c.quantity <= 0).map((c) => c.cardName);
    if (keep.length) {
      const { error } = await supabase.from('cube_list_cards').upsert(
        keep.map((c) => ({
          cube_id: cubeId,
          card_name: c.cardName,
          scryfall_id: c.scryfallId,
          quantity: Math.min(99, c.quantity),
          ...(this.categoryAvailable() ? { color_category: c.colorCategory } : {}),
        })),
      );
      if (error) {
        console.error('Konnte Cube-Karten nicht speichern:', error);
        return false;
      }
    }
    if (drop.length) {
      const { error } = await supabase
        .from('cube_list_cards')
        .delete()
        .eq('cube_id', cubeId)
        .in('card_name', drop);
      if (error) {
        console.error('Konnte Cube-Karten nicht entfernen:', error);
        return false;
      }
    }
    // Damit der zuletzt bearbeitete Cube in der Übersicht oben steht.
    await supabase
      .from('cube_lists')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', cubeId);
    return true;
  }
}
