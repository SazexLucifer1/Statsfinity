import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { NavigationService } from './navigation.service';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase.client';
import { AuthService } from './auth.service';
import { GroupService } from './group.service';
import { PageVisibilityService } from './page-visibility.service';
import { CardDataService } from './card-data.service';
import { MtgService } from './mtg.service';
import { TournamentService } from './tournament.service';
import { Tournament } from './tournament.models';
import { Match } from './models';
import { chunk, normalizeCardName } from './array-utils';
import { CollectionService, entryPrice } from './collection.service';
import { I18nService } from './i18n.service';
import { DeckService } from './deck.service';
import type { QuizPlanData } from './year-quiz-plan';
import { sortColors } from './color-combo-names';
import { countsForPlayers } from './match-utils';
import { matchesOfStatYear, yearRecords, yearRevealOrder, yearSummary } from './stat-years';
import {
  QuizOption,
  QuizQuestion,
  QuizQuestionDraft,
  QuizSecret,
  draftPods,
  quizMatchesOfYear,
  quizRanking,
  quizScores,
  standingsOf,
} from './year-quiz';
import {
  QuizAward,
  QuizRound,
  QuizCardData,
  QuizDeckCard,
  cardRounds,
  BUZZ_POINTS,
  BUZZ_PENALTY,
  estimateWinner,
  isBlockEnd,
  pickQuizCards,
  quizDeckOwners,
  pauseRound,
  resumeRound,
} from './year-quiz-rounds';

/**
 * Status (sql/jahresquiz-show-2026-12-04.sql):
 *   lobby      Teilnehmer treten bei, `locked` schließt sie beim Start
 *   question   Frage current_index; Multiple Choice bis "Weiter" offen, dann `revealed[i]`;
 *              Buzzer-Runden bis "Richtig" oder "Auflösen" (`revealed[i] = 0`)
 *   standings  Zwischenstand nach einer Runde, current_index = erste Frage der nächsten Runde
 *              (= Fragenzahl: Endergebnis)
 *   pods       Quizsieger teilt ein, Quizmaster bestätigt (`pods_confirmed`), dann das Turnier
 *   ceremony   Siegerehrung, `ceremony_step`: je Award zwei Schritte (2k Titel, 2k+1 Sieger), dann
 *              Turniersieger (2N), Jahresvergleich mit dem Vorjahr (2N+1 …, COMPARE_STEPS Klicks),
 *              je Spieler ab 10 Partien PLAYER_STEPS Klicks vom letzten zum ersten Platz,
 *              zuletzt die Jahresrangliste (ceremonyLastStep)
 * Ältere Quizze können noch 'reveal', 'review' oder 'finished' haben.
 */
export type QuizStatus =
  'lobby' | 'question' | 'standings' | 'pods' | 'ceremony' | 'reveal' | 'review' | 'finished';

export interface YearQuiz {
  id: string;
  groupId: string;
  createdBy: string;
  title: string;
  questions: QuizQuestion[];
  status: QuizStatus;
  currentIndex: number;
  /** Aufgedeckte Lösungen je Frage, null = noch nicht aufgedeckt (Buzzer-Runden: 0 = aufgelöst). */
  revealed: (number | null)[];
  /** Vom Quizsieger festgelegte Draft-Pods (Namen), null = noch nicht festgelegt. */
  pods: string[][] | null;
  createdAt: string;
  locked: boolean;
  bigScreen: boolean;
  /** Aufgedeckte Hinweise der offenen "Wer bin ich"-Frage. */
  stage: number;
  /** Zeitmessung der offenen Buzzer-Frage; gesetzt = Buzzer frei. */
  round: QuizRound | null;
  podsConfirmed: boolean;
  ceremonyStep: number;
  awards: QuizAward[];
  /** Jahr, für das das Quiz angelegt wurde (sql/jahresquiz-archiv-2026-12-14.sql), sonst null. */
  year: number | null;
}

/** Eintrag der Quiz-Liste im Statistik-Tab (Archiv). */
export interface QuizArchiveEntry {
  id: string;
  title: string;
  year: number;
  createdAt: string;
  status: QuizStatus;
}

/** Jahr eines Quiz: gespeichert, sonst das Jahr der Erstellung (im Januar = Rückblick aufs Vorjahr). */
export function quizYearOf(year: number | null | undefined, createdAt: string | undefined): number {
  if (year) return year;
  const created = createdAt ? new Date(createdAt) : new Date();
  return created.getMonth() === 0 ? created.getFullYear() - 1 : created.getFullYear();
}

export interface QuizParticipant {
  name: string;
  userId: string | null;
}

export interface QuizAnswer {
  participant: string;
  questionIndex: number;
  choice: number;
}

export interface QuizBuzz {
  participant: string;
  questionIndex: number;
  buzzedAt: string;
  /** null = noch nicht bewertet. */
  verdict: boolean | null;
  points: number | null;
}

export interface QuizVoteStatus {
  votes: number;
  mine: string | null;
}

/** Fehlende Tabelle bzw. Funktion: Migration nicht ausgeführt. */
const MISSING = new Set(['42P01', 'PGRST205', 'PGRST202', '42883', '42703', 'PGRST204']);

/**
 * Sicherheits-Poll, nur solange die Quiz-Seite (oder der Fernseher) offen und sichtbar ist: Steht
 * die Realtime-Verbindung, reicht ein langsamer Rückfall, ohne Verbindung fragt jedes Gerät alle
 * 2 s nach. Abstimmungen kommen nie per Realtime (die Tabelle hat keine Policy) - nur hierüber.
 */
const POLL_LIVE_MS = 5000;
const POLL_OFFLINE_MS = 2000;
/** Neuer Verbindungsversuch nach einem Realtime-Fehler. */
const RESUBSCRIBE_MS = 3000;

/**
 * Jahresquiz als Spielshow (sql/jahresquiz-2026-11-28.sql + sql/jahresquiz-show-2026-12-04.sql):
 * eigene Seite wie Sammlung und Cubes (`view`) bzw. Fernseher-Fenster (`?quizscreen`). Je Gruppe
 * gilt das neueste Quiz. Der Quizmaster (created_by) steuert am Pult und liest als Einziger
 * Lösungen und Geheimnisse (Hinweise, Karten) - der Fernseher läuft mit demselben Konto. Die
 * Teilnehmer antworten bzw. buzzern am eigenen Handy. Fehlt eine Migration, schaltet sich alles
 * beim ersten Fehler ab (`available`).
 */
/**
 * Klicks im Jahresvergleich der Siegerehrung (Wunsch des Users, 09.12.2026, damit man über jede
 * Zahl reden kann): Partien Vorjahr, Partien Jahr, Commander Vorjahr, Commander Jahr (je mit
 * Collage), meistgespielter Commander Vorjahr, dann Jahr.
 */
export const COMPARE_STEPS = 6;
/** Klicks je Spieler: Name, Winrate Vorjahr, Top-Commander Vorjahr, Winrate Jahr, Top-Commander Jahr. */
export const PLAYER_STEPS = 5;

@Injectable({ providedIn: 'root' })
export class YearQuizService {
  private readonly auth = inject(AuthService);
  private readonly groups = inject(GroupService);
  private readonly visibility = inject(PageVisibilityService);
  private readonly cardData = inject(CardDataService);
  private readonly mtg = inject(MtgService);
  private readonly tournaments = inject(TournamentService);
  private readonly collection = inject(CollectionService);
  private readonly i18n = inject(I18nService);
  private readonly deckService = inject(DeckService);

  readonly available = signal(true);
  readonly view = signal(false);
  /** Fernseher-Fenster offen (dann wird ebenfalls gepollt). */
  readonly screen = signal(false);
  readonly loading = signal(false);
  readonly quiz = signal<YearQuiz | null>(null);
  /** Mitspieler im Quiz - ohne den Quizmaster, der moderiert und nicht mitspielt. */
  readonly participants = signal<QuizParticipant[]>([]);
  /**
   * Spielername des Quizmasters (Wunsch des Users, 04.12.2026): Er spielt im Quiz nicht mit, ist
   * bei Awards und Draft-Turnier aber dabei. Gespeichert als Teilnehmer-Zeile mit seiner user_id,
   * die beim Laden aus `participants` herausgenommen wird.
   */
  readonly hostName = signal<string | null>(null);
  readonly answers = signal<QuizAnswer[]>([]);
  readonly buzzes = signal<QuizBuzz[]>([]);
  /** Nur für den Quizmaster gefüllt. */
  readonly solutions = signal<number[]>([]);
  readonly secrets = signal<(QuizSecret | null)[]>([]);
  readonly voteStatus = signal<ReadonlyMap<number, QuizVoteStatus>>(new Map());
  /** Ergebnisse der Abstimmungen, erst wenn die Kategorie in der Siegerehrung dran ist. */
  readonly voteResults = signal<ReadonlyMap<number, { choice: string; votes: number }[]>>(
    new Map(),
  );
  readonly error = signal<string | null>(null);
  /** Steht die Realtime-Verbindung? Ohne sie fragt der Poll öfter nach. */
  readonly live = signal(false);

