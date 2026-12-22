import { Component, computed, inject, input, signal } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { DeckService } from '../deck.service';
import { DeckViewerService } from '../deck-viewer.service';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { ResultStrip } from '../ui/result-strip/result-strip';
import { PlayerAvatar } from '../player-avatar/player-avatar';
import { MtgService } from '../mtg.service';
import { Match } from '../models';
import { I18nService } from '../i18n.service';
import { NavigationService } from '../navigation.service';
import { ProfileService } from '../profile.service';
import {
  OPPONENT_MIN_GAMES,
  durationStats,
  eliminationStats,
  favoriteVictim,
  monthlyWinRate,
  monthlyGames,
  nemesis,
  OpponentDeck,
  opponentDecks,
  opponentStats,
  recentForm,
  turnOrderStats,
  turnTimeStats,
} from '../match-insights';
import { BarChart, BarChartDatum } from '../ui/bar-chart/bar-chart';
import { Meter } from '../ui/meter/meter';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import { Icon } from '../ui/icon/icon';
import { YearReviewDialog } from '../year-review-dialog/year-review-dialog';

/**
 * "Spiel-Analysen" im Statistik-Tab: Zugreihenfolge, Spieldauer, Gegner und Form ("Deck gegen
 * Deck" steht seit 06.10.2026 je Deck in der Deck-Ansicht, deck-matchups/). Bekommt die schon gefilterten Partien und den gewählten Spieler vom Statistik-Tab - die
 * Rechnung steckt in match-insights.ts, hier wird nur angezeigt.
 */
@Component({
  selector: 'app-match-insights',
  imports: [BarChart, Meter, Icon, YearReviewDialog, InfoToggle, NgTemplateOutlet, DatePipe, CardThumb, ResultStrip, PlayerAvatar],
  templateUrl: './match-insights.html',
  styleUrl: './match-insights.scss',
})
export class MatchInsights {
  readonly i18n = inject(I18nService);
  private readonly navigation = inject(NavigationService);
  private readonly profileService = inject(ProfileService);
  private readonly deckService = inject(DeckService);
  private readonly deckViewer = inject(DeckViewerService);
  private readonly mtg = inject(MtgService);

  readonly matches = input.required<readonly Match[]>();
  /** Gewählter Spieler aus "Spieler-Details", null = Auswertung über die ganze Gruppe. */
  readonly player = input<string | null>(null);
  /** Alle Partien ohne Jahresfilter - für den Jahresrückblick, der sein Jahr selbst wählt. */
  readonly allMatches = input<readonly Match[]>([]);
  /**
   * Spielername -> Benutzer-ID für alle, die ein Konto haben. Wer hier drinsteht, ist unter
   * "Gegner" anklickbar und öffnet sein Profil; Spieler ohne Konto bleiben reiner Text.
   */
  readonly profileIds = input<Readonly<Record<string, string | null>>>({});
  /**
   * Namen sind Spieler der aktiven Gruppe: Antippen öffnet ihre Personen-Seite im Statistik-Tab
   * (auch ohne Konto) statt des Profils.
   */
  readonly personLinks = input(false);
  /**
   * Mit personLinks: nur diese Namen sind anklickbar (Persönlich über alle Gruppen - dort sind nur
   * Spieler der aktiven Gruppe eine Personen-Seite). null = alle.
   */
  readonly linkNames = input<ReadonlySet<string> | null>(null);
  /**
   * Jede Analyse in einem eigenen Kasten mit Kapitel (Persönlich, Unterreiter seit 17.12.2026),
   * dazu die Decks der Gegner und Rauswürfe als Duell-Balken.
   */
  readonly split = input(false);
  /**
   * 'opponents' = nur Gegner und Rauswürfe des gewählten Spielers (Head-to-Head der Gruppe,
   * Wunsch des Users 17.12.2026: wie Persönlich › Gegner, aber für jeden Spieler). Setzt split voraus.
   */
  readonly part = input<'all' | 'opponents'>('all');

