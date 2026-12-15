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
import { InfoToggle } from '../ui/info-toggle/info-toggle';

/**
 * „Statistik verwalten“ (Schritt 4 der Statistik-Konsolidierung, 15.12.2026): eine Seite für alles,
 * was ein Verwalter an der Statistik seiner Gruppe einstellt - Statistik-Jahre, wer welche Modi
 * sieht (für alle plus Ausnahmen), Ranglisten-Schwelle und „Ansehen als …“. Ersetzt die drei
 * Dialoge im ⋮ der Gruppe. Gespeichert wird wie vorher (group_stat_years, player_stat_visibility,
 * Qualifikationsschwellen) - keine Migration.
 */
@Component({
  selector: 'app-stats-admin-view',
  imports: [DatePipe, InfoToggle],
  templateUrl: './stats-admin-view.html',
  styleUrl: './stats-admin-view.scss',
})
export class StatsAdminView {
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

  constructor() {
    // Die Einstellungen hängen an der AKTIVEN Gruppe - aus dem ⋮ einer anderen Gruppe erst wechseln.
    effect(() => {
      const target = this.navigation.statsAdminGroupId();
      if (target && untracked(() => this.groupService.groupId()) !== target) {
        untracked(() => this.groupService.switchGroup(target));
      }
    });
  }

  close(): void {
    this.navigation.closeStatsAdmin();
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
}