  /**
   * Ein Quiz anlegen darf nur der Gruppenadmin (Besitzer der Gruppe, Wunsch des Users,
   * 09.12.2026), alle anderen treten nur bei. Serverseitig über
   * sql/jahresquiz-nur-admin-2026-12-09.sql.
   */
  readonly canCreate = computed(() => this.groups.isOwner());

  readonly isHost = computed(() => {
    const uid = this.auth.currentUser()?.id;
    return !!uid && this.quiz()?.createdBy === uid;
  });

  readonly me = computed(() => {
    const uid = this.auth.currentUser()?.id;
    return this.participants().find((p) => p.userId === uid) ?? null;
  });

  /**
   * Wer im Quiz mitspielt: vor dem Start alle Namen der Lobby, danach nur, wer per Handy dabei ist.
   * Namen ohne Handy bleiben beim Start stehen (Wunsch des Users, 10.12.2026) und sind bei Pods,
   * Turnier und Awards dabei, nur nicht im Quiz.
   */
  readonly quizPlayers = computed(() =>
    this.quiz()?.locked ? this.participants().filter((p) => !!p.userId) : this.participants(),
  );

  /** Teilnehmer ohne Handy nach dem Start: nicht im Quiz, aber bei Pods und Turnier. */
  readonly offlinePlayers = computed(() =>
    this.quiz()?.locked ? this.participants().filter((p) => !p.userId) : [],
  );

  /** Wer bei Awards und Pods dabei ist: die Mitspieler und der Quizmaster. */
  readonly everyone = computed(() => {
    const names = this.participants().map((p) => p.name);
    const host = this.hostName();
    return host && !names.includes(host) ? [...names, host] : names;
  });

  /** Nimmt die Datenbank Stimmen für alle Gruppenspieler an (Migration vom 14.12.2026)? */
  readonly allPlayersVoteAvailable = signal(true);

  /**
   * Wer bei den Awards zur Wahl steht: alle Spieler der Gruppe, auch wer am Abend nicht da war
   * (Wunsch des Users, 14.12.2026) - die Leute vom Abend zuerst, dann der Rest nach Namen.
   */
  readonly awardCandidates = computed(() => {
    const here = this.everyone();
    if (!this.allPlayersVoteAvailable()) return here;
    const rest = this.mtg
      .allPlayers()
      .filter((n) => !here.includes(n))
      .sort((a, b) => a.localeCompare(b));
    return [...here, ...rest];
  });

  /** Namen für die Pods: Quiz-Rangliste, dann wer ohne Handy dabei ist, der Quizmaster am Ende. */
  readonly podNames = computed(() => {
    const names = [
      ...this.ranking().map((r) => r.name),
      ...this.offlinePlayers().map((p) => p.name),
    ];
    const host = this.hostName();
    return host && !names.includes(host) ? [...names, host] : names;
  });

  /** Läuft in der aktiven Gruppe gerade ein Quiz (Siegerehrung noch nicht durch)? */
  readonly running = computed(() => {
    const q = this.quiz();
    if (!q || q.status === 'finished') return false;
    return !(q.status === 'ceremony' && q.ceremonyStep >= this.ceremonyLastStep());
  });

  readonly current = computed(() => {
    const q = this.quiz();
    return q ? (q.questions[q.currentIndex] ?? null) : null;
  });

  /** Buzzes der offenen Frage, ältester zuerst. */
  readonly currentBuzzes = computed(() => {
    const q = this.quiz();
    if (!q) return [];
    return this.buzzes()
      .filter((b) => b.questionIndex === q.currentIndex)
      .sort((a, b) => a.buzzedAt.localeCompare(b.buzzedAt));
  });

  /** Punkte aus aufgelösten Fragen und bewerteten Buzzes - für alle gleich. */
  readonly scores = computed(() => {
    const q = this.quiz();
    return quizScores(
      this.quizPlayers().map((p) => p.name),
      this.answers(),
      q?.revealed ?? [],
      this.buzzes(),
      q?.questions ?? [],
    );
  });

  /** Sieger der Schätzfrage (Gleichstand an der Spitze), sonst null. */
  readonly tieWinner = computed(() => {
    const q = this.quiz();
    return q ? estimateWinner(q.questions, this.answers(), q.revealed) : null;
  });

  readonly ranking = computed(() => quizRanking(this.scores(), this.tieWinner()));

  /** Punktgleiche auf Platz 1 nach der letzten Frage - die dürfen die Schätzfrage beantworten. */
  readonly tiedLeaders = computed(() => {
    const top = this.ranking().filter((r) => r.place === 1);
    return top.length > 1 ? top.map((r) => r.name) : [];
  });

  /** Endergebnis mit Gleichstand an der Spitze und noch keine Schätzfrage gestellt. */
  readonly canTiebreak = computed(() => {
    const q = this.quiz();
    return (
      !!q &&
      q.status === 'standings' &&
      q.currentIndex >= q.questions.length &&
      this.tiedLeaders().length > 1 &&
      !q.questions.some((x) => x.mode === 'estimate')
    );
  });

  /** Tipps der Schätzfrage, die gerade offen ist; Abstand und Sieger erst nach dem Auflösen. */
  readonly estimateRows = computed(() => {
    const quiz = this.quiz();
    const q = quiz?.questions[quiz.currentIndex];
    if (!quiz || q?.mode !== 'estimate') return [];
    const truth = quiz.revealed[quiz.currentIndex] ?? null;
    const winner = truth === null ? null : this.tieWinner();
    return (q.players ?? []).map((name) => {
      const a = this.answers().find(
        (x) => x.participant === name && x.questionIndex === quiz.currentIndex,
      );
      const guess = a?.choice ?? null;
      return {
        name,
        guess,
        diff: truth !== null && guess !== null ? Math.abs(guess - truth) : null,
        winner: name === winner,
      };
    });
  });

  /** Ich habe das Quiz gewonnen (bei Gleichstand alle Ersten) - erst nach der letzten Frage. */
  readonly iAmWinner = computed(() => {
    const q = this.quiz();
    const me = this.me();
    if (!q || !me || !['pods', 'ceremony'].includes(q.status)) return false;
    return this.ranking().some((r) => r.place === 1 && r.name === me.name);
  });

  /** Festgelegte Pods, sonst der Vorschlag aus der Rangliste (Schlangenmuster). */
  readonly pods = computed(() => this.quiz()?.pods ?? draftPods(this.podNames(), 2));

  /** Jahr des Quiz: beim Anlegen gewählt, bei älteren Quizzen das Jahr der Erstellung. */
  readonly quizYear = computed(() => {
    const quiz = this.quiz();
    return quizYearOf(quiz?.year, quiz?.createdAt);
  });

  /** Jahresrangliste am Ende der Siegerehrung - nach Statistik-Jahr wie der Statistik-Tab. */
  readonly standings = computed(() =>
    standingsOf(matchesOfStatYear(this.mtg.history(), this.quizYear(), this.mtg.statYears())),
  );

  /**
   * Jahresvergleich der Siegerehrung (Wunsch des Users, 08.12.2026): Kennzahlen des Quizjahres
   * gegen das Vorjahr, dann die Spieler ab 10 Partien vom letzten zum ersten Platz. Nach
   * Statistik-Jahren wie die Meister-Krone, damit der letzte Aufgedeckte auch die Krone trägt.
   */
  readonly yearCompare = computed(() => {
    const year = this.quizYear();
    const years = this.mtg.statYears();
    const history = this.mtg.history();
    const current = matchesOfStatYear(history, year, years);
    const previous = matchesOfStatYear(history, year - 1, years);
    return {
      year,
      current: yearSummary(current),
      previous: yearSummary(previous),
      players: yearRevealOrder(yearRecords(current), yearRecords(previous)),
    };
  });

  /** Letzter Schritt der Siegerehrung: die Jahresrangliste. */
  readonly ceremonyLastStep = computed(
    () =>
      2 * (this.quiz()?.awards.length ?? 0) +
      1 +
      COMPARE_STEPS +
      PLAYER_STEPS * this.yearCompare().players.length,
  );

