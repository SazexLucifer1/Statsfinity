import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { I18nService } from '../i18n.service';
import { MtgService } from '../mtg.service';
import { GroupService } from '../group.service';
import { NavigationService } from '../navigation.service';
import { DialogService } from '../dialog.service';
import { StatsAccessService } from '../stats-access.service';
import { GAME_MODES, GameMode } from '../models';
import { isYearReleased, statYearsOf } from '../stat-years';
import { GROUP_PERMISSION_CATEGORIES, GroupPermission, GroupRole } from '../group-permissions';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import { GroupSelect } from '../ui/group-select/group-select';
import { ScrollFade } from '../ui/scroll-fade/scroll-fade';
import { Icon } from '../ui/icon/icon';
import { FormsModule } from '@angular/forms';

/**
 * „Gruppe verwalten“ (Schritt 4 der Statistik-Konsolidierung, 15.12.2026): eine Seite für alles,
 * was ein Verwalter an seiner Gruppe einstellt - Rollen und Rechte (nur Besitzer), Statistik-Jahre,
 * wer welche Modi sieht (für alle plus Ausnahmen), Ranglisten-Schwelle und „Ansehen als …“.
 * Ersetzt die Dialoge Rechte, Sichtbarkeit, Statistik-Jahre und Qualifikation im ⋮ der Gruppe.
 * Arbeitet immer auf der AKTIVEN Gruppe; oben lässt sie sich wechseln (ui/group-select).
 * Gespeichert wird wie vorher - keine Migration.
 */
type AdminTab = 'roles' | 'years' | 'modes' | 'ranking' | 'danger';

@Component({
  selector: 'app-group-admin-view',
  imports: [DatePipe, FormsModule, InfoToggle, GroupSelect, Icon, ScrollFade],
  templateUrl: './group-admin-view.html',
  styleUrl: './group-admin-view.scss',
})
export class GroupAdminView {
  readonly i18n = inject(I18nService);
  readonly mtg = inject(MtgService);
  readonly groupService = inject(GroupService);
  readonly navigation = inject(NavigationService);
  readonly statsAccess = inject(StatsAccessService);
  private readonly dialog = inject(DialogService);

  readonly modes = GAME_MODES;
  readonly champion = this.mtg.champion;

  readonly canManageVisibility = computed(() =>
    this.groupService.hasPermission('stats.visibility'),
  );
  readonly canManageQualification = computed(() =>
    this.groupService.hasPermission('stats.qualificationThreshold'),
  );

  /** Darf alle Partien der Gruppe löschen (Danger Zone, bis 17.12.2026 im Statistik-Überblick). */
  readonly canResetAll = computed(() => this.groupService.hasPermission('group.resetAllData'));

  /** Darf in der gerade gewählten Gruppe überhaupt etwas verwalten. */
  readonly canManageAnything = computed(
    () =>
      this.groupService.isOwner() ||
      this.canManageVisibility() ||
      this.canManageQualification() ||
      this.canResetAll(),
  );

  constructor() {
    // Die Einstellungen hängen an der AKTIVEN Gruppe - aus dem ⋮ einer anderen Gruppe einmal
    // dorthin wechseln. Danach wechselt nur noch die Auswahl oben.
    const target = this.navigation.groupAdminGroupId();
    if (target && this.groupService.groupId() !== target) this.groupService.switchGroup(target);

    // Rollen und Mitglieder je Gruppe neu laden (nur der Besitzer verteilt Rechte).
    effect(() => {
      const groupId = this.groupService.groupId();
      const owner = this.groupService.isOwner();
      untracked(() => {
        this.closeRoleEditor();
        this.addedExceptions.set([]);
        this.groupRoles.set([]);
        this.permissionsMembers.set([]);
        if (groupId && owner) void this.loadRoles(groupId);
      });
    });
  }

  /** Zurück-Knopf: einen Schritt im Verlauf zurück (NavigationService), sonst schließen. */
  back(): void {
    this.navigation.back(() => this.close());
  }

  close(): void {
    this.navigation.closeGroupAdmin();
  }

  // --- Reiter (Aufräumen 16.12.2026): ein Bereich zur Zeit, nur die mit Recht ---

