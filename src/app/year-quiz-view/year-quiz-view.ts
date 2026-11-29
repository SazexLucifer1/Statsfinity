import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { I18nService } from '../i18n.service';
import { MtgService } from '../mtg.service';
import { DeckService } from '../deck.service';
import { ProfileService } from '../profile.service';
import { DialogService } from '../dialog.service';
import { GroupService } from '../group.service';
import { YearQuizService } from '../year-quiz.service';
import { TournamentService } from '../tournament.service';
import { Tournament } from '../tournament.models';
import {
  QUIZ_DEFAULT_COUNT,
  QUIZ_OPTION_COUNT,
  QuizOption,
  QuizQuestion,
  QuizQuestionDraft,
  optionColors,
  optionImage,
  quizMatchesOfYear,
  optionText,
  questionText,
  draftPods,
  generateYearQuiz,
  playersOfYear,
  quizRanking,
  quizScores,
  quizYears,
  yearStandings,
} from '../year-quiz';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import { Podium, PodiumEntry } from '../ui/podium/podium';
import { Icon } from '../ui/icon/icon';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';

interface DraftRow {
  question: QuizQuestionDraft;
  include: boolean;
}

/**
 * Jahresquiz als eigene Seite (Wunsch des Users, 28.11.2026). Ein Bildschirm für alle Rollen,
 * entschieden über den Ablauf (`status`) und ob man Quizmaster ist:
 * Spieler wählen → Fragen erstellen → Lobby → Frage/Auflösung je Frage → Prüfen (nur Quizmaster)
 * → Ergebnis + Draft-Pods → Draft-Turnier (normales Turnier der App, zählt in die Statistik)
 * → Siegerehrung: erst Turniersieger, dann Jahresrangliste.
 */
@Component({
  selector: 'app-year-quiz-view',
  imports: [FormsModule, DecimalPipe, InfoToggle, Podium, Icon, CardThumb, ManaSymbol],
  templateUrl: './year-quiz-view.html',
  styleUrl: './year-quiz-view.scss',
})
export class YearQuizView {
  readonly i18n = inject(I18nService);
  readonly quizService = inject(YearQuizService);
  private readonly mtg = inject(MtgService);
  private readonly decks = inject(DeckService);
  /** Farbidentität je Deck-ID für die Farbfragen, geladen beim Erstellen. */
  private deckColors: ReadonlyMap<string, readonly string[]> = new Map();
  private readonly profiles = inject(ProfileService);
  private readonly dialog = inject(DialogService);
  readonly tournaments = inject(TournamentService);
  readonly groups = inject(GroupService);

  readonly letters = ['A', 'B', 'C', 'D'];

  // --- Erstellen ---
  readonly years = computed(() => {
    const list = quizYears(this.mtg.history());
    const now = new Date().getFullYear();
    return list.includes(now) ? list : [now, ...list];
  });
  readonly year = signal(new Date().getFullYear());
  readonly title = signal('');
  /** Erst Spieler wählen, dann Fragen. */
  readonly setupStep = signal<'players' | 'questions'>('players');
  readonly selectedPlayers = signal<ReadonlySet<string>>(new Set());
  readonly questionCount = signal(QUIZ_DEFAULT_COUNT);
  readonly countOptions = [10, 15, 20, 25, 30];
  /** Alle Spieler der Gruppe, wer im gewählten Jahr gespielt hat zuerst. */
  readonly groupPlayers = computed(() => {
    const active = playersOfYear(this.mtg.history(), this.year());
    const rest = this.mtg
      .allPlayers()
      .filter((n) => !active.includes(n))
      .sort((a, b) => a.localeCompare(b));
    return [...active.filter((n) => this.mtg.allPlayers().includes(n)), ...rest];
  });
  readonly rows = signal<DraftRow[]>([]);
  /** true = Quizmaster will trotz vorhandenem Quiz ein neues anlegen. */
  readonly creating = signal(false);
  readonly busy = signal(false);