  /** Was die Siegerehrung bei einem Schritt zeigt - Pult, Handy und Fernseher teilen das. */
  ceremonyPhase(
    step: number,
  ):
    | { kind: 'award'; index: number; revealed: boolean }
    | { kind: 'tournament' }
    | { kind: 'compare'; sub: number }
    | { kind: 'player'; index: number; sub: number }
    | { kind: 'year' } {
    const awards = this.quiz()?.awards.length ?? 0;
    if (step < 2 * awards)
      return { kind: 'award', index: Math.floor(step / 2), revealed: step % 2 === 1 };
    if (step === 2 * awards) return { kind: 'tournament' };
    const compare = step - 2 * awards - 1;
    if (compare < COMPARE_STEPS) return { kind: 'compare', sub: compare };
    if (step < this.ceremonyLastStep()) {
      const n = compare - COMPARE_STEPS;
      return { kind: 'player', index: Math.floor(n / PLAYER_STEPS), sub: n % PLAYER_STEPS };
    }
    return { kind: 'year' };
  }

  /** Stand (Quiz, Status, Turnier-Status), zu dem die Partien zuletzt neu geladen wurden. */
  private historyKey = '';

  /** Das erste Turnier der Gruppe, das nach diesem Quiz angelegt wurde. */
  readonly tournament = signal<Tournament | null>(null);
  readonly tournamentWinner = signal<{ name: string; points: number; wins: number } | null>(null);
  /**
   * Stand des Turniers für den Fernseher (Wunsch des Users, 09.12.2026): Tische der laufenden
   * Runde und die Rangliste, nach dem Turnier das Endergebnis.
   */
  readonly tournamentDetail = signal<{
    round: number;
    tables: { table: number; names: string[]; winner: string | null; draw: boolean }[];
    standings: { name: string; points: number; wins: number; losses: number }[];
  } | null>(null);

  /** Wer gerade dran ist (ältester unbewerteter Buzz). */
  readonly pendingBuzz = computed(
    () => this.currentBuzzes().find((b) => b.verdict === null) ?? null,
  );

  private channel: RealtimeChannel | null = null;
  /**
   * Schneller Weg für Buzzes (Rückmeldung des Users, 05.12.2026: am Fernseher kam ein Buzz erst
   * nach 2-3 s an). Postgres-Änderungen laufen über die Rechteprüfung je Empfänger, danach lädt
   * reload() alles neu - zusammen Sekunden. Das Handy schickt deshalb nach dem angenommenen Insert
   * zusätzlich eine Broadcast-Nachricht, die Pult und Fernseher sofort anzeigen; die Datenbank
   * bleibt maßgeblich, das nächste reload() ersetzt die Liste.
   */
  private buzzChannel: RealtimeChannel | null = null;
  private channelKey = '';
  private poll: ReturnType<typeof setTimeout> | null = null;
  private resubscribe: ReturnType<typeof setTimeout> | null = null;
  private wasVisible = true;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private reloading = false;
  private reloadAgain = false;
  /** Gruppe, für die schon einmal geladen wurde - "Lädt…" nur beim ersten Mal, nicht bei jedem Poll. */
  private loadedGroup: string | null = null;
  /** Rohzeile des Quiz - lokale Änderungen werden darauf gelegt und neu gelesen. */
  private row: Record<string, unknown> | null = null;

  constructor() {
    const navigation = inject(NavigationService);
    navigation.registerPlace<true>('quiz', {
      value: () => (this.view() ? true : null),
      restore: (v) => (v ? this.openView() : this.closeView()),
    });
    navigation.registerPlace<string>('quizArchive', {
      value: () => this.archiveId(),
      restore: (v) => this.archiveId.set(v),
    });
    effect(() => {
      const groupId = this.groups.groupId();
      const uid = this.auth.currentUser()?.id ?? null;
      if (!groupId || !uid) {
        this.clear();
        this.view.set(false);
        this.archiveId.set(null);
        this.archiveList.set([]);
        return;
      }
      void this.reload();
      void this.loadArchiveList();
    });
    effect(() => {
      const visible = this.visibility.visible();
      const open = this.view() || this.screen();
      // Zurück aus dem Hintergrund (Handy gesperrt, App gewechselt): iOS hat die Verbindung dann
      // meist still gekappt - sofort neu verbinden und den aktuellen Stand holen, nicht erst beim Poll.
      if (visible && !this.wasVisible) this.refreshNow();
      this.wasVisible = visible;
      if (open && visible) this.startPoll();
      else this.stopPoll();
    });
    window.addEventListener('online', () => this.refreshNow());
  }

  /** Verbindung neu aufbauen und sofort nachladen (Rückkehr aus dem Hintergrund, Netz wieder da). */
  private refreshNow(): void {
    if (!this.groups.groupId() || !this.auth.currentUser()) return;
    this.channelKey = '';
    void this.reload();
  }

  openView(): void {
    this.view.set(true);
    void this.reload();
  }

  // --- Archiv: alle Quizze der Gruppe zum Nachschauen (Wunsch des Users, 14.12.2026) ---

  /** Alle Quizze der aktiven Gruppe, neueste zuerst. */
  readonly archiveList = signal<QuizArchiveEntry[]>([]);
  /** Quiz, das gerade im Archiv offen ist (year-quiz-archive/), null = keins. */
  readonly archiveId = signal<string | null>(null);
  /** Spalte year_quizzes.year vorhanden (sql/jahresquiz-archiv-2026-12-14.sql). */
  private yearColumn = true;

  async loadArchiveList(): Promise<void> {
    const groupId = this.groups.groupId();
    if (!groupId || !this.auth.currentUser() || !this.available()) {
      this.archiveList.set([]);
      return;
    }
    const query = (cols: string) =>
      supabase
        .from('year_quizzes')
        .select(cols)
        .eq('group_id', groupId)
        .order('created_at', { ascending: false });
    let res = await query(`id, title, created_at, status${this.yearColumn ? ', year' : ''}`);
    if (res.error && (res.error.code === '42703' || res.error.code === 'PGRST204')) {
      this.yearColumn = false;
      res = await query('id, title, created_at, status');
    }
    if (res.error || groupId !== this.groups.groupId()) return;
    const rows = (res.data ?? []) as unknown as Record<string, unknown>[];
    this.setIfChanged(
      this.archiveList,
      rows.map((r) => ({
        id: r['id'] as string,
        title: r['title'] as string,
        createdAt: r['created_at'] as string,
        status: r['status'] as QuizStatus,
        year: quizYearOf(r['year'] as number | null | undefined, r['created_at'] as string),
      })),
    );
  }

  /**
   * Quizze zum Nachschauen: alle, die vorbei sind - Siegerehrung erreicht oder ein neueres Quiz
   * angelegt. Dieselbe Regel gibt in SQL die Lösungen frei (year_quiz_archive_secrets()).
   */
  readonly archived = computed(() =>
    this.archiveList().filter(
      (q, i) => i > 0 || q.status === 'ceremony' || q.status === 'finished',
    ),
  );

  openArchive(id: string): void {
    this.archiveId.set(id);
  }

  closeArchive(): void {
    this.archiveId.set(null);
  }

  /** Quiz aus dem Archiv löschen (Quizmaster bzw. Gruppenadmin). */
  async removeById(id: string): Promise<boolean> {
    const { data, error } = await supabase.from('year_quizzes').delete().eq('id', id).select('id');
    if (error || !data?.length) return false;
    if (this.quiz()?.id === id) this.clearData();
    if (this.archiveId() === id) this.archiveId.set(null);
    await Promise.all([this.reload(), this.loadArchiveList()]);
    return true;
  }

  closeView(): void {
    this.view.set(false);
  }

  private clear(): void {
    this.clearData();
    this.watch(null);
  }

  /** Nur die Daten leeren, die Verbindung bleibt (sonst baut reload() sie bei jedem Lauf neu auf). */
  private clearData(): void {
    this.loadedGroup = null;
    this.row = null;
    this.quiz.set(null);
    this.setIfChanged(this.participants, []);
    this.hostName.set(null);
    this.setIfChanged(this.answers, []);
    this.setIfChanged(this.buzzes, []);
    this.setIfChanged(this.solutions, []);
    this.setIfChanged(this.secrets, []);
    this.voteStatus.set(new Map());
    this.voteResults.set(new Map());
  }

  private fail(error: { code?: string; message?: string } | null): boolean {
    if (!error) return false;
    if (error.code && MISSING.has(error.code)) {
      this.available.set(false);
      this.clear();
    } else {
      this.error.set(error.message ?? String(error));
    }
    return true;
  }