  /**
   * Texte in der dritten Person: Im Head-to-Head der Gruppe ist der gewählte Spieler nicht „du“.
   * Nimmt dann den Schlüssel mit Endung „Of“ und setzt seinen Namen ein.
   */
  tp(key: string, params: Record<string, string | number> = {}): string {
    const name = this.player();
    return this.part() === 'opponents' && name
      ? this.i18n.t(key + 'Of', { ...params, player: name })
      : this.i18n.t(key, params);
  }
  /** Monatsdiagramm im geteilten Modus: Winrate oder Spiele (Wunsch des Users, 17.12.2026). */
  readonly monthlyView = signal<'rate' | 'games'>('rate');
  /**
   * false = matches enthält nur die Partien dieser einen Person (Persönlich-Ansicht). Dann gibt es
   * keine "alle Spiele der Gruppe" zum Vergleich - die Säulen zeigen nur die gespielten Partien.
   */
  readonly groupTotals = input(true);

  readonly showYearReview = signal(false);
  readonly OPPONENT_MIN_GAMES = OPPONENT_MIN_GAMES;

  readonly seats = computed(() => turnOrderStats(this.matches(), this.player()));
  readonly seatChart = computed<BarChartDatum[]>(() =>
    this.seats().map((s) => ({
      label: this.i18n.t('stats.insights.seatLabel', { seat: s.seat }),
      value: Math.round(s.winRate),
      detail: this.i18n.t('stats.insights.winsOfGames', { wins: s.wins, games: s.games }),
    })),
  );
  readonly seatGames = computed(() => this.seats().reduce((sum, s) => sum + s.games, 0));

  readonly duration = computed(() => durationStats(this.matches(), this.player()));
  /** Partien nach Dauer (17.12.2026): füllt den Kasten Spieldauer neben der Zugreihenfolge. */
  readonly durationChart = computed<BarChartDatum[]>(() =>
    (this.duration()?.byLength ?? []).map((value, i) => ({
      label: this.i18n.t('stats.insights.durationBucket' + i),
      value,
    })),
  );
  /** Zugdauer aus der Zug-Uhr - null, solange keine Partie mit Zug-Uhr gespielt wurde. */
  readonly turnTimes = computed(() => turnTimeStats(this.matches(), this.player()));

  readonly opponents = computed(() => {
    const player = this.player();
    return player ? opponentStats(this.matches(), player) : [];
  });
  readonly nemesis = computed(() => nemesis(this.opponents()));
  readonly victim = computed(() => favoriteVictim(this.opponents()));
  readonly topOpponents = computed(() =>
    this.opponents()
      .filter((o) => o.games >= OPPONENT_MIN_GAMES)
      .slice(0, 8),
  );

  /** Rauswürfe: mit gewähltem Spieler nur seine Zeile, sonst die Rangliste der Gruppe. */
  readonly knockouts = computed(() => {
    const all = eliminationStats(this.matches());
    const player = this.player();
    return player ? all.filter((k) => k.name === player) : all;
  });
  /** Säulen der Gruppe: Rauswürfe je Spieler, rot wie ein Totenkopf im Tracker. */
  readonly knockoutChart = computed<BarChartDatum[]>(() =>
    this.knockouts()
      .filter((k) => k.kills > 0)
      .sort((a, b) => b.kills - a.kills)
      .map((k) => ({ label: k.name, value: k.kills, color: 'var(--danger-strong)' })),
  );
  readonly showKnockoutDetails = signal(false);

  /** Rauswürfe des gewählten Spielers je Gegner: wie oft er ihn und wie oft der ihn rauswarf. */
  readonly knockoutSelf = computed(() => (this.player() ? (this.knockouts()[0] ?? null) : null));
  readonly knockoutDuel = computed(() => {
    const k = this.knockoutSelf();
    if (!k) return [];
    const rows = new Map<string, { name: string; out: number; by: number }>();
    for (const v of k.victims) rows.set(v.name, { name: v.name, out: v.count, by: 0 });
    for (const v of k.killers) {
      const row = rows.get(v.name) ?? { name: v.name, out: 0, by: 0 };
      row.by = v.count;
      rows.set(v.name, row);
    }
    return [...rows.values()].sort(
      (a, b) => b.out + b.by - (a.out + a.by) || a.name.localeCompare(b.name),
    );
  });
  readonly knockoutMax = computed(() =>
    Math.max(1, ...this.knockoutDuel().flatMap((r) => [r.out, r.by])),
  );

  /** Decks der Gegner gegen den gewählten Spieler, je Gegner (nur im geteilten Modus gezeigt). */
  readonly decksOf = computed(() => {
    const player = this.player();
    return player && this.split()
      ? opponentDecks(this.matches(), player)
      : new Map<string, OpponentDeck[]>();
  });

