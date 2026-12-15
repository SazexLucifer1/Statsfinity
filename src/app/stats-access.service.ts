import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { supabase } from './supabase.client';
import { AuthService } from './auth.service';
import { GroupService } from './group.service';
import { MtgService } from './mtg.service';
import { ProfileService } from './profile.service';
import { GAME_MODES, GameMode, Match } from './models';
import { StatYear, StatYears } from './stat-years';
import {
  GroupAccess,
  OPEN_ACCESS,
  countsForOthers,
  isMyMatch,
  showInHistory,
} from './stats-access';

/** Was je Gruppe geladen wird (für alle eigenen Gruppen, nicht nur die aktive). */
interface GroupRules {
  statYears: StatYears;
  hiddenModes: ReadonlySet<GameMode>;
  myName: string | null;
  historyOpen: boolean;
}

/**
 * Liefert die Daten für das Regelwerk in stats-access.ts - je Gruppe des eingeloggten Kontos.
 * Für die aktive Gruppe kommen Jahre, Modus-Sperren und der eigene Name aus MtgService (dieselben
 * Signale wie im Statistik-Tab, damit beide nie auseinanderlaufen); für die übrigen Gruppen lädt
 * der Service sie einmal nach, denn Deck-Partien können aus mehreren Gruppen stammen.
 */
@Injectable({ providedIn: 'root' })
export class StatsAccessService {
  private readonly auth = inject(AuthService);
  private readonly groupService = inject(GroupService);
  private readonly mtg = inject(MtgService);
  private readonly profileService = inject(ProfileService);

  private readonly otherGroups = signal<ReadonlyMap<string, GroupRules>>(new Map());
  private readonly historyOpenByGroup = signal<ReadonlyMap<string, boolean>>(new Map());
  /** false, solange sql/match-verlauf-schalter-2026-12-14.sql fehlt - dann kein Schalter. */
  readonly historySwitchAvailable = signal(true);

  /** Erfüllt, sobald die Regeln aller eigenen Gruppen geladen sind (vorher wäre jede andere Gruppe offen). */
  private readyPromise: Promise<void>;
  private markReady: () => void = () => {};
  private readyFor: string | null | undefined = undefined;

  private readonly isDeveloper = computed(
    () => this.profileService.profile()?.isDeveloper === true,
  );

  /** Regeln der aktiven Gruppe, reaktiv aus MtgService. */
  private readonly activeAccess = computed<GroupAccess | null>(() => {
    const groupId = this.groupService.groupId();
    if (!groupId) return null;
    // In „Ansehen als …“ die Sperren und der Name der angesehenen Person (MtgService.viewAs).
    const myName = this.mtg.viewerName();
    const modes = myName ? this.mtg.statVisibility().get(myName) : undefined;
    return {
      statYears: this.mtg.statYears(),
      canSeeLocked: this.mtg.canSeeLockedYears(),
      hiddenModes: new Set(GAME_MODES.filter((m) => modes?.get(m) === false)),
      historyOpen: this.historyOpenByGroup().get(groupId) ?? false,
      myName,
    };
  });

  constructor() {
    this.readyPromise = new Promise((resolve) => (this.markReady = resolve));
    effect(() => {
      const userId = this.auth.currentUser()?.id ?? null;
      const groupIds = this.groupService.myGroups().map((g) => g.id);
      // Neues Konto: bis zum Laden wieder "nicht fertig", sonst filterte man mit fremden Regeln.
      if (userId !== this.readyFor) {
        this.readyFor = userId;
        this.readyPromise = new Promise((resolve) => (this.markReady = resolve));
      }
      // Erst laden, wenn die Gruppenliste steht - sonst gälte "keine Gruppen" als fertig.
      if (userId && this.groupService.loading()) return;
      untracked(() => void this.load(userId, groupIds));
    });
  }

  /**
   * Regeln für eine Gruppe. undefined = Partie ohne bekannte Gruppe (die Abfrage lud group_id
   * nicht) -> aktive Gruppe. null = Freundesspiel -> keine Einschränkung. Eine Gruppe, in der ich
   * nicht bin, kann ich ohnehin nicht lesen -> offen.
   */
  accessFor(groupId: string | null | undefined): GroupAccess {
    if (groupId === null) return OPEN_ACCESS;
    const active = this.activeAccess();
    const activeId = this.groupService.groupId();
    if (groupId === undefined || groupId === activeId) return active ?? OPEN_ACCESS;
    const rules = this.otherGroups().get(groupId);
    if (!rules) return OPEN_ACCESS;
    return {
      ...rules,
      canSeeLocked:
        this.isDeveloper() || this.groupService.hasPermissionFor(groupId, 'stats.visibility'),
      historyOpen: this.historyOpenByGroup().get(groupId) ?? false,
    };
  }

