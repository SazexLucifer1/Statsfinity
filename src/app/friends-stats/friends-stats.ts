import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { I18nService } from '../i18n.service';
import { AuthService } from '../auth.service';
import { ProfileService } from '../profile.service';
import { FriendsService } from '../friends.service';
import { MtgService } from '../mtg.service';
import { Match } from '../models';
import { StatsFilterService } from '../stats-filter.service';
import { StatsAccessService } from '../stats-access.service';
import { statYearOf } from '../stat-years';
import { StatsFilterBar } from '../ui/stats-filter-bar/stats-filter-bar';
import {
  PersonMatches,
  accountEntries,
  commanderRecords,
  headToHeadRecord,
  mergePeopleMatches,
} from '../match-insights';
import { MatchInsights } from '../match-insights/match-insights';
import { PlayerAvatar } from '../player-avatar/player-avatar';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import { ResultStrip } from '../ui/result-strip/result-strip';
import { PlayerMatchHistory } from '../player-match-history/player-match-history';

/** Unterreiter wie in Persönlich (Wunsch des Users, 17.12.2026). */
type FriendsChapter = 'overview' | 'opponents' | 'history';

interface Person {
  userId: string;
  name: string;
  avatarUrl: string | null;
  isMe: boolean;
}

/**
 * Statistik-Tab, Ansicht "Freunde": ich und meine Freunde über ALLE Gruppen und Freundesspiele
 * (Wunsch des Users, 06.10.2026 - nur Freundschaften mit Konto, keine Gruppen-Mitspieler).
 *
 * Die Partien kommen aus meinen eigenen Partien aller Gruppen (my_matches(), je Partie die Konten
 * der Mitspieler) plus die eigenen Freundesspiele; mergePeopleMatches() legt sie zusammen
 * und benennt jede Person auf ihren Profilnamen um, weil sie in jeder Gruppe anders heißen kann.
 * Keine eigene Tabelle.
 *
 * Ausgewertet werden NUR Partien, in denen ich und mindestens ein Freund mitgespielt haben
 * (Wunsch des Users, 09.12.2026): Die Gesamt-Winrate eines Freundes verriet, wie er in Gruppen
 * abschneidet, in denen ich gar nicht bin. Deshalb auch keine Rangliste und kein Sprung in die
 * ganze Statistik eines Freundes, sondern je Freund die Bilanz "Du gegen …".
 */
@Component({
  selector: 'app-friends-stats',
  imports: [
    FormsModule,
    StatsFilterBar,
    MatchInsights,
    PlayerAvatar,
    InfoToggle,
    CardThumb,
    ResultStrip,
    PlayerMatchHistory,
  ],
  templateUrl: './friends-stats.html',
  styleUrl: './friends-stats.scss',
  // Kapitel: blendet die übrigen Kästen aus, Stile in src/styles/_stats-boxes.scss.
  host: { '[attr.data-chapter-view]': 'chapter()' },
})
export class FriendsStats {
  readonly i18n = inject(I18nService);
  private readonly auth = inject(AuthService);
  private readonly profileService = inject(ProfileService);
  readonly friends = inject(FriendsService);
  private readonly mtg = inject(MtgService);

  readonly loading = signal(true);
  readonly chapters: readonly FriendsChapter[] = ['overview', 'opponents', 'history'];
  readonly chapter = signal<FriendsChapter>('overview');

  openChapter(c: FriendsChapter, event: Event): void {
    this.chapter.set(c);
    (event.currentTarget as HTMLElement | null)?.scrollIntoView({
      inline: 'center',
      block: 'nearest',
      behavior: 'smooth',
    });
  }
  private readonly allMatches = signal<Match[]>([]);

  readonly people = computed<Person[]>(() => {
    const me = this.auth.currentUser();
    const profile = this.profileService.profile();
    const list: Person[] = this.friends.friends().map((f) => ({
      userId: f.otherId,
      name: f.displayName,
      avatarUrl: f.avatarUrl,
      isMe: false,
    }));
    if (me && profile) {
      list.unshift({
        userId: me.id,
        name: profile.displayName,
        avatarUrl: profile.avatarUrl,
        isMe: true,
      });
    }
    return list;
  });

  /** Für die Gegner in den Spiel-Analysen: Profilname -> Benutzer-ID. */
  readonly profileIds = computed<Record<string, string>>(() =>
    Object.fromEntries(this.people().map((p) => [p.name, p.userId])),
  );

  readonly selectedPerson = signal<string | null>(null);