  private mapRow(row: Record<string, unknown>): YearQuiz {
    return {
      id: row['id'] as string,
      groupId: row['group_id'] as string,
      createdBy: row['created_by'] as string,
      title: row['title'] as string,
      questions: (row['questions'] ?? []) as QuizQuestion[],
      status: row['status'] as QuizStatus,
      currentIndex: row['current_index'] as number,
      revealed: (row['revealed'] ?? []) as (number | null)[],
      pods: (row['pods'] ?? null) as string[][] | null,
      createdAt: row['created_at'] as string,
      locked: !!row['locked'],
      bigScreen: !!row['big_screen'],
      stage: (row['stage'] as number) ?? 0,
      round: (row['round'] ?? null) as QuizRound | null,
      podsConfirmed: !!row['pods_confirmed'],
      ceremonyStep: (row['ceremony_step'] as number) ?? -1,
      awards: (row['awards'] ?? []) as QuizAward[],
      year: (row['year'] as number | null | undefined) ?? null,
    };
  }

  /** Lädt das neueste Quiz der aktiven Gruppe samt Teilnehmern, Antworten, Buzzes und Stimmen. */
  async reload(): Promise<void> {
    if (!this.available()) return;
    if (this.reloading) {
      this.reloadAgain = true;
      return;
    }
    const groupId = this.groups.groupId();
    if (!groupId || !this.auth.currentUser()) return;
    this.reloading = true;
    this.loading.set(this.loadedGroup !== groupId);
    try {
      const { data, error } = await supabase
        .from('year_quizzes')
        .select('*')
        .eq('group_id', groupId)
        .order('created_at', { ascending: false })
        .limit(1);
      if (this.fail(error)) return;
      // Ein abgeschlossenes Quiz ist nicht mehr das aktuelle (Wunsch des Users, 14.12.2026): Die
      // Quiz-Seite bietet dann ein neues an, das alte gibt es nur noch im Archiv.
      const newest = data?.[0] as Record<string, unknown> | undefined;
      const row = newest?.['status'] === 'finished' ? undefined : newest;
      if (!row || groupId !== this.groups.groupId()) {
        if (!row) {
          this.clearData();
          this.loadedGroup = groupId;
        }
        this.watch(groupId);
        return;
      }
      // Spalten der Show-Migration fehlen: Quiz-Seite zeigt den Hinweis aufs Skript
      if (!('locked' in row)) {
        this.available.set(false);
        this.clear();
        return;
      }
      const quiz = this.mapRow(row);
      const host = quiz.createdBy === this.auth.currentUser()?.id;
      const [parts, answers, buzzes, solutions, votes, results] = await Promise.all([
        supabase
          .from('year_quiz_participants')
          .select('name, user_id')
          .eq('quiz_id', quiz.id)
          .order('joined_at'),
        supabase
          .from('year_quiz_answers')
          .select('participant, question_index, choice')
          .eq('quiz_id', quiz.id),
        supabase
          .from('year_quiz_buzzes')
          .select('participant, question_index, buzzed_at, verdict, points')
          .eq('quiz_id', quiz.id),
        host
          ? supabase
              .from('year_quiz_solutions')
              .select('solutions, secrets')
              .eq('quiz_id', quiz.id)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        supabase.rpc('year_quiz_vote_status', { p_quiz: quiz.id }),
        quiz.ceremonyStep > 0
          ? supabase.rpc('year_quiz_vote_results', { p_quiz: quiz.id })
          : Promise.resolve({ data: [], error: null }),
      ]);
      for (const r of [parts, answers, buzzes, solutions, votes, results]) {
        if (this.fail(r.error)) return;
      }
      this.row = row;
      if (JSON.stringify(this.quiz()) !== JSON.stringify(quiz)) this.quiz.set(quiz);
      const allParts = (parts.data ?? []).map((p) => ({ name: p.name, userId: p.user_id }));
      this.setIfChanged(
        this.participants,
        allParts.filter((p) => p.userId !== quiz.createdBy),
      );
      const hostName = allParts.find((p) => p.userId === quiz.createdBy)?.name ?? null;
      if (this.hostName() !== hostName) this.hostName.set(hostName);
      this.setIfChanged(
        this.answers,
        (answers.data ?? []).map((a) => ({
          participant: a.participant,
          questionIndex: a.question_index,
          choice: a.choice,
        })),
      );
      this.setIfChanged(
        this.buzzes,
        (buzzes.data ?? []).map((b) => ({
          participant: b.participant,
          questionIndex: b.question_index,
          buzzedAt: b.buzzed_at,
          verdict: b.verdict,
          points: b.points,
        })),
      );
      const sol = solutions.data as {
        solutions?: number[];
        secrets?: (QuizSecret | null)[];
      } | null;
      if (sol?.solutions) this.setIfChanged(this.solutions, sol.solutions);
      if (sol?.secrets) this.setIfChanged(this.secrets, sol.secrets);
      const status = new Map<number, QuizVoteStatus>();
      for (const v of (votes.data ?? []) as {
        category: number;
        votes: number;
        mine: string | null;
      }[]) {
        status.set(v.category, { votes: Number(v.votes), mine: v.mine });
      }
      if (JSON.stringify([...status]) !== JSON.stringify([...this.voteStatus()]))
        this.voteStatus.set(status);
      const res = new Map<number, { choice: string; votes: number }[]>();
      for (const v of (results.data ?? []) as {
        category: number;
        choice: string;
        votes: number;
      }[]) {
        res.set(v.category, [
          ...(res.get(v.category) ?? []),
          { choice: v.choice, votes: Number(v.votes) },
        ]);
      }
      if (JSON.stringify([...res]) !== JSON.stringify([...this.voteResults()]))
        this.voteResults.set(res);
      this.loadedGroup = groupId;
      this.watch(groupId, quiz.id);
    } finally {
      this.loading.set(false);
      this.reloading = false;
      if (this.reloadAgain) {
        this.reloadAgain = false;
        void this.reload();
      }
    }
  }

  private setIfChanged<T>(target: { (): T; set(v: T): void }, value: T): void {
    if (JSON.stringify(target()) !== JSON.stringify(value)) target.set(value);
  }

  // --- Realtime ---

