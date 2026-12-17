import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { I18nService } from '../i18n.service';
import { MtgService } from '../mtg.service';
import { DeckService } from '../deck.service';
import { ProfileService } from '../profile.service';
import { DialogService } from '../dialog.service';
import { GroupService } from '../group.service';
import { NavigationService } from '../navigation.service';
import { YearQuizService } from '../year-quiz.service';
import { TournamentService } from '../tournament.service';
import {
  QUIZ_DEFAULT_COUNT,
  QUIZ_OPTION_COUNT,
  QuizHint,
  QuizOption,
  QuizQuestion,
  QuizQuestionDraft,
  optionColors,
  optionImage,
  quizMatchesOfYear,
  optionText,
  questionText,
  generateYearQuiz,
  playersOfYear,
  quizYears,
  sinceText,
} from '../year-quiz';
import {
  AWARD_VOTE_PRESETS,
  CardStepItem,
  QuizAward,
  cardSteps,
  generateWhoAmI,
  isBlockEnd,
  orderBlocks,
  voteAwards,
  voteWinners,
} from '../year-quiz-rounds';
import {
  PLANNED_CARDS_2026,
  PLANNED_QUIZ_YEAR,
  QuizPlanData,
  plannedQuestions,
  plannedWhoAmI,
} from '../year-quiz-plan';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import { Podium, PodiumEntry } from '../ui/podium/podium';
import { Icon } from '../ui/icon/icon';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';
import { YearQuizAwards } from '../year-quiz-awards/year-quiz-awards';

interface DraftRow {
  question: QuizQuestionDraft;
  include: boolean;
}

/**
 * Jahresquiz als Spielshow (Wunsch des Users, 28.11. und 04.12.2026): Handy der Spieler und Pult
 * des Quizmasters in einem Bildschirm, entschieden über den Ablauf (`status`) und ob man
 * Quizmaster ist. Der Fernseher ist eine eigene Komponente (year-quiz-screen/), die Abstimmung der
 * Awards ebenfalls (year-quiz-awards/, Reiter "Awards", jederzeit erreichbar).
 * Ablauf: Spieler wählen → Fragen → Lobby → Multiple Choice → Zwischenstand → Wer bin ich →
 * Zwischenstand → Karten-Rätsel → Endergebnis → Pods → Turnier (3 Runden) → Siegerehrung.
 */