  readonly tabs = computed<{ id: AdminTab; label: string }[]>(() => {
    const list: { id: AdminTab; label: string }[] = [];
    if (this.groupService.isOwner()) list.push({ id: 'roles', label: 'group.admin.tabRoles' });
    if (this.canManageVisibility() && this.mtg.statYearsAvailable())
      list.push({ id: 'years', label: 'group.admin.tabYears' });
    if (this.canManageVisibility() || this.viewAsCandidates().length > 0)
      list.push({ id: 'modes', label: 'group.admin.tabModes' });
    if (this.canManageQualification())
      list.push({ id: 'ranking', label: 'group.admin.tabRanking' });
    if (this.canResetAll()) list.push({ id: 'danger', label: 'stats.dangerZone' });
    return list;
  });

  private readonly chosenTab = signal<AdminTab | null>(null);

  /** Gewählter Reiter; fehlt das Recht dafür (z. B. nach Gruppenwechsel), der erste erlaubte. */
  readonly tab = computed<AdminTab | null>(() => {
    const ids = this.tabs().map((t) => t.id);
    const chosen = this.chosenTab();
    return chosen && ids.includes(chosen) ? chosen : (ids[0] ?? null);
  });

  setTab(id: AdminTab): void {
    this.chosenTab.set(id);
  }

  /** Alle Rechte einer Rolle als Text - für den Tooltip in der kompakten Rollenliste. */
  rolePermissionText(role: GroupRole): string {
    return role.permissions.map((p) => this.i18n.t('permission.' + p)).join(', ');
  }

  // --- Statistik-Jahre ---

  /** Alle Jahre mit Partien, das laufende und die schon eingestellten; neuestes zuerst. */
  readonly statYearList = computed<number[]>(() => {
    const years = this.mtg.statYears();
    return [...new Set([...statYearsOf(this.mtg.history(), years), ...years.keys()])].sort(
      (a, b) => b - a,
    );
  });

  /** Das laufende Jahr: nur dieses lässt sich abschließen, ältere endeten schon. */
  readonly currentStatYear = computed(() => this.statYearList()[0] ?? null);

  isYearReleased(year: number): boolean {
    return isYearReleased(year, this.mtg.statYears());
  }

  yearClosedAt(year: number): string | null {
    return this.mtg.statYears().get(year)?.closedAt ?? null;
  }

  async setYearReleased(year: number, released: boolean): Promise<void> {
    if (this.isYearReleased(year) === released) return;
    await this.mtg.setStatYear(year, { released }, this.statYearList());
  }

  /** Jahr jetzt abschließen: Partien ab jetzt zählen zum nächsten Jahr, dieses wird freigegeben. */
  async closeYear(year: number): Promise<void> {
    const ok = await this.dialog.confirm(
      this.i18n.t('group.statYears.closeConfirm', { year, next: year + 1 }),
    );
    if (!ok) return;
    const known = this.statYearList();
    await this.mtg.setStatYear(year, { released: true, closedAt: new Date().toISOString() }, known);
    // Das neue Jahr ausdrücklich sperren, bis es selbst abgeschlossen wird
    if (!this.mtg.statYears().has(year + 1))
      await this.mtg.setStatYear(year + 1, { released: false });
  }

  async reopenYear(year: number): Promise<void> {
    await this.mtg.setStatYear(year, { closedAt: null });
  }

  /** Match-Verlauf gesperrter Jahre für alle öffnen bzw. auf die eigenen Partien beschränken. */
  async setHistoryOpen(open: boolean): Promise<void> {
    const groupId = this.groupService.groupId();
    if (!groupId || this.statsAccess.activeHistoryOpen() === open) return;
    await this.statsAccess.setHistoryOpen(groupId, open);
  }

  // --- Spielmodi: für alle plus Ausnahmen ---

  /** Mitglieder mit Konto - nur für sie gibt es Sperren (ohne Konto sieht niemand etwas). */
  readonly members = computed(() =>
    this.mtg.allPlayers().filter((name) => !!this.mtg.playerUserIds()[name]),
  );

  /** Fehlender Eintrag = sichtbar (wie in StatsAccessService). */
  isVisible(name: string, mode: GameMode): boolean {
    return this.mtg.statVisibility().get(name)?.get(mode) !== false;
  }

  /** Stand „für alle“ je Modus: was die Mehrheit der Mitglieder hat (bei Gleichstand sichtbar). */
  readonly baseVisible = computed(() => {
    const members = this.members();
    const map = new Map<GameMode, boolean>();
    for (const mode of GAME_MODES) {
      const visible = members.filter((n) => this.isVisible(n, mode)).length;
      map.set(mode, visible * 2 >= members.length);
    }
    return map;
  });