  /**
   * Jahr, Format und Modus aus der gemeinsamen Auswahl des Statistik-Tabs (StatsFilterService,
   * Schritt 3b). Jahr = Statistik-Jahr der Gruppe der Partie, Freundesspiele ohne Gruppe nach
   * Kalenderjahr.
   */
  private readonly statsFilter = inject(StatsFilterService);
  private readonly statsAccess = inject(StatsAccessService);

  private yearOf(m: Match): number {
    return statYearOf(m.date, this.statsAccess.accessFor(m.groupId).statYears);
  }

  readonly availableYears = computed(() =>
    [...new Set(this.sharedMatches().map((m) => this.yearOf(m)))].sort((a, b) => b - a),
  );

  private filter(matches: readonly Match[]): Match[] {
    const year = this.statsFilter.yearIn(this.availableYears());
    return matches.filter(
      (m) =>
        (year === 'Alle' || this.yearOf(m) === year) &&
        this.statsFilter.matchesFormat(m.format) &&
        this.statsFilter.matchesMode(m.mode),
    );
  }

  readonly myName = computed(() => this.people().find((p) => p.isMe)?.name ?? null);
  /** Freunde ohne mich - nur sie stehen in der Bilanz und in der Personenauswahl. */
  readonly friendPeople = computed(() => this.people().filter((p) => !p.isMe));

  /** Nur Partien mit mir UND mindestens einem Freund - keine Partien aus fremden Gruppen. */
  private readonly sharedMatches = computed(() => {
    const me = this.myName();
    if (!me) return [];
    const friendNames = new Set(this.friendPeople().map((p) => p.name));
    return this.allMatches().filter(
      (m) => m.players.some((p) => p.name === me) && m.players.some((p) => friendNames.has(p.name)),
    );
  });

  readonly filteredMatches = computed(() => this.filter(this.sharedMatches()));
  /** Für den Jahresrückblick: ohne Jahresfilter, er wählt sein Jahr selbst. */
  readonly allMatchesForReview = computed(() => this.sharedMatches());

  /** Bilanz gegen jeden Freund, meiste gemeinsame Partien zuerst; Winrate = meine gegen ihn. */
  readonly versusList = computed(() => {
    const me = this.myName();
    if (!me) return [];
    return this.friendPeople()
      .map((person) => {
        const h = headToHeadRecord(this.filteredMatches(), me, person.name);
        return { person, ...h, winRate: h.games ? (h.aWins / h.games) * 100 : 0 };
      })
      .filter((r) => r.games > 0)
      .sort((a, b) => b.games - a.games || b.winRate - a.winRate);
  });

  /** Match-Verlauf der gemeinsamen Partien, aus meiner Sicht. */
  readonly historyEntries = computed(() => {
    const me = this.myName();
    return me ? this.filteredMatches().map((match) => ({ match, selfName: me })) : [];
  });

  readonly headToHead = computed(() => {
    const me = this.myName();
    const other = this.selectedPerson();
    if (!me || !other || other === me) return null;
    return headToHeadRecord(this.filteredMatches(), me, other);
  });

  readonly commanders = computed(() => {
    const name = this.selectedPerson();
    return name ? commanderRecords(this.filteredMatches(), name).slice(0, 6) : [];
  });

  constructor() {
    if (!this.friends.loaded()) void this.friends.refresh();
    effect(() => {
      // Neu laden, sobald die Freundesliste steht oder sich ändert.
      const people = this.people();
      if (!this.friends.loaded()) return;
      void this.load(people);
    });
  }

  private loadToken = 0;

  private async load(people: Person[]): Promise<void> {
    const token = ++this.loadToken;
    this.loading.set(true);
    const [mine, friendGames] = await Promise.all([this.mtg.loadMyMatches(), this.mtg.loadFriendMatches()]);
    // Gezählt werden nur Partien mit mir (sharedMatches) - also reichen meine eigenen. Rückfall,
    // solange sql/statistik-server-2026-12-15.sql fehlt: die alte öffentliche Liste je Person.
    const entries = mine
      ? people.map((p) => accountEntries(mine, p.userId))
      : await Promise.all(people.map((p) => this.mtg.loadPublicMatchesForUser(p.userId)));
    if (token !== this.loadToken) return;
    const sources: PersonMatches[] = people.map((p, i) => ({
      userId: p.userId,
      name: p.name,
      entries: entries[i] ?? [],
    }));
    this.allMatches.set(mergePeopleMatches(sources, friendGames));
    this.loading.set(false);
  }

  togglePerson(name: string): void {
    this.selectedPerson.set(this.selectedPerson() === name ? null : name);
  }
}