  /** Angst- und Lieblingsgegner als zwei Karten mit Bild und Bilanz. */
  readonly rivalCards = computed(() => [
    { kind: 'nemesis' as const, stat: this.nemesis() },
    { kind: 'victim' as const, stat: this.victim() },
  ]);

  /** Gegner, deren Decks aufgeklappt sind. */
  readonly openOpponents = signal<ReadonlySet<string>>(new Set());

  toggleOpponent(name: string): void {
    this.openOpponents.update((open) => {
      const next = new Set(open);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  avatarOf(name: string): string | null {
    return this.mtg.playerAvatars()[name] ?? null;
  }

  async openDeck(deckId: string): Promise<void> {
    const deck = await this.deckService.getDeckById(deckId);
    if (deck) await this.deckViewer.open(deck);
  }
  /** Jedes Paar "A hat B rausgeworfen" mit Anzahl, häufigstes zuerst. */
  readonly knockoutPairs = computed(() =>
    this.knockouts()
      .flatMap((k) => k.victims.map((v) => ({ killer: k.name, victim: v.name, count: v.count })))
      .sort((a, b) => b.count - a.count || a.killer.localeCompare(b.killer)),
  );

  readonly form = computed(() => {
    const player = this.player();
    return player ? recentForm(this.matches(), player) : [];
  });
  readonly monthly = computed<BarChartDatum[]>(() => {
    const player = this.player();
    if (!player) return [];
    return monthlyWinRate(this.matches(), player).map((m, i, all) => ({
      label: this.monthLabel(m.month),
      shortLabel: this.monthShort(m.month, all[i - 1]?.month),
      value: Math.round(m.winRate),
      detail: this.i18n.t('stats.insights.winsOfGames', { wins: m.wins, games: m.games }),
    }));
  });

  readonly monthlyPlayed = computed<BarChartDatum[]>(() => {
    const player = this.player();
    if (!player) return [];
    const withTotals = this.groupTotals();
    return monthlyGames(this.matches(), player).map((m, i, all) => ({
      label: this.monthLabel(m.month),
      shortLabel: this.monthShort(m.month, all[i - 1]?.month),
      value: m.games,
      ...(withTotals ? { total: m.total } : {}),
    }));
  });

  /** "Jan" und darunter das Jahr - das nur bei der ersten Säule und bei jedem Jahreswechsel. */
  private monthShort(month: string, previous?: string): [string, string] {
    const [year, m] = month.split('-').map(Number);
    const name = new Date(year, m - 1, 1).toLocaleDateString(
      this.i18n.lang() === 'de' ? 'de-DE' : 'en-US',
      { month: 'short' },
    );
    return [name.slice(0, 3), previous?.startsWith(`${year}-`) ? '' : `${year}`.slice(-2)];
  }

  private monthLabel(month: string): string {
    const [year, m] = month.split('-').map(Number);
    return new Date(year, m - 1, 1).toLocaleDateString(
      this.i18n.lang() === 'de' ? 'de-DE' : 'en-US',
      {
        month: 'short',
        year: '2-digit',
      },
    );
  }

  isLinked(name: string): boolean {
    if (this.personLinks()) {
      const names = this.linkNames();
      if (!names || names.has(name)) return true;
    }
    return !!this.profileIds()[name];
  }

  async openProfile(name: string): Promise<void> {
    const names = this.linkNames();
    if (this.personLinks() && (!names || names.has(name))) {
      this.navigation.openPersonStats(name);
      return;
    }
    const userId = this.profileIds()[name];
    if (!userId) return;
    this.navigation.goToTab('profile');
    await this.profileService.viewProfile(userId);
  }

  formatMinutes(minutes: number): string {
    if (minutes < 60) return this.i18n.t('match.durationMinutes', { min: minutes });
    return this.i18n.t('match.durationHours', { h: Math.floor(minutes / 60), min: minutes % 60 });
  }

  /** Sekunden als m:ss bzw. h:mm:ss. */
  formatSeconds(seconds: number): string {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const sec = String(seconds % 60).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  }

  formLabel(result: 'W' | 'L' | 'D'): string {
    return this.i18n.t(
      result === 'W'
        ? 'stats.insights.formWin'
        : result === 'L'
          ? 'stats.insights.formLoss'
          : 'stats.insights.formDraw',
    );
  }
}