  readonly customText = signal('');
  readonly customOptions = signal<string[]>(['', '', '', '']);
  readonly customCorrect = signal(0);

  readonly selectedCount = computed(() => this.rows().filter((r) => r.include).length);

  readonly showSetup = computed(() => {
    const quiz = this.quizService.quiz();
    return !quiz || this.creating();
  });

  // --- Mitmachen ---
  readonly joinName = signal('');
  readonly offlineName = signal('');

  // --- Ergebnis ---

  constructor() {
    effect(() => {
      // Quizsieger: Pod-Auswahl öffnet sich von selbst, sobald die Rangliste ganz steht
      if (this.iAmWinner() && !this.quizService.quiz()?.pods && !this.podEditorDismissed) {
        untracked(() => {
          if (!this.podEditorOpen()) this.openPodEditor();
        });
      }
    });
    effect(() => {
      // Nach dem Quiz: Draft-Turnier suchen (bei jedem Wechsel des Quiz-Stands neu)
      const quiz = this.quizService.quiz();
      if (quiz?.status === 'finished') untracked(() => void this.loadTournament());
    });
    effect(() => {
      if (!this.joinName()) {
        const name = this.mtg.myPlayerName() ?? this.profiles.profile()?.displayName ?? '';
        if (name) untracked(() => this.joinName.set(name));
      }
    });
  }

  close(): void {
    this.quizService.closeView();
  }

