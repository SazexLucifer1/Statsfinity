import { Component, computed, effect, inject, signal } from '@angular/core';
import { NavigationService } from '../navigation.service';
import { DecimalPipe } from '@angular/common';
import { I18nService } from '../i18n.service';
import { MtgService } from '../mtg.service';
import { GroupService } from '../group.service';
import { DialogService } from '../dialog.service';
import { TournamentService } from '../tournament.service';
import { AuthService } from '../auth.service';
import { supabase } from '../supabase.client';
import { YearQuizService, quizYearOf } from '../year-quiz.service';
import {
  QuizHint,
  QuizOption,
  QuizQuestion,
  QuizSecret,
  optionColors,
  optionImage,
  optionText,
  questionText,
  quizRanking,
  quizScores,
  standingsOf,
} from '../year-quiz';
import { QuizAward, blockOf, estimateWinner, voteWinners } from '../year-quiz-rounds';
import { matchesOfStatYear } from '../stat-years';
import { Podium, PodiumEntry } from '../ui/podium/podium';
import { Icon } from '../ui/icon/icon';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';

interface ArchiveQuiz {
  id: string;
  title: string;
  createdAt: string;
  createdBy: string;
  year: number;
  locked: boolean;
  questions: QuizQuestion[];
  revealed: (number | null)[];
  awards: QuizAward[];
}

interface ArchiveData {
  quiz: ArchiveQuiz;
  participants: { name: string; userId: string | null }[];
  answers: { participant: string; questionIndex: number; choice: number }[];
  buzzes: {
    participant: string;
    questionIndex: number;
    buzzedAt: string;
    verdict: boolean | null;
    points: number | null;
  }[];
  /** null = Lösungen nicht lesbar (Migration fehlt, Quiz läuft noch). */
  secrets: (QuizSecret | null)[] | null;
  votes: Map<number, { choice: string; votes: number }[]>;
  /** Turnier nach dem Quiz (abgeschlossen): Sieger = alle mit den meisten Punkten. */
  tournament: { id: string; winners: string[]; points: number } | null;
}

/**
 * Archiv des Jahresquiz (Wunsch des Users, 14.12.2026): ein früheres Quiz nur zum Nachschauen -
 * Jahresrangliste, Quiz-Ergebnis mit allen Fragen und Lösungen, Award-Sieger. Nichts lässt sich
 * hier ändern, nur der Gruppenadmin kann das Quiz löschen. Lädt seine Daten selbst und einmalig
 * (kein Realtime), die laufende Show bleibt in YearQuizService.
 */
@Component({
  selector: 'app-year-quiz-archive',
  imports: [DecimalPipe, Podium, Icon, ManaSymbol],
  templateUrl: './year-quiz-archive.html',
  styleUrl: './year-quiz-archive.scss',
})
export class YearQuizArchive {
  readonly i18n = inject(I18nService);
  readonly quizService = inject(YearQuizService);
  private readonly mtg = inject(MtgService);
  private readonly groups = inject(GroupService);
  private readonly dialog = inject(DialogService);
  private readonly tournaments = inject(TournamentService);
  private readonly auth = inject(AuthService);

  readonly tab = signal<'quiz' | 'awards'>('quiz');
  readonly loading = signal(true);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly data = signal<ArchiveData | null>(null);

  constructor() {
    effect(() => {
      const id = this.quizService.archiveId();
      if (id) void this.load(id);
    });
  }

  /** Löschen: der Quizmaster oder der Gruppenadmin. */
  readonly canDelete = computed(() => {
    const q = this.data()?.quiz;
    return !!q && (this.groups.isOwner() || q.createdBy === this.auth.currentUser()?.id);
  });

