import {
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { I18nService } from '../i18n.service';
import { StatsAccessService } from '../stats-access.service';
import { StatsFilterService } from '../stats-filter.service';
import { StatsFilterBar } from '../ui/stats-filter-bar/stats-filter-bar';
import { GroupService } from '../group.service';
import { supabase } from '../supabase.client';
import { MtgService } from '../mtg.service';
import { DeckService, CardAndColorStats, DeckOwner } from '../deck.service';
import { CardPreviewService } from '../card-preview.service';
import { ProfileService } from '../profile.service';
import { NavigationService } from '../navigation.service';
import { GameMode, Match } from '../models';
import { PersonMatches, accountEntries, didWin, headToHeadRecord, mergePeopleMatches } from '../match-insights';
import { countsForPlayers } from '../match-utils';
import { statYearOf } from '../stat-years';
import { colorComboLabel, colorLabel, colorRadarData, sortColors } from '../color-combo-names';
import { COLORLESS, COLOR_AXES } from '../color-filter-match';
import { podiumRestOffset, splitPodium } from '../rank-sort';
import { PerformanceStats } from '../performance-stats/performance-stats';
import { MatchInsights } from '../match-insights/match-insights';
import { PlayerMatchHistory } from '../player-match-history/player-match-history';
import { FriendsStats } from '../friends-stats/friends-stats';
import { PlayerAvatar } from '../player-avatar/player-avatar';
import { BarChart, BarChartDatum } from '../ui/bar-chart/bar-chart';
import { RadarChart, RadarChartDatum } from '../ui/radar-chart/radar-chart';
import { Meter } from '../ui/meter/meter';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';
import { Podium, PodiumEntry, PODIUM_SIZE } from '../ui/podium/podium';
import { SplitBar, SplitSegment } from '../ui/split-bar/split-bar';
import { Pager } from '../ui/pager/pager';

/** Eine Person, deren Statistik gezeigt wird - mit Konto (userId) oder nur als Gruppen-Spieler. */
export interface StatsPerson {
  userId: string | null;
  /** Anzeigename (Profilname, sonst Name in der Gruppe). */
  name: string;
  /** Name in der aktiven Gruppe, null = spielt dort nicht. */
  groupName: string | null;
  avatarUrl: string | null;
}

/**
 * Persönliche Statistik einer Person im Statistik-Tab (Wunsch des Users, 20.10.2026): vorher stand
 * die eigene Statistik im Profil, die der anderen nur verstreut. Umschaltbar zwischen allen Gruppen
 * (my_matches() plus Freundesspiele, wie friends-stats/) und der aktiven Gruppe
 * (mtg.history()). Mit `compareWith` (ich) kommt der direkte Vergleich dazu.
 */
type Chapter = 'overview' | 'cards' | 'decks' | 'opponents' | 'history';
const CARDS_MAX = 100;
const CARDS_PAGE_SIZE = 10;
const CHAPTERS: readonly Chapter[] = ['overview', 'cards', 'decks', 'opponents', 'history'];

@Component({
  selector: 'app-personal-stats',
  imports: [
    FriendsStats,
    StatsFilterBar,
    FormsModule,
    DecimalPipe,
    PerformanceStats,
    MatchInsights,
    PlayerMatchHistory,
    PlayerAvatar,
    BarChart,
    RadarChart,
    Meter,
    CardThumb,
    ManaSymbol,
    Podium,
    SplitBar,
    Pager,
  ],
  templateUrl: './personal-stats.html',
  styleUrl: './personal-stats.scss',
  // Unterreiter (Kapitel): blendet die übrigen Kästen aus, Stile in src/styles/_stats-boxes.scss.
  host: { '[attr.data-chapter-view]': 'showFriends() ? null : chapter()' },
})
export class PersonalStats {
  readonly i18n = inject(I18nService);
  private readonly mtg = inject(MtgService);
  private readonly deckService = inject(DeckService);
  private readonly cardPreview = inject(CardPreviewService);
  private readonly profileService = inject(ProfileService);
  private readonly navigation = inject(NavigationService);

  // --- Unterreiter (Wunsch des Users, 17.12.2026): immer nur ein Kapitel sichtbar ---

  readonly chapters = CHAPTERS;
  readonly chapter = signal<Chapter>('overview');

  /** Wechselt das Kapitel; auf dem Handy rückt der gewählte Reiter in der Leiste ins Bild. */
  openChapter(c: Chapter, event: Event): void {
    this.chapter.set(c);
    (event.currentTarget as HTMLElement | null)?.scrollIntoView({
      inline: 'center',
      block: 'nearest',
      behavior: 'smooth',
    });
  }

  /**
   * Wer in Gegner und Rauswürfen anklickbar ist (öffnet seine Seite): in der aktiven Gruppe alle,
   * über alle Gruppen nur Spieler der aktiven Gruppe, in einer anderen Gruppe niemand.
   */
  readonly linkNames = computed<ReadonlySet<string> | null>(() => {
    if (this.effectiveScope() === 'group') return this.otherGroup() ? new Set() : null;
    const names = new Set<string>();
    for (const m of this.personMatches()) {
      for (const p of m.players) if (this.mtg.playerIdFor(p.name)) names.add(p.name);
    }
    return names;
  });

  /**
   * Fremde Person: Sprung in ihr Profil (Decks, Lieblingscommander, alles über die Gruppe hinaus) -
   * dieselbe Ansicht wie „Profil ansehen“ im Gruppen-Tab (Wunsch des Users, 14.12.2026). Spieler
   * ohne Konto bekommen das Spielerprofil der aktiven Gruppe, ohne beides gibt es keinen Knopf.
   */
  readonly canOpenProfile = computed(() => {
    const p = this.person();
    if (!this.compareWith()) return false;
    return !!p.userId || (!!p.groupName && !!this.mtg.playerIdFor(p.groupName));
  });

  async openProfile(): Promise<void> {
    const p = this.person();
    if (p.userId) {
      this.navigation.goToTab('profile');
      await this.profileService.viewProfile(p.userId);
      return;
    }
    const playerId = p.groupName ? this.mtg.playerIdFor(p.groupName) : null;
    if (!playerId || !p.groupName) return;
    this.navigation.goToTab('profile');
    this.profileService.viewNpcProfile(playerId, p.groupName);
  }

  private readonly statsAccess = inject(StatsAccessService);

  readonly person = input.required<StatsPerson>();
  /** Gesetzt = fremde Person, verglichen mit mir. */
  readonly compareWith = input<StatsPerson | null>(null);
  /** Zeigt einen Zurück-Knopf (Spieler aus einer Liste geöffnet). */
  readonly showBack = input(false);
  readonly back = output<void>();
  /**
   * Dritte Wahl „Mit Freunden“ im Umschalter (Freundesspiele ohne Gruppe, friends-stats/). Nur auf
   * der eigenen Seite; vorher war das ein eigener Reiter oben im Statistik-Tab.
   */
  readonly friendsOption = input(false);

  readonly podiumSize = PODIUM_SIZE;

  readonly scope = signal<'all' | 'group' | 'friends'>('all');
  /**
   * Jahr, Format und Modus aus der gemeinsamen Auswahl des Statistik-Tabs (StatsFilterService,
   * Schritt 3b): bleiben beim Wechsel zu Gruppe und Global stehen. Steht das gewählte Jahr hier
   * nicht zur Auswahl (gesperrt), gilt hier „Alle Zeiten“.
   */
  readonly filter = inject(StatsFilterService);
  readonly year = computed(() => this.filter.yearIn(this.availableYears()));
  readonly format = computed(() => this.filter.format());

  /** Auf der Seite eines anderen Spielers sind meine gesperrten Modi ausgegraut (R3). */
  readonly blockedModes = computed<GameMode[]>(() =>
    this.compareWith() ? [...this.statsAccess.accessFor(undefined).hiddenModes] : [],
  );

  /**
   * Ohne Konto gibt es nur die Gruppe, ohne Platz in der Gruppe nur "alle". Andere Personen nur in
   * der aktiven Gruppe (R2, stats-access.ts): deren Freigaben gelten je Gruppe, eine Summe über
   * fremde Gruppen hinweg ließe sich nicht ehrlich freigeben.
   */
  readonly canChooseScope = computed(
    () => !this.compareWith() && !!this.person().userId && this.groupChoices().length > 0,
  );

  private readonly groupService = inject(GroupService);

  /** Mein Spieler je Gruppe (players mit meiner user_id), für die Gruppen-Auswahl. */
  private readonly myPlayers = signal<{ groupId: string; playerId: string; name: string }[]>([]);

  /**
   * Gruppen zur Wahl (Wunsch des Users, 15.12.2026: statt nur „Aktive Gruppe“ jede eigene Gruppe):
   * alle, in denen ich einen Spieler habe. Die aktive steht zuerst.
   */
  readonly groupChoices = computed(() => {
    const active = this.groupService.groupId();
    const players = this.myPlayers();
    return this.groupService
      .myGroups()
      .filter((g) => (g.id === active ? !!this.person().groupName : players.some((p) => p.groupId === g.id)))
      .sort((a, b) => (a.id === active ? -1 : b.id === active ? 1 : a.name.localeCompare(b.name)));
  });

  /** Gewählte Gruppe, null = die aktive. */
  readonly chosenGroupId = signal<string | null>(null);
  /** Die gewählte Gruppe ist eine andere als die aktive (Partien selbst nachgeladen). */
  readonly otherGroup = computed(() => {
    const id = this.chosenGroupId();
    if (!id || id === this.groupService.groupId() || this.compareWith()) return null;
    return this.myPlayers().find((p) => p.groupId === id) ?? null;
  });
  private readonly otherGroupMatches = signal<Match[]>([]);

  /** Wert der Auswahl: leer, solange nicht „Gruppe“ gewählt ist (jede Wahl löst dann aus). */
  readonly groupSelectValue = computed(() =>
    !this.showFriends() && this.effectiveScope() === 'group'
      ? (this.otherGroup()?.groupId ?? this.groupService.groupId() ?? '')
      : '',
  );

  chooseGroup(groupId: string): void {
    this.chosenGroupId.set(groupId === this.groupService.groupId() ? null : groupId);
    this.scope.set('group');
  }
  /** Umschalter oben: auf der eigenen Seite, sobald es mehr als eine Wahl gibt. */
  readonly showScopeSwitch = computed(
    () => !this.compareWith() && !!this.person().userId && (this.canChooseScope() || this.friendsOption()),
  );
  /** „Mit Freunden“ gewählt: statt der eigenen Zahlen steht friends-stats/ da. */
  readonly showFriends = computed(
    () => this.friendsOption() && !this.compareWith() && this.scope() === 'friends',
  );
  readonly effectiveScope = computed<'all' | 'group'>(() => {
    const p = this.person();
    if (this.compareWith() || !p.userId) return 'group';
    if (!p.groupName && !this.otherGroup()) return 'all';
    const scope = this.scope();
    // Während „Mit Freunden“ offen ist, nichts über alle Gruppen nachladen.
    return scope === 'friends' ? 'group' : scope;
  });

  readonly loading = signal(false);
  private readonly allGroupsMatches = signal<Match[]>([]);

  /**
   * Fremde Person (compareWith gesetzt) und kein Recht auf gesperrte Statistik-Jahre: dieselbe
   * Sperre wie in der Gruppen-Ansicht des Statistik-Tabs (Wunsch des Users, 10.12.2026). Sonst
   * öffnete ein Tipp auf einen Namen in der Rangliste 2025 dessen Seite, und dort ließ sich das
   * gesperrte Jahr wählen - samt Winrate. Gesperrte Jahre fehlen dann ganz: in der Jahresauswahl,
   * in "Alle Zeiten", im Jahresrückblick und im Match-Verlauf. Die eigene Seite bleibt offen.
   */
  readonly yearLock = computed(() => !!this.compareWith() && !this.mtg.canSeeLockedYears());

  /** Andere Person: nur freigegebene Jahre und Modi (R2); die eigene Seite bleibt offen (R1). */
  private unlocked(matches: Match[]): Match[] {
    return this.compareWith() ? this.statsAccess.forOthers(matches) : matches;
  }

  /**
   * Jahr einer Partie: immer das Statistik-Jahr ihrer Gruppe (R7, seit 3b auch auf der eigenen
   * Seite). Freundesspiele haben keine Gruppe und damit das Kalenderjahr.
   */
  private yearOf(m: Match): number {
    return statYearOf(m.date, this.statsAccess.accessFor(m.groupId).statYears);
  }

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    this.watchLoneBoxes();
    effect(() => {
      const person = this.person();
      const other = this.compareWith();
      // Über alle Gruppen nur die eigene Seite (siehe canChooseScope).
      if (!person.userId || other) return;
      untracked(() => void this.loadAllGroups(person, other));
    });

    effect(() => {
      const userId = this.person().userId;
      if (!userId || this.compareWith()) return;
      void supabase
        .from('players')
        .select('id, group_id, display_name')
        .eq('user_id', userId)
        .then(({ data }) => {
          const rows = (data as { id: string; group_id: string; display_name: string }[] | null) ?? [];
          this.myPlayers.set(rows.map((r) => ({ groupId: r.group_id, playerId: r.id, name: r.display_name })));
        });
    });

    effect(() => {
      const other = this.otherGroup();
      this.otherGroupMatches.set([]);
      if (!other) return;
      untracked(() => {
        this.loading.set(true);
        void this.mtg.loadMatchesForGroups([other.groupId]).then((matches) => {
          if (this.otherGroup()?.groupId !== other.groupId) return;
          this.otherGroupMatches.set(matches);
          this.loading.set(false);
        });
      });
    });

    effect(() => {
      const ids = this.personDeckIds();
      const known = untracked(() => this.deckColors());
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length === 0) return;
      void this.deckService.getColorIdentities(missing).then((loaded) => {
        const next = new Map(this.deckColors());
        for (const [id, c] of loaded) next.set(id, c);
        this.deckColors.set(next);
      });
    });

    effect(() => {
      const owner = this.cardStatsOwner();
      const year = this.year();
      if (!owner) {
        this.cardAndColorStats.set(null);
        return;
      }
      void this.statsAccess
        .ready()
        .then(() =>
          this.deckService.getCardAndColorStats(
            owner,
            year === 'Alle'
              ? undefined
              : (playedAt, groupId) => statYearOf(playedAt, this.statsAccess.accessFor(groupId).statYears) === year,
          ),
        )
        .then((stats) => {
          if (this.cardStatsOwner() === owner) this.cardAndColorStats.set(stats);
        });
    });
  }

  /**
   * Desktop-Raster ohne Lücken (Rückmeldung des Users, 17.12.2026): Welche Kästen ein Kapitel hat,
   * hängt von den Daten ab, und eine ungerade Zahl ließ rechts neben dem letzten Kasten eine leere
   * Hälfte. Ein Kasten, der allein in seiner Reihe steht, geht deshalb über die ganze Breite. Gilt
   * für alle Kapitel und die Freunde-Ansicht, die Kästen der Kind-Komponenten (display: contents)
   * eingeschlossen.
   */
  private watchLoneBoxes(): void {
    if (typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        this.fillLoneBoxes();
      });
    };
    const resize = new ResizeObserver(schedule);
    const mutations = new MutationObserver(schedule);
    resize.observe(this.host.nativeElement);
    mutations.observe(this.host.nativeElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-chapter-view'],
    });
    inject(DestroyRef).onDestroy(() => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
    });
  }

  private fillLoneBoxes(): void {
    const host = this.host.nativeElement;
    const boxes = [...host.querySelectorAll<HTMLElement>('section.glass-card')];
    for (const box of boxes) box.classList.remove('stats-lone-wide');
    if (getComputedStyle(host).display !== 'grid') return;
    const inGrid = (el: HTMLElement): boolean => {
      for (let p = el.parentElement; p && p !== host; p = p.parentElement) {
        if (getComputedStyle(p).display !== 'contents') return false;
      }
      return true;
    };
    const rows = new Map<number, HTMLElement[]>();
    for (const box of boxes) {
      if (box.getClientRects().length === 0 || !inGrid(box)) continue;
      const top = Math.round(box.getBoundingClientRect().top);
      rows.set(top, [...(rows.get(top) ?? []), box]);
    }
    const full = host.clientWidth * 0.75;
    for (const row of rows.values()) {
      if (row.length === 1 && row[0].getBoundingClientRect().width < full) {
        row[0].classList.add('stats-lone-wide');
      }
    }
  }

  private loadToken = 0;

  private async loadAllGroups(person: StatsPerson, other: StatsPerson | null): Promise<void> {
    const token = ++this.loadToken;
    this.loading.set(true);
    const people = [person, ...(other ? [other] : [])];
    const [mine, friendGames] = await Promise.all([this.mtg.loadMyMatches(), this.mtg.loadFriendMatches()]);
    // Rückfall, solange sql/statistik-server-2026-12-15.sql fehlt: die alte öffentliche Liste.
    const entries = mine
      ? people.map((p) => (p.userId ? accountEntries(mine, p.userId) : null))
      : await Promise.all(
          people.map((p) => (p.userId ? this.mtg.loadPublicMatchesForUser(p.userId) : null)),
        );
    if (token !== this.loadToken) return;
    // Die Partien der aktiven Gruppe zuerst: Sie kommen vollständig (auch mit privaten Decks),
    // die Liste aller Gruppen lässt deren Namen weg - mergePeopleMatches behält je Partie die erste.
    const sources: PersonMatches[] = people.map((p, i) => ({
      userId: p.userId ?? '',
      name: p.name,
      entries: [...this.groupEntries(p), ...(entries[i] ?? [])],
    }));
    this.allGroupsMatches.set(mergePeopleMatches(sources, friendGames));
    this.loading.set(false);
  }

  private groupEntries(p: StatsPerson): { match: Match; selfName: string }[] {
    const name = p.groupName;
    if (!name) return [];
    return this.mtg
      .history()
      .filter((m) => m.players.some((x) => x.name === name))
      .map((match) => ({ match, selfName: name }));
  }

  /** Partien der gewählten Gruppe, die Personen auf ihren Anzeigenamen umbenannt. */
  private readonly groupMatches = computed<Match[]>(() => {
    const other = this.otherGroup();
    if (other) {
      const p = this.person();
      const entries = this.otherGroupMatches()
        .filter((m) => m.players.some((x) => x.name === other.name))
        .map((match) => ({ match, selfName: other.name }));
      return mergePeopleMatches([{ userId: p.userId ?? '', name: p.name, entries }]);
    }
    const people = [this.person(), ...(this.compareWith() ? [this.compareWith()!] : [])];
    return mergePeopleMatches(
      people.map((p) => ({ userId: p.userId ?? '', name: p.name, entries: this.groupEntries(p) })),
    );
  });

  /** Alle Partien der gewählten Quelle mit Jahr/Format, noch nicht auf die Person eingegrenzt. */
  readonly sourceMatches = computed<Match[]>(() => {
    const year = this.year();
    return this.reviewMatches().filter(
      (m) =>
        m.countsInGeneralStats !== false &&
        (year === 'Alle' || this.yearOf(m) === year) &&
        this.filter.matchesFormat(m.format) &&
        this.filter.matchesMode(m.mode),
    );
  });

  readonly personMatches = computed(() => {
    const name = this.person().name;
    return this.sourceMatches().filter((m) => m.players.some((p) => p.name === name));
  });

  /** Für den Jahresrückblick der Spiel-Analysen: ohne Jahresfilter, aber ohne gesperrte Jahre. */
  readonly reviewMatches = computed(() =>
    this.unlocked(this.effectiveScope() === 'all' ? this.allGroupsMatches() : this.groupMatches()),
  );

  readonly availableYears = computed<number[]>(() => {
    const years = new Set<number>(this.yearLock() ? [] : [this.filter.currentYear()]);
    for (const m of this.reviewMatches()) years.add(this.yearOf(m));
    return [...years].sort((a, b) => b - a);
  });

  /**
   * Für den Match-Verlauf: in der Gruppe dessen eigene Quelle, sonst diese Partien. Mit
   * Jahressperre immer diese Partien - die eigene Quelle der Gruppe kennt die Sperre nicht.
   */
  readonly historyEntries = computed(() => {
    // In der Gruppe filtert der Verlauf selbst nach den Regeln (R2: gemeinsame Partien bleiben).
    if (this.effectiveScope() === 'group' && !this.otherGroup()) return null;
    const name = this.person().name;
    return this.personMatches().map((match) => ({ match, selfName: name }));
  });

  // --- Nach Spielmodus ---

  readonly modeStats = computed(() => {
    const name = this.person().name;
    const stats = new Map<GameMode, { games: number; wins: number }>();
    for (const m of this.personMatches()) {
      if (!countsForPlayers(m)) continue;
      const entry = stats.get(m.mode) ?? { games: 0, wins: 0 };
      entry.games++;
      if (didWin(m, name)) entry.wins++;
      stats.set(m.mode, entry);
    }
    return [...stats.entries()]
      .map(([mode, s]) => ({ mode, ...s, winRate: (s.wins / s.games) * 100 }))
      .sort((a, b) => b.games - a.games);
  });

  /** Bilanz je Format, nur wenn oben „Alle“ gewählt ist (vorher in den Spieler-Details der Gruppe). */
  readonly formatStats = computed(() => {
    if (this.format() !== 'Alle') return [];
    const name = this.person().name;
    const stats = new Map<string, { games: number; wins: number }>();
    for (const m of this.personMatches()) {
      if (!countsForPlayers(m) || !m.format) continue;
      const entry = stats.get(m.format) ?? { games: 0, wins: 0 };
      entry.games++;
      if (didWin(m, name)) entry.wins++;
      stats.set(m.format, entry);
    }
    return [...stats.entries()]
      .map(([format, s]) => ({ format, ...s, winRate: (s.wins / s.games) * 100 }))
      .sort((a, b) => b.games - a.games);
  });

  // --- Platzierungen ---

  readonly placementChart = computed<BarChartDatum[]>(() => {
    const name = this.person().name;
    const counts = new Map<number, number>();
    for (const m of this.personMatches()) {
      const placement = m.players.find((p) => p.name === name)?.placement;
      if (placement != null) counts.set(placement, (counts.get(placement) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([placement, count]) => ({
        label: this.i18n.t('placement.badge', { placement }),
        value: count,
      }));
  });

  // --- Direkter Vergleich ---

  readonly headToHead = computed(() => {
    const other = this.compareWith();
    if (!other) return null;
    // R4: das eigene Duell zählt alle gemeinsamen Partien der Gruppe, auch aus gesperrten Jahren
    // und Modi - es sind die eigenen. Nur Jahr und Format der Auswahl gelten.
    const year = this.year();
    const shared = this.groupMatches().filter(
      (m) =>
        m.countsInGeneralStats !== false &&
        (year === 'Alle' || this.yearOf(m) === year) &&
        this.filter.matchesFormat(m.format) &&
        this.filter.matchesMode(m.mode),
    );
    return headToHeadRecord(shared, this.person().name, other.name);
  });

  readonly headToHeadSegments = computed<SplitSegment[]>(() => {
    const h = this.headToHead();
    const other = this.compareWith();
    if (!h || !other) return [];
    return [
      { label: this.person().name, value: h.aWins, color: 'var(--series-1)' },
      { label: other.name, value: h.bWins, color: 'var(--series-2)' },
      {
        label: this.i18n.t('stats.h2h.otherWinner'),
        value: h.games - h.aWins - h.bWins,
        color: 'var(--series-neutral)',
      },
    ];
  });

  // --- Karten und Farben (aus dem Profil umgezogen) ---

  /**
   * Zählt über die Decks der Person - geladen über DeckService.getCardAndColorStats(). Über alle
   * Gruppen nur für mich: von anderen sieht man nur die Decks der eigenen Gruppen, eine Zahl
   * "über alle Gruppen" wäre dann still unvollständig.
   */
  private readonly cardStatsOwner = computed<DeckOwner | null>(() => {
    const p = this.person();
    if (this.effectiveScope() === 'all') {
      return p.userId && !this.compareWith() ? { kind: 'user', userId: p.userId } : null;
    }
    const other = this.otherGroup();
    if (other) return { kind: 'player', playerId: other.playerId };
    const playerId = p.groupName ? this.mtg.playerIdFor(p.groupName) : null;
    return playerId ? { kind: 'player', playerId } : null;
  });

  readonly cardAndColorStats = signal<CardAndColorStats | null>(null);

  /** Gewichtung der Ranglisten: nach Partien je Deck oder jedes Deck einmal. */
  readonly weightMode = signal<'games' | 'decks'>('games');

  readonly countFor = (entry: { gameCount: number; deckCount: number }): number =>
    this.weightMode() === 'games' ? entry.gameCount : entry.deckCount;

  readonly comboColors = (colors: string[]): string[] => sortColors(colors);
  readonly colorComboLabel = (colors: string[]): string => colorComboLabel(this.i18n, colors);

  private readonly rankedCards = computed(() =>
    [...(this.cardAndColorStats()?.mostUsedCards ?? [])]
      .sort((a, b) => this.countFor(b) - this.countFor(a))
      .slice(0, CARDS_MAX),
  );

  /** Meistgespielte Karten seitenweise, bis Platz 100 (Wunsch des Users, 17.12.2026). */
  readonly cardPage = signal(0);
  readonly cardPageSize = CARDS_PAGE_SIZE;
  readonly cardTotal = computed(() => this.rankedCards().length);
  private readonly cardPageClamped = computed(() =>
    Math.min(this.cardPage(), Math.max(0, Math.ceil(this.cardTotal() / CARDS_PAGE_SIZE) - 1)),
  );
  /** Rang der ersten Zeile unter dem Treppchen bzw. oben auf einer späteren Seite. */
  readonly cardRestOffset = computed(() => podiumRestOffset(this.cardPageClamped(), CARDS_PAGE_SIZE));
  private readonly rankedCombos = computed(() =>
    [...(this.cardAndColorStats()?.colorComboRanking ?? [])].sort(
      (a, b) => this.countFor(b) - this.countFor(a),
    ),
  );

  readonly maxCardCount = computed(() =>
    Math.max(1, ...this.rankedCards().map((c) => this.countFor(c))),
  );
  readonly maxComboCount = computed(() =>
    Math.max(1, ...this.rankedCombos().map((c) => this.countFor(c))),
  );

  /** Farbidentität der Decks dieser Person (für „Winrate je Farbe“), nachgeladen je Deck-ID. */
  private readonly deckColors = signal<ReadonlyMap<string, string[]>>(new Map());

  private readonly personDeckIds = computed(() => {
    const name = this.person().name;
    const ids = new Set<string>();
    for (const m of this.personMatches()) {
      const id = m.players.find((p) => p.name === name)?.deckId;
      if (id) ids.add(id);
    }
    return [...ids].sort();
  });

  /**
   * Winrate je Farbe (Wunsch des Users, 17.12.2026): eine Partie zählt für jede Farbe des
   * gespielten Decks, Farblos nur bei farblosen Decks. Partien ohne verknüpftes Deck fehlen.
   */
  readonly colorWinRates = computed(() => {
    const name = this.person().name;
    const colors = this.deckColors();
    const stats = new Map<string, { games: number; wins: number }>();
    for (const m of this.personMatches()) {
      if (!countsForPlayers(m)) continue;
      const id = m.players.find((p) => p.name === name)?.deckId;
      const identity = id ? colors.get(id) : undefined;
      if (!identity) continue;
      const won = didWin(m, name);
      for (const c of identity.length === 0 ? [COLORLESS] : identity) {
        const entry = stats.get(c) ?? { games: 0, wins: 0 };
        entry.games++;
        if (won) entry.wins++;
        stats.set(c, entry);
      }
    }
    return COLOR_AXES.filter((c) => stats.has(c)).map((color) => {
      const s = stats.get(color)!;
      return { color, label: colorLabel(this.i18n, color), ...s, winRate: (s.wins / s.games) * 100 };
    });
  });

  readonly colorRadarChart = computed<RadarChartDatum[]>(() =>
    colorRadarData(this.i18n, this.cardAndColorStats()?.colorRanking ?? [], this.countFor),
  );

  private readonly cardsSplit = computed(() => {
    const page = this.cardPageClamped();
    const rows = this.rankedCards().slice(page * CARDS_PAGE_SIZE, (page + 1) * CARDS_PAGE_SIZE);
    return splitPodium(rows, page);
  });
  readonly cardsRest = computed(() => this.cardsSplit().rest);
  readonly cardsPodium = computed<PodiumEntry[]>(() =>
    this.cardsSplit().podium.map((c) => ({
      key: c.cardName,
      name: c.cardName,
      detail: '',
      value: `${this.countFor(c)}×`,
      imageUrl: c.imageUrl,
    })),
  );

  private readonly combosSplit = computed(() => splitPodium(this.rankedCombos(), 0));
  readonly combosRest = computed(() => this.combosSplit().rest);
  readonly combosPodium = computed<PodiumEntry[]>(() =>
    this.combosSplit().podium.map((combo) => ({
      key: combo.colors.join('') || 'C',
      name: this.colorComboLabel(combo.colors),
      detail: '',
      value: `${this.countFor(combo)}×`,
      symbols: combo.colors.length === 0 ? ['C'] : this.comboColors(combo.colors),
    })),
  );

  openPodiumCard(entry: PodiumEntry): void {
    if (entry.imageUrl) this.cardPreview.open(entry.imageUrl, null, entry.name);
  }
}