  private watch(groupId: string | null, quizId?: string): void {
    const key = groupId ? `${groupId}|${quizId ?? ''}` : '';
    if (key === this.channelKey) return;
    if (this.resubscribe) clearTimeout(this.resubscribe);
    this.resubscribe = null;
    if (this.channel) void supabase.removeChannel(this.channel);
    this.channel = null;
    if (this.buzzChannel) void supabase.removeChannel(this.buzzChannel);
    this.buzzChannel = null;
    this.channelKey = key;
    this.live.set(false);
    if (!groupId) return;
    let channel = supabase
      .channel(`year-quiz:${key}:${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'year_quizzes', filter: `group_id=eq.${groupId}` },
        () => this.changed(),
      );
    if (quizId) {
      for (const table of ['year_quiz_participants', 'year_quiz_answers', 'year_quiz_buzzes']) {
        channel = channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table, filter: `quiz_id=eq.${quizId}` },
          () => this.changed(),
        );
      }
    }
    if (quizId) {
      // Fester Name, damit alle Geräte desselben Quiz im selben Kanal landen
      const buzzChannel = supabase
        .channel(`year-quiz-buzz:${quizId}`)
        .on('broadcast', { event: 'buzz' }, ({ payload }) => this.buzzSignal(payload));
      buzzChannel.subscribe();
      this.buzzChannel = buzzChannel;
    }
    this.channel = channel;
    channel.subscribe((status) => {
      if (this.channel !== channel) return;
      if (status === 'SUBSCRIBED') {
        const wasLive = this.live();
        this.live.set(true);
        // Was während des Verbindungsaufbaus passiert ist, kam nicht als Ereignis an.
        if (!wasLive) this.changed();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        this.live.set(false);
        if (this.resubscribe) return;
        this.resubscribe = setTimeout(() => {
          this.resubscribe = null;
          if (this.channel !== channel) return;
          this.channelKey = '';
          this.watch(groupId, quizId);
        }, RESUBSCRIBE_MS);
      }
    });
  }

  /** Buzz aus dem Broadcast sofort zeigen, die Datenbank bestätigt ihn mit dem nächsten reload(). */
  private buzzSignal(payload: unknown): void {
    const b = payload as Partial<QuizBuzz> & { quizId?: string };
    const quiz = this.quiz();
    if (!quiz || b.quizId !== quiz.id || typeof b.participant !== 'string') return;
    if (typeof b.questionIndex !== 'number' || typeof b.buzzedAt !== 'string') return;
    this.addBuzz({
      participant: b.participant,
      questionIndex: b.questionIndex,
      buzzedAt: b.buzzedAt,
      verdict: null,
      points: null,
    });
    this.changed();
  }

  private addBuzz(buzz: QuizBuzz): void {
    if (
      this.buzzes().some(
        (x) => x.participant === buzz.participant && x.questionIndex === buzz.questionIndex,
      )
    ) {
      return;
    }
    this.buzzes.update((list) => [...list, buzz]);
  }

  private changed(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.reload();
    }, 60);
  }

  private startPoll(): void {
    if (this.poll) return;
    const tick = () => {
      this.poll = setTimeout(
        () => {
          void this.reload();
          tick();
        },
        this.live() ? POLL_LIVE_MS : POLL_OFFLINE_MS,
      );
    };
    tick();
  }

  private stopPoll(): void {
    if (this.poll) clearTimeout(this.poll);
    this.poll = null;
  }

  // --- Turnier nach dem Quiz ---

  async loadTournament(): Promise<void> {
    const groupId = this.groups.groupId();
    const quiz = this.quiz();
    if (!groupId || !quiz) return;
    await this.tournaments.loadTournamentHistory(groupId);
    const after = this.tournaments
      .tournamentHistory()
      .filter((t) => t.createdAt >= quiz.createdAt)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (JSON.stringify(after ?? null) !== JSON.stringify(this.tournament()))
      this.tournament.set(after ?? null);
    // Partien neu laden, sobald die Siegerehrung beginnt oder das Turnier endet: Jedes Gerät rechnet
    // die Siegerehrung aus seinen eigenen geladenen Partien, und ein seit Stunden offener Fernseher
    // kannte die Turnierspiele des Abends nicht - Pult und Fernseher zeigten am 13.12.2026
    // verschiedene Zahlen und sogar verschieden viele Schritte.
    const historyKey = `${quiz.id}|${quiz.status}|${after?.status ?? ''}`;
    if (
      historyKey !== this.historyKey &&
      (quiz.status === 'ceremony' || after?.status === 'completed')
    ) {
      this.historyKey = historyKey;
      await this.mtg.refreshHistory();
    }
    const detail = after
      ? await this.tournaments.loadTournamentDetail(after.id, after.tableSize)
      : null;
    const round = Math.max(0, ...(detail?.matches.map((m) => m.roundNumber) ?? []));
    const view = detail
      ? {
          round,
          tables: detail.matches
            .filter((m) => m.roundNumber === round)
            .sort((a, b) => a.tableNumber - b.tableNumber)
            .map((m) => ({
              table: m.tableNumber,
              names: m.participants.map((p) => p.playerName),
              winner:
                m.participants.find((p) => p.playerId === m.winnerPlayerId)?.playerName ?? null,
              draw: m.isDraw,
            })),
          standings: detail.standings.map((r) => ({
            name: r.playerName,
            points: r.points,
            wins: r.wins,
            losses: r.losses,
          })),
        }
      : null;
    if (JSON.stringify(view) !== JSON.stringify(this.tournamentDetail()))
      this.tournamentDetail.set(view);
    if (after?.status === 'completed' && detail) {
      const top = detail.standings[0];
      const winner = top ? { name: top.playerName, points: top.points, wins: top.wins } : null;
      if (JSON.stringify(winner) !== JSON.stringify(this.tournamentWinner()))
        this.tournamentWinner.set(winner);
    } else if (this.tournamentWinner()) {
      this.tournamentWinner.set(null);
    }
  }

  // --- Quizmaster: Anlegen ---

  /** Quiz anlegen, die ausgewählten Spieler stehen gleich als Teilnehmer drin. */
  async create(
    title: string,
    drafts: readonly QuizQuestionDraft[],
    players: readonly string[],
    awards: readonly QuizAward[],
    year?: number,
  ): Promise<boolean> {
    const groupId = this.groups.groupId();
    if (!groupId || drafts.length === 0 || !this.canCreate()) return false;
    this.error.set(null);
    const resolved = await this.withImages(drafts);
    const row: Record<string, unknown> = {
      group_id: groupId,
      title,
      questions: resolved.map(
        ({ kind: _kind, correct: _correct, player: _player, secret: _secret, ...q }) => q,
      ),
      revealed: drafts.map(() => null),
      awards,
    };
    const insert = (r: Record<string, unknown>) =>
      supabase.from('year_quizzes').insert(r).select('id').single();
    let { data, error } = await insert(year && this.yearColumn ? { ...row, year } : row);
    // Ohne sql/jahresquiz-archiv-2026-12-14.sql gibt es die Spalte nicht: dann ohne Jahr.
    if (error && year && (error.code === '42703' || error.code === 'PGRST204')) {
      this.yearColumn = false;
      ({ data, error } = await insert(row));
    }
    if (this.fail(error) || !data) return false;
    const sol = await supabase.from('year_quiz_solutions').insert({
      quiz_id: data.id,
      solutions: drafts.map((d) => d.correct),
      secrets: resolved.map((d) => d.secret ?? null),
    });
    if (this.fail(sol.error)) return false;
    if (players.length > 0) {
      const parts = await supabase
        .from('year_quiz_participants')
        .insert(players.map((name) => ({ quiz_id: data.id, name })));
      this.fail(parts.error);
    }
    await Promise.all([this.reload(), this.loadArchiveList()]);
    return true;
  }

  /**
   * Bilder einmal beim Anlegen auflösen und mitspeichern, damit nicht jedes Gerät sie nachschlägt:
   * bei Decks das im Deck eingestellte Commander-Artwork (deck_cards.image_url), sonst das
   * Kartenbild zum Namen (Nacht-Cache, Rest Scryfall). Das Karten-Rätsel bekommt die ganze Karte
   * (gezeigt beim Auflösen, den Bildausschnitt fürs Aufdecken macht der Fernseher daraus).
   */
  private async withImages(drafts: readonly QuizQuestionDraft[]): Promise<QuizQuestionDraft[]> {
    const targets: { card?: string; deckId?: string }[] = [];
    for (const d of drafts) {
      if (d.card || d.deckId) targets.push(d);
      for (const o of d.options) if (o.card || o.deckId) targets.push(o);
      if (d.secret?.card || d.secret?.deckId) targets.push(d.secret);
    }
    if (targets.length === 0) return [...drafts];
    const deckImages = new Map<string, string>();
    const deckIds = [...new Set(targets.map((x) => x.deckId).filter((id): id is string => !!id))];
    if (deckIds.length > 0) {
      const { data } = await supabase
        .from('deck_cards')
        .select('deck_id, card_name, image_url')
        .in('deck_id', deckIds)
        .eq('is_commander', true);
      for (const row of (data ?? []) as {
        deck_id: string;
        card_name: string;
        image_url: string | null;
      }[]) {
        if (!row.image_url) continue;
        const target = targets.find((x) => x.deckId === row.deck_id);
        // Bei zwei Commandern das Bild des genannten nehmen, sonst das erste
        if (
          !deckImages.has(row.deck_id) ||
          target?.card?.toLowerCase() === row.card_name.toLowerCase()
        ) {
          deckImages.set(row.deck_id, row.image_url);
        }
      }
    }
    const names = [...new Set(targets.map((x) => x.card).filter((n): n is string => !!n))];
    let cards = new Map<string, { imageUrl?: string | null }>();
    try {
      cards = await this.cardData.findCardsBulk(names);
    } catch (error) {
      console.error('Konnte Kartenbilder fürs Quiz nicht laden:', error);
    }
    const imageOf = (x: { card?: string; deckId?: string }): string | null =>
      (x.deckId ? deckImages.get(x.deckId) : undefined) ??
      (x.card ? cards.get(x.card.toLowerCase())?.imageUrl : undefined) ??
      null;
    return drafts.map((d) => ({
      ...d,
      image: d.card || d.deckId ? imageOf(d) : d.image,
      options: d.options.map((o: QuizOption) =>
        o.card || o.deckId ? { ...o, image: imageOf(o) } : o,
      ),
      // Karten-Rätsel: das schon gefundene Bild des Erstdrucks bleibt
      secret: d.secret ? { ...d.secret, image: d.secret.image ?? imageOf(d.secret) } : undefined,
    }));
  }

  /**
   * Karten-Rätsel (Wunsch des Users, 07.12.2026): bekannte Karten aus den Decks, die die
   * Mitspieler im Jahr gespielt haben (pickQuizCards()), Teile aus dem Nacht-Cache scryfall_cards.
   * Karten, die der Cache nicht kennt, fallen weg - dafür werden ein paar mehr gezogen.
   */
  async cardQuestions(
    history: readonly Match[],
    year: number,
    players: readonly string[],
    count: number,
  ): Promise<QuizQuestionDraft[]> {
    if (count <= 0) return [];
    const owners = quizDeckOwners(history, year, players);
    const cards: QuizDeckCard[] = [];
    // Seitenweise: PostgREST liefert höchstens 1000 Zeilen je Anfrage
    for (const ids of chunk([...owners.keys()], 20)) {
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from('deck_cards')
          .select('deck_id, card_name, type_line, is_maybeboard, is_token')
          .in('deck_id', ids)
          .order('id')
          .range(from, from + 999);
        if (error) {
          console.error('Konnte Deckkarten fürs Karten-Rätsel nicht laden:', error);
          return [];
        }
        const rows = (data ?? []) as {
          deck_id: string;
          card_name: string;
          type_line: string | null;
          is_maybeboard: boolean | null;
          is_token: boolean | null;
        }[];
        for (const row of rows) {
          if (row.is_maybeboard || row.is_token) continue;
          cards.push({ deckId: row.deck_id, card: row.card_name, typeLine: row.type_line });
        }
        if (rows.length < 1000) break;
      }
    }
    const names = pickQuizCards(cards, owners, count + 5);
    return this.cardQuestionsFor(names, count);
  }

  /**
   * Karten-Rätsel zu festen Kartennamen (festes Quiz 2026, PLANNED_CARDS_2026), in dieser
   * Reihenfolge; Karten, die der Nacht-Cache nicht kennt, entfallen.
   */
  async cardQuestionsFor(
    names: readonly string[],
    count = names.length,
  ): Promise<QuizQuestionDraft[]> {
    if (names.length === 0) return [];
    // Über den indizierten Vorderseiten-Schlüssel wie CardDataService; `name` hat keinen Index
    const keyOf = (name: string) => normalizeCardName(name.split(' // ')[0].trim());
    const { data, error } = await supabase
      .from('scryfall_cards')
      .select('front_name_normalized, mana_cost, type_line, oracle_text, power, toughness')
      .in('front_name_normalized', [...new Set(names.map(keyOf))]);
    if (error) {
      console.error('Konnte Kartendaten fürs Karten-Rätsel nicht laden:', error);
      return [];
    }
    const byKey = new Map(
      ((data ?? []) as Record<string, string | null>[]).map((row) => [
        row['front_name_normalized'],
        row,
      ]),
    );
    const found: QuizCardData[] = [];
    for (const name of names) {
      const row = byKey.get(keyOf(name));
      if (!row || found.length >= count) continue;
      found.push({
        name,
        manaCost: row['mana_cost'],
        typeLine: row['type_line'],
        oracleText: row['oracle_text'],
        power: row['power'],
        toughness: row['toughness'],
      });
    }
    for (const card of found) card.firstPrintImage = await this.firstPrintImage(card.name);
    return cardRounds(found);
  }

  /**
   * Kartenbild des ersten Drucks (Wunsch des Users, 09.12.2026: das Original-Artwork, keine
   * Neuauflage). Erst ohne Promos, sonst mit; ohne Treffer null (dann das übliche Bild).
   */
  private async firstPrintImage(name: string): Promise<string | null> {
    const safe = name.split(' // ')[0].replace(/"/g, '');
    for (const extra of [' -is:promo', '']) {
      const q = encodeURIComponent(`!"${safe}" -is:digital${extra}`);
      try {
        const res = await fetch(
          `https://api.scryfall.com/cards/search?q=${q}&unique=prints&order=released&dir=asc`,
        );
        if (!res.ok) continue;
        const data = (await res.json()) as {
          data?: {
            image_uris?: { normal?: string };
            card_faces?: { image_uris?: { normal?: string } }[];
          }[];
        };
        const first = data.data?.[0];
        const url = first?.image_uris?.normal ?? first?.card_faces?.[0]?.image_uris?.normal;
        if (url) return url;
      } catch (error) {
        console.error('Konnte den Erstdruck nicht laden:', name, error);
      }
    }
    return null;
  }

  /**
   * Was das feste Quiz 2026 zusätzlich braucht (year-quiz-plan.ts): Farben je Commander,
   * Kartenlisten der Decks und welche Karten als Mana-Artefakt nicht zählen.
   */
  async planData(history: readonly Match[], year: number): Promise<QuizPlanData> {
    // Erst hier geladen: der Service steckt im Startpaket, das an seiner Grenze steht
    const { WHOAMI_PLAN_2026, isManaRock, topCardsOf } = await import('./year-quiz-plan');
    const ofYear = history.filter((m) => new Date(m.date).getFullYear() === year);
    const commanders = new Set<string>();
    const deckIds = new Set<string>();
    for (const m of ofYear) {
      for (const p of m.players) {
        if (p.commander) commanders.add(p.commander);
        if (p.partnerCommander) commanders.add(p.partnerCommander);
        if (p.deckId) deckIds.add(p.deckId);
      }
    }
    const commanderCards = await this.cardData.findCardsBulk([...commanders]);
    const commanderColors = new Map<string, string>();
    for (const name of commanders) {
      // findCardsBulk() legt die Karten unter dem kleingeschriebenen Namen ab
      const card = commanderCards.get(name.toLowerCase());
      if (!card) continue;
      const identity = (card.colorIdentity ?? []).filter((c) => 'WUBRG'.includes(c));
      commanderColors.set(name, sortColors(identity).join(''));
    }

    const cardsByDeck = await this.deckService.getDeckCardNames([...deckIds]);
    const deckCards = new Map<string, string[]>();
    for (const [deckId, list] of cardsByDeck) {
      deckCards.set(deckId, [...new Set(list.map((c) => c.cardName))]);
    }
    // Mana-Artefakte nur unter den meistgespielten Karten der "Wer bin ich"-Personen suchen -
    // nur die können in eine Top 3 kommen
    const personal = quizMatchesOfYear(history, year).filter(countsForPlayers);
    const candidates = [
      ...new Set(
        WHOAMI_PLAN_2026.flatMap(({ player }) =>
          topCardsOf(personal, player, deckCards, new Set(), 40),
        ),
      ),
    ];
    const details = await this.cardData.findCardsBulk(candidates);
    const excludedCards = new Set(
      candidates.filter((n) => {
        const card = details.get(n.toLowerCase());
        return !!card && isManaRock(card);
      }),
    );
    return { commanderColors, deckCards, excludedCards };
  }

  // --- Quizmaster: Ablauf ---

  private async update(patch: Record<string, unknown>): Promise<void> {
    const quiz = this.quiz();
    if (!quiz || !this.row) return;
    this.error.set(null);
    // Sofort auf dem eigenen Gerät zeigen, die Antwort der Datenbank holt reload() danach.
    this.row = { ...this.row, ...patch };
    this.quiz.set(this.mapRow(this.row));
    const { error } = await supabase.from('year_quizzes').update(patch).eq('id', quiz.id);
    this.fail(error);
    await this.reload();
  }

  /**
   * Quiz abschließen (Ende der Siegerehrung): Status 'finished'. Danach ist es nicht mehr das
   * aktuelle Quiz - die Quiz-Seite bietet ein neues an, nachschauen geht über das Archiv.
   */
  async finish(): Promise<void> {
    await this.update({ status: 'finished' });
    await this.loadArchiveList();
  }

  /**
   * "Alle drin": Lobby schließen, erste Frage. Namen ohne Handy bleiben stehen - sie spielen im
   * Quiz nicht mit, sind aber bei Pods und Turnier dabei (`offlinePlayers`).
   */
  async startQuiz(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return;
    if (!(await this.ensureHostEntry())) return;
    await this.update({
      locked: true,
      status: 'question',
      current_index: 0,
      stage: 0,
      round: null,
    });
  }

  /**
   * Zeile des Quizmasters mit seinem Spielernamen anlegen bzw. auf ihn umschreiben - damit er bei
   * Awards und Pods auftaucht, ohne im Quiz mitzuspielen. Ohne verknüpften Spieler bleibt er außen vor.
   */
  async ensureHostEntry(): Promise<boolean> {
    const quiz = this.quiz();
    const uid = this.auth.currentUser()?.id;
    const name = this.mtg.myPlayerName();
    if (!quiz || !uid || !this.isHost() || !name || this.hostName() === name) return true;
    if (this.hostEntryPending) return true;
    this.hostEntryPending = true;
    try {
      return await this.writeHostEntry(quiz.id, uid, name);
    } finally {
      this.hostEntryPending = false;
    }
  }

  private hostEntryPending = false;

  private async writeHostEntry(quizId: string, uid: string, name: string): Promise<boolean> {
    // Hatte der Quizmaster selbst einen Namen beansprucht, wird der frei
    const { error: freeError } = await supabase
      .from('year_quiz_participants')
      .update({ user_id: null })
      .eq('quiz_id', quizId)
      .eq('user_id', uid);
    if (this.fail(freeError)) return false;
    const { error } = await supabase
      .from('year_quiz_participants')
      .upsert({ quiz_id: quizId, name, user_id: uid }, { onConflict: 'quiz_id,name' });
    if (this.fail(error)) return false;
    this.hostName.set(name);
    this.participants.update((list) => list.filter((p) => p.name !== name));
    return true;
  }

  /**
   * "Weiter" am Pult: Multiple Choice erst auflösen, dann zur nächsten Frage; eine offene
   * Buzzer-Frage ohne Treffer wird aufgelöst. Nach der letzten Frage einer Runde kommt der
   * Zwischenstand.
   */
  async next(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz || quiz.status !== 'question') return;
    const i = quiz.currentIndex;
    const q = quiz.questions[i];
    if (quiz.revealed[i] === null || quiz.revealed[i] === undefined) {
      const buzzer = q?.mode === 'whoami' || q?.mode === 'artwork';
      const revealed = this.revealedWith(i, buzzer ? 0 : (this.solutions()[i] ?? null));
      const patch: Record<string, unknown> = { revealed };
      if (quiz.round && !quiz.round.pausedAt) patch['round'] = pauseRound(quiz.round, Date.now());
      return this.update(patch);
    }
    if (isBlockEnd(quiz.questions, i)) {
      return this.update({ status: 'standings', current_index: i + 1, stage: 0, round: null });
    }
    return this.update({ current_index: i + 1, stage: 0, round: null });
  }

  /**
   * Gleichstand an der Spitze: Schätzfrage anhängen (Wunsch des Users, 07.12.2026). Gefragt
   * wird nach dem Wert der Sammlung des Quizmasters - gerechnet hier auf seinem Gerät, mit dem
   * Cardmarket-Durchschnitt der letzten 7 Tage, in ganzen Euro. Die Lösung steht wie bei jeder
   * Frage in year_quiz_solutions, die nur der Quizmaster liest.
   */
  async startTiebreak(): Promise<void> {
    const quiz = this.quiz();
    const players = this.tiedLeaders();
    if (!quiz || !this.canTiebreak()) return;
    this.error.set(null);
    const value = await this.collectionValue();
    if (value === null) {
      this.error.set(this.i18n.t('quiz.estimate.noCollection'));
      return;
    }
    const index = quiz.questions.length;
    const question: QuizQuestion = {
      key: 'quiz.estimate.question',
      vars: { name: this.hostName() ?? '' },
      mode: 'estimate',
      players,
      options: [],
    };
    const solutions = [...quiz.questions.map((_, i) => this.solutions()[i] ?? 0), value];
    const secrets = [...quiz.questions.map((_, i) => this.secrets()[i] ?? null), null];
    const { error } = await supabase
      .from('year_quiz_solutions')
      .update({ solutions, secrets })
      .eq('quiz_id', quiz.id);
    if (this.fail(error)) return;
    this.solutions.set(solutions);
    this.secrets.set(secrets);
    await this.update({
      questions: [...quiz.questions, question],
      revealed: [...quiz.questions.map((_, i) => quiz.revealed[i] ?? null), null],
      status: 'question',
      current_index: index,
      stage: 0,
      round: null,
    });
  }

  /** Betrag der Schätzfrage (ganze Euro) für die Anzeige. */
  euro(value: number | null | undefined): string {
    if (value === null || value === undefined) return '—';
    return value.toLocaleString(this.i18n.lang() === 'de' ? 'de-DE' : 'en-US', {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: 0,
    });
  }

  /** Wert der eigenen Sammlung in ganzen Euro (Ø 7 Tage), null = keine Sammlung. */
  private async collectionValue(): Promise<number | null> {
    await this.collection.ensureLoaded();
    const entries = this.collection.entries();
    if (!entries?.length) return null;
    const prints = await this.collection.storedPrintInfo(entries.map((e) => e.scryfallId));
    let sum = 0;
    for (const e of entries) {
      const { price } = entryPrice(prints.get(e.scryfallId), e.foil, e.condition, 'avg7');
      sum += (price ?? 0) * e.quantity;
    }
    return Math.round(sum);
  }

  /** Vom Zwischenstand in die nächste Runde, nach dem Endergebnis zu den Pods. */
  fromStandings(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return Promise.resolve();
    if (quiz.currentIndex < quiz.questions.length) {
      return this.update({ status: 'question', stage: 0, round: null });
    }
    return this.update({ status: 'pods' });
  }

  /** Zurück zum Zwischenstand bzw. zur letzten Frage (falls zu früh gedrückt). */
  back(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return Promise.resolve();
    if (quiz.status === 'standings' && quiz.currentIndex > 0) {
      return this.update({ status: 'question', current_index: quiz.currentIndex - 1 });
    }
    if (quiz.status === 'pods') return this.update({ status: 'standings' });
    if (quiz.status === 'question' && quiz.currentIndex > 0) {
      const prev = quiz.currentIndex - 1;
      if (isBlockEnd(quiz.questions, prev)) {
        return this.update({ status: 'standings', current_index: quiz.currentIndex });
      }
      return this.update({ current_index: prev });
    }
    return Promise.resolve();
  }

  private revealedWith(index: number, value: number | null): (number | null)[] {
    const quiz = this.quiz()!;
    const revealed = quiz.questions.map((_, i) => quiz.revealed[i] ?? null);
    revealed[index] = value;
    return revealed;
  }

  /** "Wer bin ich": nächsten Hinweis aufdecken; der erste gibt auch den Buzzer frei. */
  nextHint(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return Promise.resolve();
    const total = this.secrets()[quiz.currentIndex]?.hints?.length ?? 0;
    const stage = Math.min(total, quiz.stage + 1);
    return this.update({ stage, round: quiz.round ?? { startedAt: Date.now() } });
  }

  /** Karten-Rätsel: Buzzer frei, noch nichts aufgedeckt. */
  startArtwork(): Promise<void> {
    return this.update({
      round: { startedAt: Date.now(), pausedAt: null, pausedMs: 0, shown: [] },
    });
  }

  /**
   * Karten-Rätsel: ein Teil (Nummer in cardSteps()) freigeben bzw. wieder verdecken - der
   * Quizmaster bestimmt, was wann kommt (Wunsch des Users, 09.12.2026). Das erste gibt auch den
   * Buzzer frei.
   */
  toggleCardStep(index: number): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return Promise.resolve();
    const round = quiz.round ?? { startedAt: Date.now(), pausedAt: null, pausedMs: 0 };
    const shown = round.shown ?? [];
    const next = shown.includes(index) ? shown.filter((i) => i !== index) : [...shown, index];
    return this.update({ round: { ...round, shown: next } });
  }

  /** Ein Buzz ist eingegangen: Aufdecken anhalten (nur das Pult ruft das). */
  pauseForBuzz(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz?.round || quiz.round.pausedAt) return Promise.resolve();
    return this.update({ round: pauseRound(quiz.round, Date.now()) });
  }

  /**
   * Urteil über den Buzz, der gerade dran ist. Richtig: immer BUZZ_POINTS und auflösen. Falsch:
   * BUZZ_PENALTY Abzug, der Spieler ist in dieser Frage raus, das Aufdecken läuft weiter.
   */
  async judge(ok: boolean): Promise<void> {
    const quiz = this.quiz();
    const buzz = this.pendingBuzz();
    if (!quiz || !buzz) return;
    const points = ok ? BUZZ_POINTS : -BUZZ_PENALTY;
    this.buzzes.update((list) => list.map((b) => (b === buzz ? { ...b, verdict: ok, points } : b)));
    const { error } = await supabase
      .from('year_quiz_buzzes')
      .update({ verdict: ok, points })
      .eq('quiz_id', quiz.id)
      .eq('question_index', quiz.currentIndex)
      .eq('participant', buzz.participant);
    if (this.fail(error)) return;
    if (ok) {
      await this.update({ revealed: this.revealedWith(quiz.currentIndex, 0) });
    } else if (!this.pendingBuzz() && quiz.round?.pausedAt) {
      await this.update({ round: resumeRound(quiz.round, Date.now()) });
    } else {
      await this.reload();
    }
  }

  setBigScreen(on: boolean): Promise<void> {
    return this.update({ big_screen: on });
  }

  /** Draft-Pods speichern - darf der Quizsieger (bis zur Bestätigung) und der Quizmaster. */
  async setPods(pods: string[][]): Promise<boolean> {
    const quiz = this.quiz();
    if (!quiz || !this.row) return false;
    this.error.set(null);
    this.row = { ...this.row, pods };
    this.quiz.set(this.mapRow(this.row));
    const { data, error } = await supabase.rpc('year_quiz_set_pods', {
      p_quiz: quiz.id,
      p_pods: pods,
    });
    if (error) {
      this.error.set(error.message);
      return false;
    }
    await this.reload();
    return data === true;
  }

  confirmPods(on = true): Promise<void> {
    return this.update({ pods_confirmed: on });
  }

  startCeremony(): Promise<void> {
    return this.update({ status: 'ceremony', ceremony_step: 0 });
  }

  /** Siegerehrung vor/zurück; zurück vor den ersten Schritt = zurück zu den Pods. */
  stepCeremony(delta: 1 | -1): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return Promise.resolve();
    const step = quiz.ceremonyStep + delta;
    if (step < 0) return this.update({ status: 'pods', ceremony_step: -1 });
    return this.update({ ceremony_step: Math.min(step, this.ceremonyLastStep()) });
  }

  /**
   * Neu starten (zum Testen und falls etwas schiefging): Antworten und Buzzes löschen, zurück in
   * die Lobby. Fragen, Lösungen, Teilnehmer und Stimmen bleiben.
   */
  async restart(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return;
    this.error.set(null);
    for (const table of ['year_quiz_answers', 'year_quiz_buzzes']) {
      const { error } = await supabase.from(table).delete().eq('quiz_id', quiz.id);
      if (this.fail(error)) return;
    }
    this.answers.set([]);
    this.buzzes.set([]);
    await this.update({
      status: 'lobby',
      current_index: 0,
      revealed: quiz.questions.map(() => null),
      pods: null,
      pods_confirmed: false,
      locked: false,
      stage: 0,
      round: null,
      ceremony_step: -1,
    });
  }

  async remove(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return;
    const { error } = await supabase.from('year_quizzes').delete().eq('id', quiz.id);
    if (this.fail(error)) return;
    this.clear();
    await Promise.all([this.reload(), this.loadArchiveList()]);
  }

  async removeParticipant(name: string): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return;
    const { error } = await supabase
      .from('year_quiz_participants')
      .delete()
      .eq('quiz_id', quiz.id)
      .eq('name', name);
    this.fail(error);
    await this.reload();
  }

  // --- Teilnehmer ---

  async join(name: string): Promise<void> {
    const quiz = this.quiz();
    const uid = this.auth.currentUser()?.id;
    const clean = name.trim();
    if (!quiz || !uid || !clean) return;
    this.error.set(null);
    const { error } = await supabase
      .from('year_quiz_participants')
      .insert({ quiz_id: quiz.id, name: clean, user_id: uid });
    if (error?.code === '23505') this.error.set('duplicate');
    else this.fail(error);
    await this.reload();
  }

  /** "Das bin ich": einen vom Quizmaster angelegten Namen für das eigene Handy übernehmen. */
  async claim(name: string): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return;
    this.error.set(null);
    const { data, error } = await supabase.rpc('year_quiz_claim', {
      p_quiz: quiz.id,
      p_name: name,
    });
    if (this.fail(error)) return;
    if (data === false) this.error.set('duplicate');
    await this.reload();
  }

  async leave(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz || !this.me()) return;
    const { error } = await supabase.rpc('year_quiz_unclaim', { p_quiz: quiz.id });
    this.fail(error);
    await this.reload();
  }

  /** Eigene Antwort auf die offene Multiple-Choice-Frage - bis zum Auflösen änderbar. */
  async answer(choice: number): Promise<void> {
    const quiz = this.quiz();
    const me = this.me();
    if (!quiz || !me || quiz.status !== 'question') return;
    const index = quiz.currentIndex;
    if (quiz.revealed[index] !== null && quiz.revealed[index] !== undefined) return;
    this.answers.update((list) => [
      ...list.filter((a) => !(a.participant === me.name && a.questionIndex === index)),
      { participant: me.name, questionIndex: index, choice },
    ]);
    const { error } = await supabase.from('year_quiz_answers').upsert(
      {
        quiz_id: quiz.id,
        participant: me.name,
        question_index: index,
        choice,
        answered_at: new Date().toISOString(),
      },
      { onConflict: 'quiz_id,participant,question_index' },
    );
    // Zu spät (schon aufgelöst): die Datenbank lehnt ab, der Stand kommt mit reload()
    if (error && error.code !== '42501') this.fail(error);
    await this.reload();
  }

  /** Buzzer: wer zuerst drückt, ist dran. */
  async buzz(): Promise<boolean> {
    const quiz = this.quiz();
    const me = this.me();
    if (!quiz || !me) return false;
    const { data, error } = await supabase
      .from('year_quiz_buzzes')
      .insert({
        quiz_id: quiz.id,
        question_index: quiz.currentIndex,
        participant: me.name,
      })
      .select('buzzed_at')
      .single();
    if (!error) {
      // Erst nach dem angenommenen Insert: wer zu spät war, erscheint gar nicht erst am Fernseher
      const buzz: QuizBuzz = {
        participant: me.name,
        questionIndex: quiz.currentIndex,
        buzzedAt: (data?.buzzed_at as string | undefined) ?? new Date().toISOString(),
        verdict: null,
        points: null,
      };
      this.addBuzz(buzz);
      void this.buzzChannel?.send({
        type: 'broadcast',
        event: 'buzz',
        payload: { ...buzz, quizId: quiz.id },
      });
    }
    await this.reload();
    // Abgelehnt = jemand war schneller (oder Frage zu); kein Fehler für die Anzeige
    if (error && !['42501', '23505'].includes(error.code ?? '')) this.fail(error);
    return !error;
  }

  /** Geheime Stimme abgeben bzw. zurücknehmen (null). */
  /** Fehlt `year_quiz_add_award()`, verschwindet das Vorschlagen (sql/jahresquiz-awards-in-lobby-…). */
  readonly addAwardAvailable = signal(true);

  /**
   * Eigene Award-Kategorie vorschlagen - jeder Teilnehmer, nur bis zum Quizstart (Wunsch des
   * Users, 11.12.2026). year_quizzes darf nur der Quizmaster ändern, deshalb über eine Funktion.
   */
  async addAward(text: string): Promise<boolean> {
    const quiz = this.quiz();
    const clean = text.trim();
    if (!quiz || !clean || quiz.status !== 'lobby') return false;
    const { data, error } = await supabase.rpc('year_quiz_add_award', {
      p_quiz: quiz.id,
      p_text: clean,
    });
    if (error && MISSING.has(error.code ?? '')) {
      this.addAwardAvailable.set(false);
      return false;
    }
    if (this.fail(error)) return false;
    await this.reload();
    return data === true;
  }

  async vote(category: number, choice: string | null): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return;
    this.voteStatus.update((m) => {
      const next = new Map(m);
      const prev = next.get(category) ?? { votes: 0, mine: null };
      const delta = (choice ? 1 : 0) - (prev.mine ? 1 : 0);
      next.set(category, { votes: prev.votes + delta, mine: choice });
      return next;
    });
    const { data, error } = await supabase.rpc('year_quiz_vote', {
      p_quiz: quiz.id,
      p_category: category,
      p_choice: choice,
    });
    this.fail(error);
    // Ohne sql/jahresquiz-awards-alle-spieler-2026-12-14.sql nimmt die Datenbank nur Namen aus
    // dem Quiz an - dann stehen auch nur die zur Wahl
    if (data === false && choice && !this.everyone().includes(choice))
      this.allPlayersVoteAvailable.set(false);
    await this.reload();
  }
}

/** Scryfall-Kartenbild → Artwork-Ausschnitt ohne Kartennamen; andere Bilder bleiben. */
export function artCrop(url: string | null): string | null {
  if (!url) return null;
  return url.includes('cards.scryfall.io/')
    ? url
        .replace(
          /cards\.scryfall\.io\/(small|normal|large|png|border_crop)\//,
          'cards.scryfall.io/art_crop/',
        )
        .replace(/\.png(\?|$)/, '.jpg$1')
    : url;
}