  private async load(id: string): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    this.data.set(null);
    try {
      const { data: row, error } = await supabase
        .from('year_quizzes')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error || !row) {
        this.failed.set(true);
        return;
      }
      const quiz: ArchiveQuiz = {
        id: row.id,
        title: row.title,
        createdAt: row.created_at,
        createdBy: row.created_by,
        year: quizYearOf(row.year, row.created_at),
        locked: !!row.locked,
        questions: (row.questions ?? []) as QuizQuestion[],
        revealed: (row.revealed ?? []) as (number | null)[],
        awards: (row.awards ?? []) as QuizAward[],
      };
      const [parts, answers, buzzes, secrets, results, tournament] = await Promise.all([
        supabase
          .from('year_quiz_participants')
          .select('name, user_id')
          .eq('quiz_id', id)
          .order('joined_at'),
        supabase
          .from('year_quiz_answers')
          .select('participant, question_index, choice')
          .eq('quiz_id', id),
        supabase
          .from('year_quiz_buzzes')
          .select('participant, question_index, buzzed_at, verdict, points')
          .eq('quiz_id', id),
        this.loadSecrets(id, quiz.createdBy),
        supabase.rpc('year_quiz_vote_results', { p_quiz: id }),
        this.loadTournament(quiz.createdAt),
      ]);
      const votes = new Map<number, { choice: string; votes: number }[]>();
      for (const v of (results.data ?? []) as {
        category: number;
        choice: string;
        votes: number;
      }[]) {
        votes.set(v.category, [
          ...(votes.get(v.category) ?? []),
          { choice: v.choice, votes: Number(v.votes) },
        ]);
      }
      if (this.quizService.archiveId() !== id) return;
      this.data.set({
        quiz,
        participants: (parts.data ?? []).map((p) => ({ name: p.name, userId: p.user_id })),
        answers: (answers.data ?? []).map((a) => ({
          participant: a.participant,
          questionIndex: a.question_index,
          choice: a.choice,
        })),
        buzzes: (buzzes.data ?? []).map((b) => ({
          participant: b.participant,
          questionIndex: b.question_index,
          buzzedAt: b.buzzed_at,
          verdict: b.verdict,
          points: b.points,
        })),
        secrets,
        votes,
        tournament,
      });
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * Lösungen der Buzzer-Runden: über year_quiz_archive_secrets() (jedes Mitglied, sobald das Quiz
   * vorbei ist), ohne die Migration liest sie nur der Quizmaster selbst.
   */
  private async loadSecrets(id: string, host: string): Promise<(QuizSecret | null)[] | null> {
    const { data, error } = await supabase.rpc('year_quiz_archive_secrets', { p_quiz: id });
    if (!error && data) return (data as { secrets?: (QuizSecret | null)[] }).secrets ?? null;
    if (host !== this.auth.currentUser()?.id) return null;
    const own = await supabase
      .from('year_quiz_solutions')
      .select('secrets')
      .eq('quiz_id', id)
      .maybeSingle();
    return (own.data?.secrets as (QuizSecret | null)[] | undefined) ?? null;
  }

  /**
   * Turnier nach dem Quiz (erstes Turnier ab Quizbeginn bis zum nächsten Quiz, nur wenn
   * abgeschlossen). Sieger sind alle mit den meisten Punkten (Wunsch des Users, 14.12.2026), nicht
   * nur der Erste nach Tiebreakern.
   */
  private async loadTournament(
    after: string,
  ): Promise<{ id: string; winners: string[]; points: number } | null> {
    const groupId = this.groups.groupId();
    if (!groupId) return null;
    await this.tournaments.loadTournamentHistory(groupId);
    const next = this.quizService
      .archiveList()
      .filter((q) => q.createdAt > after)
      .map((q) => q.createdAt)
      .sort()[0];
    const t = this.tournaments
      .tournamentHistory()
      .filter((x) => x.createdAt >= after && (!next || x.createdAt < next))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (!t || t.status !== 'completed') return null;
    const detail = await this.tournaments.loadTournamentDetail(t.id, t.tableSize);
    const top = Math.max(...detail.standings.map((s) => s.points));
    const winners = detail.standings.filter((s) => s.points === top).map((s) => s.playerName);
    return winners.length ? { id: t.id, winners, points: top } : null;
  }

  /** Das Turnier in der Turnier-Historie des Statistik-Tabs öffnen. */
  openTournament(id: string): void {
    this.tournaments.pendingHistoryTournamentId.set(id);
    this.quizService.closeArchive();
  }

  // --- Jahresrangliste (aus den Partien, wie die Siegerehrung) ---

  readonly standings = computed(() => {
    const year = this.data()?.quiz.year;
    return year === undefined
      ? []
      : standingsOf(matchesOfStatYear(this.mtg.history(), year, this.mtg.statYears()));
  });

  readonly standingsPodium = computed<PodiumEntry[]>(() =>
    this.standings()
      .filter((s) => s.qualified)
      .slice(0, 3)
      .map((s) => ({
        key: s.name,
        name: s.name,
        value: `${Math.round(s.winRate)}%`,
        detail: this.i18n.t('quiz.ceremony.record', { wins: s.wins, games: s.games }),
      })),
  );

  // --- Quiz-Ergebnis (dieselbe Rechnung wie in der Show) ---