  togglePlayer(name: string): void {
    this.selectedPlayers.update((set) => {
      const next = new Set(set);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  selectYearPlayers(): void {
    this.selectedPlayers.set(new Set(playersOfYear(this.mtg.history(), this.year())));
  }

  selectNone(): void {
    this.selectedPlayers.set(new Set());
  }

  async toQuestions(): Promise<void> {
    await this.run(async () => {
      const ids = [
        ...new Set(
          quizMatchesOfYear(this.mtg.history(), this.year()).flatMap((m) =>
            m.players.map((p) => p.deckId).filter((id): id is string => !!id),
          ),
        ),
      ];
      this.deckColors = await this.decks.getColorIdentities(ids);
    });
    this.regenerate();
    this.setupStep.set('questions');
  }

  regenerate(): void {
    const year = this.year();
    const players = this.groupPlayers().filter((n) => this.selectedPlayers().has(n));
    const generated = generateYearQuiz(
      this.mtg.history(),
      year,
      players,
      this.questionCount(),
      Math.random,
      undefined,
      this.deckColors,
    );
    const custom = this.rows().filter((r) => r.question.kind === 'custom');
    this.rows.set([...generated.map((question) => ({ question, include: true })), ...custom]);
    this.title.set(this.i18n.t('quiz.setup.defaultTitle', { year }));
  }

  toggleRow(index: number): void {
    this.rows.update((list) =>
      list.map((r, i) => (i === index ? { ...r, include: !r.include } : r)),
    );
  }

  removeRow(index: number): void {
    this.rows.update((list) => list.filter((_, i) => i !== index));
  }

  setCustomOption(index: number, value: string): void {
    this.customOptions.update((list) => list.map((o, i) => (i === index ? value : o)));
  }

  readonly customValid = computed(() => {
    const options = this.customOptions();
    const filled = options.filter((o) => o.trim()).length;
    return !!this.customText().trim() && filled >= 2 && !!options[this.customCorrect()]?.trim();
  });

  addCustom(): void {
    if (!this.customValid()) return;
    const all = this.customOptions().map((o) => o.trim());
    const correctText = all[this.customCorrect()];
    const options = all.filter((o) => o);
    this.rows.update((list) => [
      ...list,
      {
        include: true,
        question: {
          kind: 'custom',
          text: this.customText().trim(),
          options: options.map((label) => ({ label })),
          correct: options.indexOf(correctText),
        },
      },
    ]);
    this.customText.set('');
    this.customOptions.set(Array.from({ length: QUIZ_OPTION_COUNT }, () => ''));
    this.customCorrect.set(0);
  }

  async create(): Promise<void> {
    const questions = this.rows()
      .filter((r) => r.include)
      .map((r) => r.question);
    if (questions.length === 0 || this.busy()) return;
    this.busy.set(true);
    try {
      const players = this.groupPlayers().filter((n) => this.selectedPlayers().has(n));
      const ok = await this.quizService.create(
        this.title().trim() || this.i18n.t('quiz.title'),
        questions,
        players,
      );
      if (ok) {
        this.creating.set(false);
        this.setupStep.set('players');
      }
    } finally {
      this.busy.set(false);
    }
  }

  // --- Anzeige: Fragen sind Schlüssel, übersetzt wird erst hier (in der eingestellten Sprache) ---
  private readonly tr = (key: string, vars?: Record<string, string | number>) =>
    this.i18n.t(key, vars);

  qText(q: QuizQuestion): string {
    this.i18n.lang();
    return questionText(q, this.tr);
  }

  oText(o: QuizOption | string | undefined): string {
    return o === undefined ? '' : optionText(o, this.tr);
  }

  oImage(o: QuizOption | string): string | null {
    return optionImage(o);
  }

  oColors(o: QuizOption | string): string[] | null {
    return optionColors(o);
  }

  hasImages(q: QuizQuestion): boolean {
    return q.options.some((o) => !!optionImage(o));
  }

  // --- Ablauf ---
  readonly current = computed(() => {
    const quiz = this.quizService.quiz();
    return quiz ? (quiz.questions[quiz.currentIndex] ?? null) : null;
  });

  readonly currentAnswers = computed(() => {
    const quiz = this.quizService.quiz();
    if (!quiz) return [];
    return this.quizService.answers().filter((a) => a.questionIndex === quiz.currentIndex);
  });

  readonly myChoice = computed(() => {
    const me = this.quizService.me();
    if (!me) return null;
    return this.currentAnswers().find((a) => a.participant === me.name)?.choice ?? null;
  });

  /** Richtige Antwort der aktuellen Frage - erst in der Auflösung, für alle gleich. */
  readonly currentCorrect = computed(() => {
    const quiz = this.quizService.quiz();
    if (!quiz || quiz.status !== 'reveal') return null;
    return (
      quiz.revealed[quiz.currentIndex] ?? this.quizService.solutions()[quiz.currentIndex] ?? null
    );
  });

  /** Auflösung: wer richtig lag (links) und wer falsch bzw. gar nicht (rechts, mit seiner Antwort). */
  readonly verdicts = computed(() => {
    const correct = this.currentCorrect();
    const right: string[] = [];
    const wrong: { name: string; choice: number | null }[] = [];
    if (correct === null) return { right, wrong };
    for (const p of this.quizService.participants()) {
      const choice = this.currentAnswers().find((a) => a.participant === p.name)?.choice ?? null;
      if (choice === correct) right.push(p.name);
      else wrong.push({ name: p.name, choice });
    }
    return { right, wrong };
  });

  async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await action();
    } finally {
      this.busy.set(false);
    }
  }

  /** Namen der Teilnehmer, die noch niemand per Handy übernommen hat. */
  readonly openNames = computed(() =>
    this.quizService
      .participants()
      .filter((p) => !p.userId)
      .map((p) => p.name),
  );

  claim(name: string): void {
    void this.run(() => this.quizService.claim(name));
  }

  join(): void {
    void this.run(() => this.quizService.join(this.joinName()));
  }

  addOffline(): void {
    const name = this.offlineName();
    this.offlineName.set('');
    void this.run(() => this.quizService.addParticipant(name));
  }

  answer(choice: number): void {
    void this.quizService.answer(choice);
  }

  // --- Prüfen ---
  answerOf(participant: string, questionIndex: number): number | null {
    return (
      this.quizService
        .answers()
        .find((a) => a.participant === participant && a.questionIndex === questionIndex)?.choice ??
      null
    );
  }

  setReviewAnswer(participant: string, questionIndex: number, value: string): void {
    void this.quizService.setAnswer(
      participant,
      questionIndex,
      value === '' ? null : Number(value),
    );
  }

  /** Lösungen für die Punkte: Quizmaster kennt alle, sonst nur die aufgedeckten. */
  private readonly knownSolutions = computed(() => {
    const quiz = this.quizService.quiz();
    if (!quiz) return [];
    return this.quizService.isHost()
      ? quiz.questions.map((_, i) => this.quizService.solutions()[i] ?? null)
      : quiz.revealed;
  });

  readonly scores = computed(() =>
    quizScores(
      this.quizService.participants().map((p) => p.name),
      this.quizService.answers(),
      this.knownSolutions(),
    ),
  );

  readonly ranking = computed(() => quizRanking(this.scores()));

  // --- Rangliste Platz für Platz (von unten), der Quizmaster gibt frei ---
  /** Wie viele Plätze von unten schon freigegeben sind. */
  readonly revealedCount = computed(() => {
    const quiz = this.quizService.quiz();
    return quiz?.status === 'finished' ? Math.min(quiz.currentIndex, this.ranking().length) : 0;
  });

  /** Freigegebene Plätze, bester oben. */
  readonly revealedRanking = computed(() => {
    const list = this.ranking();
    return list.slice(list.length - this.revealedCount());
  });

  /** Platzhalter für die noch verdeckten Plätze. */
  readonly hiddenSlots = computed(() =>
    Array.from({ length: this.ranking().length - this.revealedCount() }, (_, i) => i),
  );

  /** Wer als Nächstes freigegeben wird (nur der Quizmaster sieht den Namen vorher). */
  readonly nextToReveal = computed(() => {
    const list = this.ranking();
    return list[list.length - this.revealedCount() - 1] ?? null;
  });

  readonly allRevealed = computed(
    () => this.ranking().length > 0 && this.revealedCount() >= this.ranking().length,
  );

  /** Ich habe das Quiz gewonnen (bei Gleichstand alle Ersten). */
  readonly iAmWinner = computed(() => {
    const me = this.quizService.me();
    const top = this.ranking()[0];
    return !!me && !!top && this.allRevealed() && (this.scores().get(me.name) ?? -1) === top.points;
  });

  readonly canSetPods = computed(
    () => this.allRevealed() && (this.iAmWinner() || this.quizService.isHost()),
  );

  // --- Pods festlegen (Quizsieger) ---
  readonly podEditorOpen = signal(false);
  private podEditorDismissed = false;
  /** Name -> Pod (0/1) */
  readonly podDraft = signal<ReadonlyMap<string, number>>(new Map());

  readonly podLists = computed(() => {
    const lists: string[][] = [[], []];
    for (const r of this.ranking()) {
      const pod = this.podDraft().get(r.name);
      if (pod !== undefined) lists[pod].push(r.name);
    }
    return lists;
  });

  readonly podsValid = computed(() => {
    const [a, b] = this.podLists();
    return a.length + b.length === this.ranking().length && Math.abs(a.length - b.length) <= 1;
  });

  openPodEditor(): void {
    const quiz = this.quizService.quiz();
    const start =
      quiz?.pods ??
      draftPods(
        this.ranking().map((r) => r.name),
        2,
      );
    const map = new Map<string, number>();
    start.forEach((pod, i) => pod.forEach((name) => map.set(name, Math.min(i, 1))));
    this.podDraft.set(map);
    this.podEditorOpen.set(true);
  }

  closePodEditor(): void {
    this.podEditorDismissed = true;
    this.podEditorOpen.set(false);
  }

  setPod(name: string, pod: number): void {
    this.podDraft.update((m) => new Map(m).set(name, pod));
  }

  async savePods(): Promise<void> {
    if (!this.podsValid()) return;
    await this.run(async () => {
      if (await this.quizService.setPods(this.podLists())) this.podEditorOpen.set(false);
    });
  }

  readonly podium = computed<PodiumEntry[]>(() => {
    const total = this.quizService.quiz()?.questions.length ?? 0;
    return this.ranking()
      .slice(0, 3)
      .map((r) => ({
        key: r.name,
        name: r.name,
        value: String(r.points),
        detail: this.i18n.t('quiz.result.pointsDetail', { n: r.points, total }),
      }));
  });

  /** Festgelegte Pods, sonst der Vorschlag aus der Rangliste (Schlangenmuster). */
  readonly pods = computed(
    () =>
      this.quizService.quiz()?.pods ??
      draftPods(
        this.ranking().map((r) => r.name),
        2,
      ),
  );

  async remove(): Promise<void> {
    if (!(await this.dialog.confirm(this.i18n.t('quiz.result.deleteConfirm')))) return;
    await this.run(() => this.quizService.remove());
  }

  async restart(): Promise<void> {
    if (!(await this.dialog.confirm(this.i18n.t('quiz.restartConfirm')))) return;
    this.ceremonyStep.set(0);
    this.podEditorDismissed = false;
    await this.run(() => this.quizService.restart());
  }

  newQuiz(): void {
    this.creating.set(true);
    this.setupStep.set('players');
  }

  // --- Draft-Turnier und Siegerehrung ---
  /** Das erste Turnier der Gruppe, das nach diesem Quiz angelegt wurde. */
  readonly tournament = signal<Tournament | null>(null);
  readonly tournamentWinner = signal<{ name: string; points: number; wins: number } | null>(null);
  /** 0 = noch nichts enthüllt, 1 = Turniersieger, 2 = auch die Jahresrangliste. */
  readonly ceremonyStep = signal(0);
  /**
   * "Fertig" gedrückt: Siegerehrung zeigen, obwohl das Turnier noch läuft - beendet wird es erst
   * ganz am Schluss mit "Turnier beenden" (Wunsch des Users, 29.11.2026). Nur auf diesem Gerät.
   */
  readonly finishing = signal(false);

  /** Das Quiz-Turnier, solange es läuft, mit den Live-Daten des Turnier-Service. */
  readonly liveTournament = computed(() => {
    const active = this.tournaments.activeTournament();
    const t = this.tournament();
    return active && t && active.id === t.id && active.status === 'active' ? active : null;
  });

  /** Runde fertig gespielt und ich bin Organisator: jetzt "Noch eine Runde" oder "Fertig". */
  readonly roundDone = computed(
    () =>
      !!this.liveTournament() &&
      this.tournaments.isOrganizer() &&
      this.tournaments.canAdvanceRound(),
  );

  readonly showCeremony = computed(
    () =>
      this.tournament()?.status === 'completed' || (this.finishing() && !!this.liveTournament()),
  );

  /** Sieger: beim abgeschlossenen Turnier aus dem Endstand, sonst aus der Live-Tabelle. */
  readonly ceremonyWinner = computed(() => {
    if (this.tournament()?.status === 'completed') return this.tournamentWinner();
    const top = this.tournaments.standings()[0];
    return top ? { name: top.playerName, points: top.points, wins: top.wins } : null;
  });

  /** Sieht noch jemand seine Statistik nicht? Dann bietet die Siegerehrung die Freigabe an. */
  readonly statsLocked = computed(() => {
    const vis = this.mtg.statVisibility();
    return [...vis.values()].some((modes) => [...modes.values()].some((v) => v === false));
  });

  readonly canUnlockStats = computed(() => this.groups.hasPermission('stats.visibility'));

  async extraRound(): Promise<void> {
    const t = this.liveTournament();
    if (!t) return;
    await this.run(async () => {
      if (!(await this.tournaments.addExtraRound(t.id))) {
        this.quizService.error.set(this.i18n.t('quiz.tournament.extraRoundFailed'));
        return;
      }
      this.openTournament();
    });
  }

  async finish(): Promise<void> {
    await this.mtg.refreshHistory();
    this.ceremonyStep.set(0);
    this.finishing.set(true);
  }

  /** Ganz am Schluss: Turnier abschließen und allen die Statistik freigeben. */
  async endAll(): Promise<void> {
    if (!(await this.dialog.confirm(this.i18n.t('quiz.ceremony.endConfirm')))) return;
    await this.run(async () => {
      const t = this.liveTournament();
      if (t && !(await this.tournaments.endTournament(t.id))) {
        this.quizService.error.set(this.i18n.t('quiz.ceremony.endFailed'));
        return;
      }
      await this.unlockStats();
      await this.loadTournament();
    });
  }

  /** Statistik aller Spieler der Gruppe in allen Modi sichtbar machen. */
  async unlockStats(): Promise<void> {
    if (!this.canUnlockStats()) return;
    const results = await Promise.all(
      this.mtg.allPlayers().map((name) => this.mtg.setStatVisibilityForAllModes(name, true)),
    );
    if (results.some((ok) => !ok))
      this.quizService.error.set(this.i18n.t('quiz.ceremony.unlockFailed'));
  }

  async loadTournament(): Promise<void> {
    const groupId = this.groups.groupId();
    const quiz = this.quizService.quiz();
    if (!groupId || !quiz) return;
    await this.tournaments.loadTournamentHistory(groupId);
    const after = this.tournaments
      .tournamentHistory()
      .filter((t) => t.createdAt >= quiz.createdAt)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    this.tournament.set(after ?? null);
    if (after?.status === 'completed') {
      const detail = await this.tournaments.loadTournamentDetail(after.id, after.tableSize);
      const top = detail.standings[0];
      this.tournamentWinner.set(
        top ? { name: top.playerName, points: top.points, wins: top.wins } : null,
      );
    } else {
      this.tournamentWinner.set(null);
    }
  }

  /** Quiz-Teilnehmer, die Spieler der Gruppe sind - nur die kann ein Turnier aufnehmen. */
  readonly tournamentPlayers = computed(() => {
    const known = new Set(this.mtg.allPlayers());
    return this.ranking()
      .map((r) => r.name)
      .filter((n) => known.has(n));
  });

  async createTournament(): Promise<void> {
    const groupId = this.groups.groupId();
    if (!groupId) return;
    await this.run(async () => {
      const id = await this.tournaments.createTournament(
        groupId,
        this.i18n.t('quiz.tournament.name', { year: this.year() }),
        'Draft',
        'Commander',
        4,
        'auto',
        null,
        this.tournamentPlayers(),
        null,
        null,
        true,
      );
      if (id) {
        // Draft nach dem Quiz: ohne Zeitlimit (Wunsch des Users)
        await this.tournaments.removeTimeLimit(id);
        this.openTournament();
      } else this.quizService.error.set(this.i18n.t('quiz.tournament.failed'));
    });
  }

  openTournament(): void {
    this.quizService.closeView();
    this.tournaments.openPanel();
  }

  /** Jahr des Quiz: aus dem Titel nicht ablesbar, deshalb das Jahr der Quiz-Erstellung. */
  readonly quizYear = computed(() => {
    const quiz = this.quizService.quiz();
    if (!quiz) return this.year();
    const created = new Date(quiz.createdAt);
    // Im Januar angelegt = Rückblick aufs Vorjahr
    return created.getMonth() === 0 ? created.getFullYear() - 1 : created.getFullYear();
  });

  readonly standings = computed(() => yearStandings(this.mtg.history(), this.quizYear()));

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
}