  isBaseVisible(mode: GameMode): boolean {
    return this.baseVisible().get(mode) ?? true;
  }

  /** Von Hand hinzugefügte Ausnahmen, die (noch) genau wie alle eingestellt sind. */
  private readonly addedExceptions = signal<string[]>([]);

  private differsFromBase(name: string): boolean {
    return GAME_MODES.some((mode) => this.isVisible(name, mode) !== this.isBaseVisible(mode));
  }

  readonly exceptions = computed(() => {
    const added = this.addedExceptions();
    return this.members().filter((n) => added.includes(n) || this.differsFromBase(n));
  });

  readonly exceptionCandidates = computed(() => {
    const ex = new Set(this.exceptions());
    return this.members().filter((n) => !ex.has(n));
  });

  /** Ein Modus für alle: setzt ihn bei jedem Mitglied, Ausnahmen eingeschlossen. */
  async toggleBase(mode: GameMode): Promise<void> {
    const visible = !this.isBaseVisible(mode);
    // Ausnahmen behalten ihre eigene Einstellung - sonst wäre jede Ausnahme nach einem Klick weg.
    const ex = new Set(this.exceptions());
    const names = this.members().filter((n) => !ex.has(n));
    await this.mtg.setStatVisibilityMany(names.map((name) => ({ name, mode, visible })));
  }

  async toggleException(name: string, mode: GameMode): Promise<void> {
    this.keepAsException(name);
    await this.mtg.setStatVisibility(name, mode, !this.isVisible(name, mode));
  }

  addException(name: string): void {
    if (name) this.keepAsException(name);
  }

  private keepAsException(name: string): void {
    this.addedExceptions.update((list) => (list.includes(name) ? list : [...list, name]));
  }

  /** Ausnahme entfernen: die Person bekommt wieder den Stand aller. */
  async removeException(name: string): Promise<void> {
    this.addedExceptions.update((list) => list.filter((n) => n !== name));
    await this.mtg.setStatVisibilityMany(
      GAME_MODES.map((mode) => ({ name, mode, visible: this.isBaseVisible(mode) })),
    );
  }

  // --- Ranglisten-Schwelle ---

  readonly qualificationModes: readonly (GameMode | 'Alle')[] = ['Alle', ...GAME_MODES];

  /** Wirksame Mindestspielzahl: Wert der Gruppe, sonst der App-Standard (10 bei „Alle“, sonst 3). */
  qualificationValue(mode: GameMode | 'Alle'): number {
    return this.mtg.qualificationSettings().get(mode) ?? (mode === 'Alle' ? 10 : 3);
  }

  async updateQualificationValue(mode: GameMode | 'Alle', value: string): Promise<void> {
    const parsed = Math.max(0, Math.floor(Number(value)));
    if (!Number.isFinite(parsed)) return;
    await this.mtg.setQualificationThreshold(mode, parsed);
  }

  // --- Ansehen als … ---

  readonly viewAsCandidates = computed(() =>
    this.members().filter((n) => n !== this.mtg.myPlayerName()),
  );

  /** Öffnet die Gruppen-Statistik so, wie die gewählte Person sie sieht (nur Anzeige). */
  viewAs(name: string): void {
    if (!name) return;
    this.navigation.openGroupStats();
    this.mtg.viewAs.set(name);
  }

  // --- Rollen und Rechte (nur Besitzer): benannte Rechte-Bündel anlegen und Mitgliedern
  // zuweisen - siehe GroupService.loadGroupRoles()/createRole()/updateRole()/deleteRole()/
  // assignRole(). Vorher ein Dialog im ⋮ der Gruppe. ---

  readonly permissionCategories = GROUP_PERMISSION_CATEGORIES;
  readonly permissionsMembers = signal<
    { userId: string; displayName: string; role: string; customRoleId: string | null }[]
  >([]);
  readonly permissionsBusy = signal(false);
  readonly groupRoles = signal<GroupRole[]>([]);

  readonly showRoleEditor = signal(false);
  /** null = neue Rolle wird angelegt, sonst ID der gerade bearbeiteten Rolle. */
  readonly editingRoleId = signal<string | null>(null);
  readonly roleNameDraft = signal('');
  readonly rolePermissionsDraft = signal<Set<GroupPermission>>(new Set());