@Component({
  selector: 'app-year-quiz-view',
  imports: [
    FormsModule,
    DecimalPipe,
    InfoToggle,
    Podium,
    Icon,
    CardThumb,
    ManaSymbol,
    YearQuizAwards,
  ],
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
  /** Daten fürs feste Quiz 2026 (year-quiz-plan.ts), geladen beim Erstellen. */
  private planData: QuizPlanData | null = null;
  private readonly profiles = inject(ProfileService);
  private readonly dialog = inject(DialogService);
  private readonly tournaments = inject(TournamentService);
  private readonly navigation = inject(NavigationService);
  readonly groups = inject(GroupService);

  readonly letters = ['A', 'B', 'C', 'D'];
  /** Reiter oben: das Quiz oder die Abstimmung der Awards. */
  readonly tab = signal<'quiz' | 'awards'>('quiz');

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
  readonly questionCount = signal(20);
  readonly countOptions = [10, 15, 20, 25, 30];
  readonly whoamiCount = signal(4);
  readonly artworkCount = signal(5);
  /** Für dieses Jahr stehen Fragen, Personen und Karten fest (year-quiz-plan.ts). */
  readonly planned = computed(() => this.year() === PLANNED_QUIZ_YEAR);
  /** Laufende Auswahl der Karten fürs Karten-Rätsel (Deckkarten laden), danach erst Fragen setzen. */
  readonly loadingCards = signal(false);
  private generation = 0;
  readonly roundCountOptions = [0, 2, 3, 4, 5, 6, 8];
  readonly votePresets = AWARD_VOTE_PRESETS;
  readonly chosenPresets = signal<ReadonlySet<string>>(new Set(AWARD_VOTE_PRESETS));
  readonly customAwards = signal<string[]>([]);
  readonly customAwardText = signal('');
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
    return this.quizService.canCreate() && (!quiz || this.creating());
  });

  // --- Mitmachen ---
  readonly joinName = signal('');
  /** Quizze, in denen die automatische Anmeldung schon versucht wurde (nicht nach Austreten). */
  private readonly autoJoinTried = new Set<string>();
  /** Spielername des eigenen Kontos - dann braucht die Lobby weder Namensliste noch Eingabefeld. */
  readonly myPlayerName = computed(() => this.mtg.myPlayerName());

  constructor() {
    effect(() => {
      if (!this.joinName()) {
        const name = this.mtg.myPlayerName() ?? this.profiles.profile()?.displayName ?? '';
        if (name) untracked(() => this.joinName.set(name));
      }
    });
    effect(() => {
      // Pult: geht ein Buzz ein, hält das Aufdecken an (der Fernseher rechnet mit derselben Uhr)
      const quiz = this.quizService.quiz();
      const pending = this.quizService.pendingBuzz();
      if (this.quizService.isHost() && pending && quiz?.round && !quiz.round.pausedAt) {
        untracked(() => void this.quizService.pauseForBuzz());
      }
    });
    effect(() => {
      // Quizmaster schon in der Lobby mit seinem Spielernamen eintragen: Er steht dann nicht als
      // Mitspieler in der Liste und ist bei Awards und Pods dabei (Rückmeldung des Users,
      // 07.12.2026 - vorher erst beim Start, in der Lobby stand er noch als Teilnehmer)
      const quiz = this.quizService.quiz();
      const name = this.mtg.myPlayerName();
      if (this.quizService.isHost() && quiz && name)
        if (this.quizService.hostName() !== name)
          untracked(() => void this.quizService.ensureHostEntry());
    });
    effect(() => {
      // Mit Konto und verknüpftem Spieler tritt man der Lobby von selbst bei (Wunsch des Users,
      // 14.12.2026: am Abend tippte jemand einen anderen Namen und fehlte danach im Turnier).
      // Wer selbst austritt, wird für dieses Quiz nicht wieder eingetragen.
      const quiz = this.quizService.quiz();
      const name = this.mtg.myPlayerName();
      if (!quiz || !name || quiz.status !== 'lobby' || quiz.locked) return;
      if (this.quizService.isHost() || this.quizService.me()) return;
      if (this.autoJoinTried.has(quiz.id)) return;
      const taken = this.quizService.participants().find((p) => p.name === name);
      if (taken?.userId) return;
      this.autoJoinTried.add(quiz.id);
      untracked(
        () =>
          void this.run(() => (taken ? this.quizService.claim(name) : this.quizService.join(name))),
      );
    });
    effect(() => {
      // Nach dem Quiz: Draft-Turnier suchen (bei jedem Wechsel des Quiz-Stands neu)
      const quiz = this.quizService.quiz();
      if (quiz && (quiz.status === 'pods' || quiz.status === 'ceremony'))
        untracked(() => void this.quizService.loadTournament());
    });
  }

  /** Zurück-Knopf: einen Schritt im Verlauf zurück (NavigationService), sonst schließen. */
  back(): void {
    this.navigation.back(() => this.close());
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

  togglePreset(key: string): void {
    this.chosenPresets.update((set) => {
      const next = new Set(set);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  addCustomAward(): void {
    const text = this.customAwardText().trim();
    if (!text) return;
    this.customAwards.update((list) => [...list, text]);
    this.customAwardText.set('');
  }

  removeCustomAward(index: number): void {
    this.customAwards.update((list) => list.filter((_, i) => i !== index));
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
      this.planData = this.planned()
        ? await this.quizService.planData(this.mtg.history(), this.year())
        : null;
    });
    void this.regenerate();
    this.setupStep.set('questions');
  }

  async regenerate(): Promise<void> {
    const run = ++this.generation;
    const year = this.year();
    const history = this.mtg.history();
    const players = this.groupPlayers().filter((n) => this.selectedPlayers().has(n));
    if (year === PLANNED_QUIZ_YEAR && this.planData) {
      const plan = [
        ...plannedQuestions(history, year, this.planData),
        ...plannedWhoAmI(history, year, this.planData),
      ];
      this.loadingCards.set(true);
      const cards = await this.quizService
        .cardQuestionsFor(PLANNED_CARDS_2026)
        .finally(() => this.loadingCards.set(false));
      if (run !== this.generation) return;
      const custom = this.rows().filter((r) => r.question.kind === 'custom');
      this.rows.set(
        [...plan, ...cards].map((question) => ({ question, include: true })).concat(custom),
      );
      this.title.set(this.i18n.t('quiz.setup.defaultTitle', { year }));
      return;
    }
    const generated = [
      ...generateYearQuiz(
        history,
        year,
        players,
        this.questionCount(),
        Math.random,
        undefined,
        this.deckColors,
      ),
      ...generateWhoAmI(history, year, players, this.whoamiCount(), Math.random, this.deckColors),
    ];
    this.loadingCards.set(true);
    const cards = await this.quizService
      .cardQuestions(history, year, players, this.artworkCount())
      .finally(() => this.loadingCards.set(false));
    if (run !== this.generation) return;
    generated.push(...cards);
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
    const questions = orderBlocks(
      this.rows()
        .filter((r) => r.include)
        .map((r) => r.question),
    );
    if (questions.length === 0 || this.busy()) return;
    this.busy.set(true);
    try {
      const players = this.groupPlayers().filter((n) => this.selectedPlayers().has(n));
      const awards = [
        ...voteAwards(
          this.votePresets.filter((k) => this.chosenPresets().has(k)),
          this.customAwards(),
        ),
      ];
      const ok = await this.quizService.create(
        this.title().trim() || this.i18n.t('quiz.title'),
        questions,
        players,
        awards,
        this.year(),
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

  qSince(q: QuizQuestion | QuizHint | QuizAward): string {
    this.i18n.lang();
    return sinceText(q.vars, this.tr);
  }

  /** Karten-Rätsel: Teile der Karte, die das Pult einzeln freigibt. */
  readonly cardStepList = computed(() => cardSteps(this.currentSecret()?.face));
  readonly cardShown = computed(() => this.quizService.quiz()?.round?.shown ?? []);

  cardStepLabel(st: CardStepItem): string {
    const face = this.currentSecret()?.face;
    switch (st.kind) {
      case 'bullet':
        return `${st.index! + 1}. ${this.i18n.t(face?.bullets?.[st.index!] ?? '')}`;
      case 'text':
        return this.i18n.t('quiz.cardStep.text', { n: st.index! + 1 });
      default:
        return this.i18n.t(`quiz.cardStep.${st.kind}`);
    }
  }

  hintText(h: QuizHint): string {
    this.i18n.lang();
    return questionText(h, this.tr);
  }

  awardTitle(a: QuizAward): string {
    return a.key ? this.i18n.t(a.key) : (a.text ?? '');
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
  readonly current = this.quizService.current;

  readonly isRevealed = computed(() => {
    const quiz = this.quizService.quiz();
    if (!quiz) return false;
    const r = quiz.revealed[quiz.currentIndex];
    return r !== null && r !== undefined;
  });

  hasAnswered(name: string): boolean {
    return this.currentAnswers().some((a) => a.participant === name);
  }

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

  /** Richtige Antwort der aktuellen MC-Frage: aufgedeckt für alle, der Quizmaster kennt sie vorher. */
  readonly currentCorrect = computed(() => {
    const quiz = this.quizService.quiz();
    if (!quiz) return null;
    const r = quiz.revealed[quiz.currentIndex];
    if (r !== null && r !== undefined) return r;
    return null;
  });

  readonly hostSolution = computed(() => {
    const quiz = this.quizService.quiz();
    return quiz ? (this.quizService.solutions()[quiz.currentIndex] ?? null) : null;
  });

  readonly currentSecret = computed(() => {
    const quiz = this.quizService.quiz();
    return quiz ? (this.quizService.secrets()[quiz.currentIndex] ?? null) : null;
  });

  /** Wer bei dieser Buzzer-Frage richtig lag. */
  readonly buzzWinner = computed(
    () => this.quizService.currentBuzzes().find((b) => b.verdict === true) ?? null,
  );

  readonly myBuzz = computed(() => {
    const me = this.quizService.me();
    return me
      ? (this.quizService.currentBuzzes().find((b) => b.participant === me.name) ?? null)
      : null;
  });

  readonly canBuzz = computed(() => {
    const quiz = this.quizService.quiz();
    return (
      !!quiz?.round &&
      !this.isRevealed() &&
      !this.myBuzz() &&
      !this.quizService.pendingBuzz() &&
      !!this.quizService.me()
    );
  });

  /** Schätzfrage: ich gehöre zu den Punktgleichen und es ist noch nicht aufgelöst. */
  readonly canEstimate = computed(() => {
    const quiz = this.quizService.quiz();
    const me = this.quizService.me();
    const q = quiz?.questions[quiz.currentIndex];
    return !!me && q?.mode === 'estimate' && !this.isRevealed() && !!q.players?.includes(me.name);
  });

  readonly estimateInput = signal('');

  /** Eingabe als ganze Euro, null = keine gültige Zahl. */
  readonly estimateValue = computed(() => {
    const value = Math.round(Number(String(this.estimateInput()).replace(',', '.')));
    return this.estimateInput() !== '' && Number.isFinite(value) && value >= 0 ? value : null;
  });

  sendEstimate(): void {
    const value = this.estimateValue();
    if (value !== null) this.answer(value);
  }

  readonly lastOfBlock = computed(() => {
    const quiz = this.quizService.quiz();
    return !!quiz && isBlockEnd(quiz.questions, quiz.currentIndex);
  });

  /** Nummer der Frage innerhalb ihrer Runde und die Größe der Runde. */
  readonly blockPosition = computed(() => {
    const quiz = this.quizService.quiz();
    if (!quiz) return { n: 0, total: 0 };
    const mode = quiz.questions[quiz.currentIndex]?.mode;
    const same = quiz.questions.map((q, i) => ({ q, i })).filter((x) => x.q.mode === mode);
    return { n: same.findIndex((x) => x.i === quiz.currentIndex) + 1, total: same.length };
  });

  /** Nächste Runde nach dem Zwischenstand (oder null = Endergebnis). */
  readonly nextBlock = computed(() => {
    const quiz = this.quizService.quiz();
    if (!quiz || quiz.currentIndex >= quiz.questions.length) return null;
    return quiz.questions[quiz.currentIndex]?.mode ?? 'mc';
  });

  readonly maxPoints = computed(() =>
    Math.max(1, ...this.quizService.ranking().map((r) => r.points)),
  );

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

  readonly connectedCount = computed(
    () => this.quizService.participants().filter((p) => !!p.userId).length,
  );

  /** Der eigene Spielername steht schon mit einem anderen Handy im Quiz. */
  readonly myNameTaken = computed(() => {
    const name = this.myPlayerName();
    return this.quizService.participants().some((p) => p.name === name && !!p.userId);
  });

  /** Wieder mitmachen nach dem Austreten - mit dem eigenen Spielernamen. */
  joinAsMe(): void {
    const name = this.myPlayerName();
    if (!name) return;
    const listed = this.quizService.participants().some((p) => p.name === name);
    void this.run(() => (listed ? this.quizService.claim(name) : this.quizService.join(name)));
  }

  claim(name: string): void {
    void this.run(() => this.quizService.claim(name));
  }

  join(): void {
    void this.run(() => this.quizService.join(this.joinName()));
  }

  answer(choice: number): void {
    if (this.isRevealed()) return;
    void this.quizService.answer(choice);
  }

  buzz(): void {
    if (!this.canBuzz()) return;
    navigator.vibrate?.(60);
    void this.quizService.buzz();
  }

  async startQuiz(): Promise<void> {
    const open = this.openNames().length;
    if (
      open > 0 &&
      !(await this.dialog.confirm(this.i18n.t('quiz.lobby.startConfirm', { n: open })))
    )
      return;
    await this.run(() => this.quizService.startQuiz());
  }

  toggleScreen(): void {
    const on = !this.quizService.quiz()?.bigScreen;
    if (on) this.navigation.openQuizScreen();
    void this.run(() => this.quizService.setBigScreen(on));
  }

  // --- Pods ---
  readonly canEditPods = computed(() => {
    const quiz = this.quizService.quiz();
    return (
      quiz?.status === 'pods' &&
      !quiz.podsConfirmed &&
      (this.quizService.iAmWinner() || this.quizService.isHost())
    );
  });

  podOf(name: string): number {
    return this.quizService.pods().findIndex((pod) => pod.includes(name));
  }

  setPod(name: string, pod: number): void {
    const current = this.quizService.pods().map((p) => p.filter((n) => n !== name));
    while (current.length < 2) current.push([]);
    current[pod].push(name);
    // Reihenfolge innerhalb des Pods = Quiz-Rangliste, der Quizmaster am Ende
    const order = this.quizService.podNames();
    const sorted = current.map((p) => [...p].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    void this.quizService.setPods(sorted);
  }

  /**
   * Warum sich die Pods (noch) nicht bestätigen lassen, als Übersetzungs-Schlüssel - null = geht.
   * Früher verlangte das mindestens zwei Spieler je Pod, mit zwei Leuten ließ sich gar nichts
   * bestätigen (Rückmeldung des Users, 04.12.2026). Ein Pod mit nur einem Spieler bekommt in
   * Runde 1 keine eigenen Tische, dann lost das Turnier alle zusammen aus.
   */
  readonly podsProblem = computed((): string | null => {
    const pods = this.quizService.pods();
    const assigned = new Set(pods.flat());
    if (this.quizService.podNames().some((n) => !assigned.has(n)))
      return 'quiz.pods.problem.unassigned';
    const sizes = pods.map((p) => p.length);
    if (Math.max(...sizes) - Math.min(...sizes) > 1) return 'quiz.pods.problem.uneven';
    if (this.tournamentPlayers().length < 2) return 'quiz.pods.problem.players';
    return null;
  });

  /**
   * Pod-Namen, die kein Spieler der Gruppe sind - die kann das Turnier nicht aufnehmen. Am Abend
   * des 13.12.2026 fehlte so jemand still im Turnier (im Quiz frei getippter Name).
   */
  readonly notInTournament = computed(() => {
    const known = new Set(this.mtg.allPlayers());
    return this.quizService
      .pods()
      .flat()
      .filter((n) => !known.has(n));
  });

  /** Pod-Spieler, die Spieler der Gruppe sind - nur die kann ein Turnier aufnehmen. */
  readonly tournamentPlayers = computed(() => {
    const known = new Set(this.mtg.allPlayers());
    return this.quizService
      .pods()
      .flat()
      .filter((n) => known.has(n));
  });

  /** Pods bestätigen und das Draft-Turnier anlegen: klassische Regeln, 3 Runden, ohne Zeitlimit. */
  async confirmPods(): Promise<void> {
    const groupId = this.groups.groupId();
    if (!groupId || this.podsProblem()) return;
    await this.run(async () => {
      if (!this.quizService.quiz()?.pods) await this.quizService.setPods(this.quizService.pods());
      const id = await this.tournaments.createTournament(
        groupId,
        this.i18n.t('quiz.tournament.name', { year: this.quizService.quizYear() }),
        'Draft',
        'Commander',
        4,
        'manual',
        3,
        this.tournamentPlayers(),
        null,
        null,
        true,
        true,
      );
      if (!id) {
        this.quizService.error.set(this.i18n.t('quiz.tournament.failed'));
        return;
      }
      // Draft nach dem Quiz: ohne Zeitlimit (Wunsch des Users), Runde 1 nach den Pods
      await this.tournaments.removeTimeLimit(id);
      // Der Quizsieger (bei Gleichstand alle Ersten) sitzt in Runde 1 am reinen Tisch seines Pods
      const ranking = this.quizService.ranking();
      const leads = ranking.filter((r) => r.place === 1).map((r) => r.name);
      this.tournaments.setRound1Pods(id, this.quizService.pods(), leads);
      await this.quizService.confirmPods(true);
      await this.quizService.loadTournament();
    });
  }

  openTournament(): void {
    this.quizService.closeView();
    this.tournaments.openPanel();
  }

  /** Turnier vorzeitig beenden, wenn die Zeit knapp wird. */
  async endTournament(): Promise<void> {
    const t = this.quizService.tournament();
    if (!t || !(await this.dialog.confirm(this.i18n.t('quiz.tournament.endConfirm')))) return;
    await this.run(async () => {
      // Das Turnier ist das neueste der Gruppe und damit das aktive des TournamentService
      if (!(await this.tournaments.endTournament(t.id)))
        this.quizService.error.set(this.i18n.t('quiz.tournament.endFailed'));
      await this.quizService.loadTournament();
    });
  }

  async startCeremony(): Promise<void> {
    const t = this.quizService.tournament();
    if (
      t?.status !== 'completed' &&
      !(await this.dialog.confirm(this.i18n.t('quiz.ceremony.earlyConfirm')))
    )
      return;
    await this.run(() => this.quizService.startCeremony());
  }

  // --- Siegerehrung ---
  /** Was die Siegerehrung gerade zeigt. */
  readonly ceremony = computed(() => {
    const quiz = this.quizService.quiz();
    if (!quiz || quiz.status !== 'ceremony') return null;
    const phase = this.quizService.ceremonyPhase(quiz.ceremonyStep);
    if (phase.kind === 'award') {
      const { index, revealed } = phase;
      const award = quiz.awards[index];
      const winners =
        award.type === 'stat'
          ? award.winner
            ? [award.winner]
            : []
          : voteWinners(this.quizService.voteResults().get(index) ?? []);
      const votes =
        award.type === 'vote'
          ? Math.max(0, ...(this.quizService.voteResults().get(index) ?? []).map((r) => r.votes))
          : 0;
      return { kind: 'award' as const, award, index, revealed, winners, votes };
    }
    if (phase.kind === 'compare') return { kind: 'compare' as const, sub: phase.sub };
    if (phase.kind === 'player') {
      const players = this.quizService.yearCompare().players;
      return {
        kind: 'player' as const,
        sub: phase.sub,
        entry: players[phase.index],
        shown: players.slice(0, phase.index + 1),
      };
    }
    return { kind: phase.kind };
  });

  readonly podium = computed<PodiumEntry[]>(() =>
    this.quizService
      .ranking()
      .slice(0, 3)
      .map((r) => ({
        key: r.name,
        name: r.name,
        value: String(r.points),
        detail: this.i18n.t('quiz.result.points', { n: r.points }),
      })),
  );

  readonly standingsPodium = computed<PodiumEntry[]>(() =>
    this.quizService
      .standings()
      .filter((s) => s.qualified)
      .slice(0, 3)
      .map((s) => ({
        key: s.name,
        name: s.name,
        value: `${Math.round(s.winRate)}%`,
        detail: this.i18n.t('quiz.ceremony.record', { wins: s.wins, games: s.games }),
      })),
  );

  async remove(): Promise<void> {
    if (!(await this.dialog.confirm(this.i18n.t('quiz.result.deleteConfirm')))) return;
    await this.run(() => this.quizService.remove());
  }

  /** Ende der Siegerehrung: Quiz abschließen, danach steht es nur noch unter „Frühere Quizze“. */
  async finish(): Promise<void> {
    if (!(await this.dialog.confirm(this.i18n.t('quiz.finishConfirm')))) return;
    await this.run(() => this.quizService.finish());
  }

  async restart(): Promise<void> {
    if (!(await this.dialog.confirm(this.i18n.t('quiz.restartConfirm')))) return;
    await this.run(() => this.quizService.restart());
  }

  newQuiz(): void {
    if (!this.quizService.canCreate()) return;
    this.creating.set(true);
    this.setupStep.set('players');
  }

  readonly QUIZ_DEFAULT_COUNT = QUIZ_DEFAULT_COUNT;
}