  /** Mitspieler im Quiz: ohne Quizmaster, nach dem Start nur wer per Handy dabei war. */
  private readonly players = computed(() => {
    const d = this.data();
    if (!d) return [];
    return d.participants
      .filter((p) => p.userId !== d.quiz.createdBy)
      .filter((p) => !d.quiz.locked || !!p.userId)
      .map((p) => p.name);
  });

  readonly ranking = computed(() => {
    const d = this.data();
    if (!d) return [];
    const scores = quizScores(
      this.players(),
      d.answers,
      d.quiz.revealed,
      d.buzzes,
      d.quiz.questions,
    );
    return quizRanking(scores, estimateWinner(d.quiz.questions, d.answers, d.quiz.revealed));
  });

  // --- Anzeige ---

  private readonly tr = (key: string, vars?: Record<string, string | number>) =>
    this.i18n.t(key, vars);

  qText(q: QuizQuestion): string {
    this.i18n.lang();
    return questionText(q, this.tr);
  }

  hintText(h: QuizHint): string {
    this.i18n.lang();
    return questionText(h, this.tr);
  }

  oText(o: QuizOption | string): string {
    this.i18n.lang();
    return optionText(o, this.tr);
  }

  oImage(o: QuizOption | string): string | null {
    return optionImage(o);
  }

  oColors(o: QuizOption | string): string[] | null {
    return optionColors(o);
  }

  roundLabel(q: QuizQuestion): string {
    return this.i18n.t('quiz.round.' + blockOf(q));
  }

  /** Wer bei einer Multiple-Choice-Frage welche Antwort gegeben hat. */
  chosenBy(index: number, choice: number): string[] {
    const players = new Set(this.players());
    return (this.data()?.answers ?? [])
      .filter((a) => a.questionIndex === index && a.choice === choice && players.has(a.participant))
      .map((a) => a.participant)
      .sort((a, b) => a.localeCompare(b));
  }

  /** Buzzes einer Frage in der Reihenfolge, in der gebuzzert wurde. */
  buzzesOf(index: number): { name: string; ok: boolean | null; points: number | null }[] {
    return (this.data()?.buzzes ?? [])
      .filter((b) => b.questionIndex === index && b.verdict !== null)
      .sort((a, b) => a.buzzedAt.localeCompare(b.buzzedAt))
      .map((b) => ({ name: b.participant, ok: b.verdict, points: b.points }));
  }

  /** Tipps der Schätzfrage, nächster zuerst. */
  estimatesOf(index: number): { name: string; value: number }[] {
    const d = this.data();
    if (!d) return [];
    const truth = d.quiz.revealed[index] ?? 0;
    return d.answers
      .filter((a) => a.questionIndex === index)
      .map((a) => ({ name: a.participant, value: a.choice }))
      .sort((a, b) => Math.abs(a.value - truth) - Math.abs(b.value - truth));
  }

  secretOf(index: number): QuizSecret | null {
    return this.data()?.secrets?.[index] ?? null;
  }

  euro(value: number | null | undefined): string {
    return this.quizService.euro(value);
  }

  awardTitle(a: QuizAward): string {
    return a.key ? this.i18n.t(a.key) : (a.text ?? '');
  }

  /** Sieger eines Awards: Statistik-Award direkt, Abstimmung nach Stimmen (Gleichstand: alle). */
  awardWinners(a: QuizAward, index: number): { names: string[]; votes: number | null } {
    if (a.type === 'stat') return { names: a.winner ? [a.winner] : [], votes: null };
    const results = this.data()?.votes.get(index) ?? [];
    const names = voteWinners(results);
    const votes = names.length ? (results.find((r) => r.choice === names[0])?.votes ?? 0) : null;
    return { names, votes };
  }

  private readonly navigationService = inject(NavigationService);

  /** Zurück-Knopf: einen Schritt im Verlauf zurück (NavigationService), sonst schließen. */
  back(): void {
    this.navigationService.back(() => this.close());
  }

  close(): void {
    this.quizService.closeArchive();
  }

  async remove(): Promise<void> {
    const d = this.data();
    if (!d || !this.canDelete()) return;
    const ok = await this.dialog.confirm(
      this.i18n.t('quiz.archive.deleteConfirm', { title: d.quiz.title }),
    );
    if (!ok) return;
    this.busy.set(true);
    try {
      if (!(await this.quizService.removeById(d.quiz.id)))
        await this.dialog.alert(this.i18n.t('quiz.archive.deleteFailed'));
    } finally {
      this.busy.set(false);
    }
  }
}
