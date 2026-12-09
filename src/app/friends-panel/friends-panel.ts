import { Component, computed, effect, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import { I18nService } from '../i18n.service';
import { DialogService } from '../dialog.service';
import { ProfileService } from '../profile.service';
import { NavigationService } from '../navigation.service';
import { FriendActivity, FriendHeadToHead, FriendsService, ProfileHit } from '../friends.service';
import { gameModeLabel } from '../match-utils';
import { DeckFormat, GameMode } from '../models';
import { PlayerAvatar } from '../player-avatar/player-avatar';
import { Meter } from '../ui/meter/meter';
import { Icon } from '../ui/icon/icon';
import { CubeService } from '../cube.service';

type FriendsTab = 'friends' | 'news' | 'ranking';

/**
 * Freunde im eigenen Profil: hinzufügen (Profilsuche), Anfragen, Liste, Neuigkeiten und die
 * Bilanz gegen jeden Freund (nur gemeinsame Partien, keine Gesamt-Winrate der Freunde). Fremde Profile zeigen stattdessen app-friend-status.
 */
@Component({
  selector: 'app-friends-panel',
  imports: [DatePipe, PlayerAvatar, Meter, Icon, InfoToggle, CardThumb],
  templateUrl: './friends-panel.html',
  styleUrl: './friends-panel.scss',
})
export class FriendsPanel {
  readonly i18n = inject(I18nService);
  readonly friends = inject(FriendsService);
  private readonly dialog = inject(DialogService);
  private readonly profileService = inject(ProfileService);
  private readonly navigation = inject(NavigationService);
  private readonly cubes = inject(CubeService);

  readonly tab = signal<FriendsTab>('friends');

  // --- Suche ---
  readonly query = signal('');
  readonly hits = signal<ProfileHit[]>([]);
  readonly searching = signal(false);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  onQuery(value: string): void {
    this.query.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (value.trim().length < 2) {
      this.hits.set([]);
      return;
    }
    this.searchTimer = setTimeout(async () => {
      this.searching.set(true);
      const hits = await this.friends.search(value);
      if (this.query() === value) this.hits.set(hits);
      this.searching.set(false);
    }, 300);
  }

  async add(hit: ProfileHit): Promise<void> {
    await this.friends.request(hit.id);
  }

  async remove(userId: string, name: string, confirmKey: string | null): Promise<void> {
    if (confirmKey && !(await this.dialog.confirm(this.i18n.t(confirmKey, { name })))) return;
    await this.friends.remove(userId);
  }

  openProfile(userId: string): void {
    this.profileService.viewProfile(userId);
  }

  // --- Neuigkeiten ---
  readonly activity = signal<FriendActivity[]>([]);
  readonly activityLoaded = signal(false);

  // --- Bilanz gegen jeden Freund ---
  readonly records = signal<FriendHeadToHead[]>([]);
  readonly recordsLoaded = signal(false);

  /** Nur Freunde mit gemeinsamen Partien; meiste Partien zuerst. Winrate = meine gegen sie. */
  readonly versusList = computed(() =>
    this.records()
      .filter((r) => r.games > 0)
      .map((r) => ({ ...r, winRate: (r.myWins / r.games) * 100 }))
      .sort((a, b) => b.games - a.games || b.winRate - a.winRate),
  );

  constructor() {
    effect(() => {
      const tab = this.tab();
      if (tab === 'news' && !this.activityLoaded()) {
        this.friends.activity().then((a) => {
          this.activity.set(a);
          this.activityLoaded.set(true);
        });
      }
      if (tab === 'ranking' && !this.recordsLoaded()) {
        this.friends.headToHeadAll().then((r) => {
          this.records.set(r);
          this.recordsLoaded.set(true);
        });
      }
    });
  }

  activityModeLabel(a: FriendActivity): string {
    return a.gameMode
      ? gameModeLabel(a.gameMode as GameMode, (a.gameFormat as DeckFormat) ?? null)
      : '';
  }

  /** Profilbild eines Freundes für die Neuigkeiten - aus der ohnehin geladenen Freundesliste. */
  private readonly avatars = computed(
    () => new Map(this.friends.friends().map((f) => [f.otherId, f.avatarUrl])),
  );

  avatarOf(userId: string): string | null {
    return this.avatars().get(userId) ?? null;
  }

  /** Fremder Cube öffnet sich nur lesend (CubeService.openAny). */
  openCube(cubeId: string): void {
    void this.cubes.openAny(cubeId);
  }

  /** Derselbe Weg wie ein QR-Code: Suche-Tab, Decks, dieses Deck öffnen. */
  openDeck(deckId: string): void {
    this.navigation.openPublicDeck(deckId);
  }
}