  /** Wartet, bis die Regeln der übrigen Gruppen da sind - vor dem ersten Filtern aufrufen. */
  ready(): Promise<void> {
    return this.readyPromise;
  }

  /** R2/R3: nur Partien, die in Zahlen über andere Personen oder die Gruppe zählen dürfen. */
  forOthers<T extends Match>(matches: readonly T[]): T[] {
    return matches.filter((m) => countsForOthers(m, this.accessFor(m.groupId)));
  }

  /** R2/R3 für einzelne Partie-Angaben (z. B. Deck-Zahlen, die ohne ganze Partie geladen werden). */
  countsForOthers(m: { date: string; mode: GameMode; groupId?: string | null }): boolean {
    return countsForOthers(m, this.accessFor(m.groupId));
  }

  /** R2 Match-Verlauf: eigene Partien immer, fremde nach Freigabe bzw. Admin-Schalter. */
  forHistory<T extends Match>(matches: readonly T[]): T[] {
    return matches.filter((m) => showInHistory(m, this.accessFor(m.groupId)));
  }

  /** R1/R4: habe ich in der Partie mitgespielt? */
  isMine(m: Match): boolean {
    return isMyMatch(m, this.accessFor(m.groupId));
  }

  /** Admin-Schalter der aktiven Gruppe: Match-Verlauf trotz Sperre für alle. */
  readonly activeHistoryOpen = computed(() => this.activeAccess()?.historyOpen ?? false);

  async setHistoryOpen(groupId: string, open: boolean): Promise<boolean> {
    if (!this.groupService.hasPermissionFor(groupId, 'stats.visibility')) return false;
    const { error } = await supabase.rpc('set_locked_history_visible', {
      p_group_id: groupId,
      p_visible: open,
    });
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883')
        this.historySwitchAvailable.set(false);
      else console.error('Konnte den Verlauf-Schalter nicht speichern:', error);
      return false;
    }
    this.historyOpenByGroup.update((map) => new Map(map).set(groupId, open));
    return true;
  }

  private async load(userId: string | null, groupIds: string[]): Promise<void> {
    if (!userId || groupIds.length === 0) {
      this.otherGroups.set(new Map());
      this.historyOpenByGroup.set(new Map());
      this.markReady();
      return;
    }

    const [yearsRes, playersRes, groupsRes] = await Promise.all([
      supabase
        .from('group_stat_years')
        .select('group_id, year, released, closed_at')
        .in('group_id', groupIds),
      supabase
        .from('players')
        .select('id, group_id, display_name')
        .eq('user_id', userId)
        .in('group_id', groupIds),
      supabase.from('groups').select('id, locked_history_visible').in('id', groupIds),
    ]);
    if (userId !== this.readyFor) return; // inzwischen anderes Konto

    if (groupsRes.error) {
      if (groupsRes.error.code === '42703') this.historySwitchAvailable.set(false);
      else console.error('Konnte den Verlauf-Schalter nicht laden:', groupsRes.error);
    } else {
      this.historySwitchAvailable.set(true);
      this.historyOpenByGroup.set(
        new Map(
          ((groupsRes.data as { id: string; locked_history_visible: boolean | null }[]) ?? []).map(
            (g) => [g.id, g.locked_history_visible === true],
          ),
        ),
      );
    }

    const players =
      (playersRes.data as { id: string; group_id: string; display_name: string }[] | null) ?? [];
    const playerGroup = new Map(players.map((p) => [p.id, p.group_id]));
    let visibility: { player_id: string; game_mode: GameMode; visible: boolean }[] = [];
    if (players.length > 0) {
      const { data } = await supabase
        .from('player_stat_visibility')
        .select('player_id, game_mode, visible')
        .in(
          'player_id',
          players.map((p) => p.id),
        );
      visibility = (data as typeof visibility | null) ?? [];
    }

    const rules = new Map<string, GroupRules>();
    for (const id of groupIds) {
      rules.set(id, {
        statYears: new Map<number, StatYear>(),
        hiddenModes: new Set<GameMode>(),
        myName: players.find((p) => p.group_id === id)?.display_name ?? null,
        historyOpen: false,
      });
    }
    // Fehlt die Tabelle (Migration nicht gelaufen), bleibt alles frei - wie im Statistik-Tab.
    for (const row of (yearsRes.data as
      { group_id: string; year: number; released: boolean; closed_at: string | null }[] | null) ??
      []) {
      (rules.get(row.group_id)?.statYears as Map<number, StatYear> | undefined)?.set(row.year, {
        year: row.year,
        released: row.released,
        closedAt: row.closed_at,
      });
    }
    for (const row of visibility) {
      if (row.visible !== false) continue;
      const groupId = playerGroup.get(row.player_id);
      if (groupId)
        (rules.get(groupId)?.hiddenModes as Set<GameMode> | undefined)?.add(row.game_mode);
    }
    this.otherGroups.set(rules);
    this.markReady();
  }
}