  private async loadRoles(groupId: string): Promise<void> {
    this.permissionsBusy.set(true);
    const [members, roles] = await Promise.all([
      this.groupService.loadGroupMembers(groupId),
      this.groupService.loadGroupRoles(groupId),
    ]);
    if (this.groupService.groupId() !== groupId) return;
    // Der Besitzer hat immer alle Rechte - eine Zeile für ihn hätte keine Wirkung.
    this.permissionsMembers.set(members.filter((m) => m.role !== 'owner'));
    this.groupRoles.set(roles);
    this.permissionsBusy.set(false);
  }

  openRoleEditor(role?: GroupRole): void {
    this.editingRoleId.set(role?.id ?? null);
    this.roleNameDraft.set(role?.name ?? '');
    this.rolePermissionsDraft.set(new Set(role?.permissions ?? []));
    this.showRoleEditor.set(true);
  }

  closeRoleEditor(): void {
    this.showRoleEditor.set(false);
    this.editingRoleId.set(null);
    this.roleNameDraft.set('');
    this.rolePermissionsDraft.set(new Set());
  }

  toggleDraftPermission(permission: GroupPermission): void {
    this.rolePermissionsDraft.update((set) => {
      const next = new Set(set);
      if (next.has(permission)) next.delete(permission);
      else next.add(permission);
      return next;
    });
  }

  async saveRole(): Promise<void> {
    const groupId = this.groupService.groupId();
    const name = this.roleNameDraft().trim();
    if (!groupId || !name) return;
    const permissions = Array.from(this.rolePermissionsDraft());
    const editingId = this.editingRoleId();
    if (editingId) {
      const ok = await this.groupService.updateRole(editingId, { name, permissions });
      if (!ok) return;
      this.groupRoles.update((roles) =>
        roles.map((r) => (r.id === editingId ? { ...r, name, permissions } : r)),
      );
    } else {
      const created = await this.groupService.createRole(groupId, name, permissions);
      if (!created) return;
      this.groupRoles.update((roles) => [...roles, created]);
    }
    this.closeRoleEditor();
  }

  async deleteRole(role: GroupRole): Promise<void> {
    if (!(await this.dialog.confirm(this.i18n.t('group.deleteRoleConfirm', { name: role.name }))))
      return;
    const ok = await this.groupService.deleteRole(role.id);
    if (!ok) return;
    this.groupRoles.update((roles) => roles.filter((r) => r.id !== role.id));
    this.permissionsMembers.update((members) =>
      members.map((m) => (m.customRoleId === role.id ? { ...m, customRoleId: null } : m)),
    );
  }

  async assignRoleToMember(userId: string, roleId: string): Promise<void> {
    const groupId = this.groupService.groupId();
    if (!groupId) return;
    const resolvedRoleId = roleId || null;
    const permissions = resolvedRoleId
      ? (this.groupRoles().find((r) => r.id === resolvedRoleId)?.permissions ?? [])
      : [];
    const ok = await this.groupService.assignRole(groupId, userId, resolvedRoleId, permissions);
    if (!ok) return;
    this.permissionsMembers.update((members) =>
      members.map((m) => (m.userId === userId ? { ...m, customRoleId: resolvedRoleId } : m)),
    );
  }

  // --- Danger Zone: alle Partien der Gruppe löschen ---

  readonly showResetConfirm = signal(false);
  readonly resetConfirmText = signal('');
  readonly canConfirmReset = computed(() => this.i18n.isDeleteConfirmed(this.resetConfirmText()));
  readonly resetError = signal('');
  readonly resetBusy = signal(false);

  openResetConfirm(): void {
    this.showResetConfirm.set(true);
    this.resetConfirmText.set('');
  }

  closeResetConfirm(): void {
    this.showResetConfirm.set(false);
    this.resetConfirmText.set('');
    this.resetError.set('');
  }

  async confirmReset(): Promise<void> {
    if (!this.canConfirmReset()) return;
    this.resetBusy.set(true);
    this.resetError.set('');
    const result = await this.mtg.resetAllData();
    this.resetBusy.set(false);
    if (!result.success) {
      this.resetError.set(result.error ?? this.i18n.t('stats.msg.unknownDeleteError'));
      return;
    }
    this.closeResetConfirm();
  }
}
