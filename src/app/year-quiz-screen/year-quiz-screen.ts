import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { I18nService } from '../i18n.service';
import { AuthService } from '../auth.service';
import { YearQuizService, artCrop } from '../year-quiz.service';
import { CardImageLookupService } from '../card-image-lookup.service';
import {
  QuizHint,
  QuizOption,
  QuizQuestion,
  hintExtras,
  optionColors,
  optionImage,
  optionText,
  questionText,
  sinceText,
} from '../year-quiz';
import { QuizAward, cardSteps, shownCardSteps, voteWinners } from '../year-quiz-rounds';
import { YearQuizCard } from '../year-quiz-card/year-quiz-card';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';
import { CardThumb } from '../ui/card-thumb/card-thumb';
import { Icon } from '../ui/icon/icon';
import { QuizMusic, QuizSound, QuizSting } from '../year-quiz-sound';

/**
 * Fernseher des Jahresquiz (Wunsch des Users, 04.12.2026): eigenes Fenster (`?quizscreen`), das
 * der Quizmaster vom Pult aus öffnet und auf den Fernseher zieht. Läuft mit dem Konto des
 * Quizmasters und kennt deshalb Hinweise und Karten, zeigt aber nur, was gerade dran ist.
 * Gesteuert wird ausschließlich am Pult (year-quiz-view/) - hier gibt es keinen Knopf außer
 * "Vollbild & Ton" (Browser spielen Töne erst nach einem Klick im Fenster) und dem Lautsprecher.
 * Musik und Töne erzeugt year-quiz-sound.ts.
 */
@Component({
  selector: 'app-year-quiz-screen',
  imports: [DecimalPipe, ManaSymbol, Icon, YearQuizCard, CardThumb],
  templateUrl: './year-quiz-screen.html',
  styleUrl: './year-quiz-screen.scss',
})
export class YearQuizScreen implements OnInit, OnDestroy {
  readonly i18n = inject(I18nService);
  readonly auth = inject(AuthService);
  readonly quizService = inject(YearQuizService);
  private readonly images = inject(CardImageLookupService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /**
   * Neuer "Wer bin ich"-Hinweis mit Karten oder Farben (Wunsch des Users, 09.12.2026): erst groß
   * über den ganzen Fernseher, dann fliegen sie klein an ihren Platz neben dem Hinweis.
   */
  readonly spotlight = signal<{ index: number; colors: string[][]; cards: string[] } | null>(null);
  readonly spotFlying = signal(false);
  private spotTimer: ReturnType<typeof setTimeout> | null = null;

  readonly letters = ['A', 'B', 'C', 'D'];
  readonly started = signal(false);
  private readonly audio = new QuizSound();
  readonly muted = signal(this.audio.muted);
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Uhr fürs Aufdecken, tickt nur während eine Karten-Frage läuft. */
  readonly now = signal(Date.now());

  readonly quiz = this.quizService.quiz;
  readonly current = this.quizService.current;

  readonly secret = computed(() => {
    const q = this.quiz();
    return q ? (this.quizService.secrets()[q.currentIndex] ?? null) : null;
  });

  readonly revealed = computed(() => {
    const q = this.quiz();
    const r = q?.revealed[q.currentIndex];
    return r !== null && r !== undefined;
  });

  readonly correct = computed(() => {
    const q = this.quiz();
    return q ? (q.revealed[q.currentIndex] ?? null) : null;
  });

  readonly answeredNames = computed(() => {
    const q = this.quiz();
    if (!q) return new Set<string>();
    return new Set(
      this.quizService
        .answers()
        .filter((a) => a.questionIndex === q.currentIndex)
        .map((a) => a.participant),
    );
  });

  /** Je Antwort, wer sie gewählt hat - erst nach dem Auflösen gezeigt. */
  choosers(option: number): string[] {
    const q = this.quiz();
    if (!q) return [];
    return this.quizService
      .answers()
      .filter((a) => a.questionIndex === q.currentIndex && a.choice === option)
      .map((a) => a.participant);
  }

  readonly winnerBuzz = computed(
    () => this.quizService.currentBuzzes().find((b) => b.verdict === true) ?? null,
  );

  /** Karten-Rätsel: Zahl der Schritte und wie viele aufgedeckt sind. */
  readonly cardTotal = computed(() => cardSteps(this.secret()?.face).length);
  readonly shownSteps = computed(() =>
    this.revealed()
      ? Array.from({ length: this.cardTotal() }, (_, i) => i)
      : shownCardSteps(this.quiz()?.round, this.now(), this.cardTotal()),
  );
  readonly step = computed(() => this.shownSteps().length);

  readonly blockPosition = computed(() => {
    const quiz = this.quiz();
    if (!quiz) return { n: 0, total: 0 };
    const mode = quiz.questions[quiz.currentIndex]?.mode;
    const same = quiz.questions.map((q, i) => ({ q, i })).filter((x) => x.q.mode === mode);
    return { n: same.findIndex((x) => x.i === quiz.currentIndex) + 1, total: same.length };
  });

  readonly nextBlock = computed(() => {
    const quiz = this.quiz();
    if (!quiz || quiz.currentIndex >= quiz.questions.length) return null;
    return quiz.questions[quiz.currentIndex]?.mode ?? 'mc';
  });

  readonly maxPoints = computed(() =>
    Math.max(1, ...this.quizService.ranking().map((r) => r.points)),
  );

  readonly ceremony = computed(() => {
    const quiz = this.quiz();
    if (!quiz || quiz.status !== 'ceremony') return null;
    const phase = this.quizService.ceremonyPhase(quiz.ceremonyStep);
    if (phase.kind === 'award') {
      const { index, revealed } = phase;
      const award = quiz.awards[index];
      const results = this.quizService.voteResults().get(index) ?? [];
      const winners =
        award.type === 'stat' ? (award.winner ? [award.winner] : []) : voteWinners(results);
      return {
        kind: 'award' as const,
        award,
        index,
        total: quiz.awards.length,
        revealed,
        winners,
        votes: Math.max(0, ...results.map((r) => r.votes)),
      };
    }
    if (phase.kind === 'compare') return { kind: 'compare' as const, sub: phase.sub };
    if (phase.kind === 'player') {
      const players = this.quizService.yearCompare().players;
      return {
        kind: 'player' as const,
        sub: phase.sub,
        entry: players[phase.index],
        // bereits aufgedeckt, bester zuerst
        shown: players.slice(0, phase.index).reverse(),
        last: phase.index === players.length - 1,
      };
    }
    return { kind: phase.kind };
  });

  constructor() {
    effect(() => {
      // Uhr nur laufen lassen, solange die Karten-Frage offen ist
      const q = this.current();
      const quiz = this.quiz();
      const running =
        q?.mode === 'artwork' &&
        !!quiz?.round &&
        !quiz.round.shown &&
        !quiz.round.pausedAt &&
        !this.revealed();
      untracked(() => this.setTicking(running));
    });
    // Turnier-Stand nachladen, solange das Turnier läuft (Paarungen, Zwischenstand, Endergebnis)
    // Commander-Bilder des Jahresvergleichs vorab anfordern (Collagen, meistgespielte Commander)
    effect(() => {
      if (this.quiz()?.status !== 'ceremony') return;
      const cmp = this.quizService.yearCompare();
      const names = [
        ...cmp.previous.commanderNames,
        ...cmp.current.commanderNames,
        ...cmp.players.flatMap((p) => [
          p.current.topCommander?.name,
          p.previous?.topCommander?.name,
        ]),
      ];
      untracked(() => {
        for (const n of names) if (n) this.images.request(n);
      });
    });
    // auch in der Siegerehrung, sonst kennt der Fernseher den Turniersieger nicht
    effect((onCleanup) => {
      const status = this.quiz()?.status;
      if (status !== 'pods' && status !== 'ceremony') return;
      untracked(() => void this.quizService.loadTournament());
      const timer = setInterval(() => void this.quizService.loadTournament(), 8000);
      onCleanup(() => clearInterval(timer));
    });
    // Musik je Lage: Lobby/Pods fröhlich, MC tickende Uhr, Wer bin ich geheimnisvoll, Karten-
    // Rätsel Spannung, die mit jedem aufgedeckten Teil steigt. Beim Buzz leise, nach dem Auflösen still.
    effect(() => {
      const quiz = this.quiz();
      const q = this.current();
      const pending = !!this.quizService.pendingBuzz();
      let music: QuizMusic = null;
      let intensity = 0;
      // Im Turnier keine Musik (Wunsch des Users, 09.12.2026), nur beim Verteilen der Pods
      if (quiz?.status === 'lobby' || (quiz?.status === 'pods' && !this.quizService.tournament()))
        music = 'lobby';
      else if (quiz?.status === 'question' && q && !this.revealed() && !this.winnerBuzz()) {
        if (!q.mode || q.mode === 'estimate') music = 'think';
        else if (q.mode === 'whoami') music = 'mystery';
        else if (quiz.round) {
          music = 'artwork';
          intensity = Math.max(0, this.step() - 1) / Math.max(1, this.cardTotal() - 1);
        }
      }
      untracked(() => {
        this.audio.setMusic(music, intensity);
        this.audio.duck(pending);
      });
    });
    // Töne: neue Frage, Auflösung, Hinweis, Buzz, richtig/falsch, Zwischenstand, Siegerehrung
    let lastQuestion = '';
    let lastRevealed = '';
    let lastStage = -1;
    let lastStatus = '';
    let lastPending = '';
    let judged: Set<string> | null = null;
    let lastCeremony = -2;
    effect(() => {
      const quiz = this.quiz();
      const status = quiz?.status ?? '';
      const key = status === 'question' ? `${quiz!.id}|${quiz!.currentIndex}` : '';
      if (key && key !== lastQuestion && lastStatus) untracked(() => this.audio.sting('question'));
      lastQuestion = key;
      if (status === 'standings' && lastStatus && lastStatus !== 'standings') {
        untracked(() => this.audio.sting('standings'));
      }
      lastStatus = status;
    });
    effect(() => {
      const quiz = this.quiz();
      const q = this.current();
      const plain = !q?.mode || q.mode === 'estimate';
      const key = quiz && plain && this.revealed() ? `${quiz.id}|${quiz.currentIndex}` : '';
      if (key && key !== lastRevealed) untracked(() => this.audio.sting('reveal'));
      lastRevealed = key;
    });
    effect(() => {
      const quiz = this.quiz();
      // Neuer Hinweis bzw. neu aufgedeckter Kartenteil
      const mode = quiz?.status === 'question' ? this.current()?.mode : undefined;
      const stage = mode === 'whoami' ? quiz!.stage : mode === 'artwork' ? this.step() : -1;
      if (stage > 0 && stage > lastStage && lastStage >= 0) {
        untracked(() => this.audio.sting('hint'));
      }
      lastStage = stage;
    });
    // Großauftritt neuer Hinweis-Karten (nur wenn der Hinweis gerade erst aufgedeckt wurde)
    let spotQuestion = -1;
    let spotStage = -1;
    effect(() => {
      const quiz = this.quiz();
      if (quiz?.status !== 'question' || this.current()?.mode !== 'whoami') {
        spotQuestion = -1;
        return;
      }
      const stage = quiz.stage;
      if (quiz.currentIndex === spotQuestion && stage > spotStage && !this.revealed()) {
        const hint = this.secret()?.hints?.[stage - 1];
        const x = hint ? hintExtras(hint) : null;
        if (x && (x.cards.length || x.colors.length))
          untracked(() => this.showSpotlight(stage - 1, x));
      }
      spotQuestion = quiz.currentIndex;
      spotStage = stage;
    });
    effect(() => {
      const pending = this.quizService.pendingBuzz();
      const key = pending ? `${pending.questionIndex}|${pending.participant}` : '';
      if (key && key !== lastPending) untracked(() => this.audio.sting('buzz'));
      lastPending = key;
    });
    effect(() => {
      const done = this.quizService.buzzes().filter((b) => b.verdict !== null);
      const keyOf = (b: { questionIndex: number; participant: string }) =>
        `${b.questionIndex}|${b.participant}`;
      const fresh = judged ? done.find((b) => !judged!.has(keyOf(b))) : undefined;
      if (fresh) untracked(() => this.audio.sting(fresh.verdict ? 'right' : 'wrong'));
      judged = new Set(done.map(keyOf));
    });
    effect(() => {
      const quiz = this.quiz();
      const step = quiz?.status === 'ceremony' ? quiz.ceremonyStep : -2;
      if (step !== lastCeremony && step >= 0) {
        const phase = untracked(() => this.quizService.ceremonyPhase(step));
        const players = untracked(() => this.quizService.yearCompare().players.length);
        // Award-Titel: Wirbel. Plätze im Jahresvergleich: kurzer Ton, der Meister Wirbel mit Tusch
        // (der Name erscheint erst nach dem Wirbel, siehe .champion-reveal).
        let sting: QuizSting = 'fanfare';
        if (phase.kind === 'award' && !phase.revealed) sting = 'drum';
        else if (phase.kind === 'compare') sting = 'reveal';
        else if (phase.kind === 'player')
          // der Meister: Wirbel mit Tusch bei seiner Winrate des Jahres
          sting = phase.index === players - 1 && phase.sub === 3 ? 'standings' : 'reveal';
        untracked(() => this.audio.sting(sting));
      }
      lastCeremony = step;
    });
  }

  /** Artwork eines Commanders für Collage und Jahresvergleich, null solange unbekannt. */
  art(name: string): string | null {
    return artCrop(this.images.entries().get(CardImageLookupService.key(name))?.imageUrl ?? null);
  }

  /** Spalten der Commander-Collage: etwa 3:2 breiter als hoch. */
  collageCols(n: number): number {
    return Math.max(1, Math.ceil(Math.sqrt(n * 1.5)));
  }

  /** Kartenbild eines Commanders. */
  cardImage(name: string): string | null {
    return this.images.entries().get(CardImageLookupService.key(name))?.imageUrl ?? null;
  }

  ngOnInit(): void {
    this.quizService.screen.set(true);
    void this.quizService.reload();
  }

  private showSpotlight(index: number, x: { colors: string[][]; cards: string[] }): void {
    if (this.spotTimer) clearTimeout(this.spotTimer);
    this.spotFlying.set(false);
    this.spotlight.set({ index, ...x });
    this.spotTimer = setTimeout(() => this.flySpotlight(index), 2600);
  }

  /** Die großen Karten auf den Platz neben dem Hinweis schrumpfen lassen (FLIP). */
  private flySpotlight(index: number): void {
    this.spotTimer = null;
    const root = this.host.nativeElement;
    const from = root.querySelector<HTMLElement>('.spotlight-items');
    const to = root.querySelector<HTMLElement>(`[data-hint="${index}"] .hint-extras`);
    if (!from || !to) {
      this.spotlight.set(null);
      return;
    }
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    const scale = Math.min(b.width / a.width, b.height / a.height);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2);
    const dy = b.top + b.height / 2 - (a.top + a.height / 2);
    this.spotFlying.set(true);
    const flight = from.animate(
      [{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${scale})` }],
      { duration: 750, easing: 'cubic-bezier(0.5, 0, 0.3, 1)', fill: 'forwards' },
    );
    flight.onfinish = () => this.spotlight.set(null);
  }

  ngOnDestroy(): void {
    if (this.spotTimer) clearTimeout(this.spotTimer);
    this.quizService.screen.set(false);
    this.setTicking(false);
    this.audio.dispose();
  }

  /** Ein Klick im Fenster: Vollbild und Ton freischalten. */
  start(): void {
    this.started.set(true);
    this.audio.unlock();
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }

  private setTicking(on: boolean): void {
    if (on && !this.timer) {
      this.timer = setInterval(() => this.now.set(Date.now()), 250);
    } else if (!on && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      this.now.set(Date.now());
    }
  }

  toggleMute(): void {
    const muted = !this.muted();
    this.muted.set(muted);
    this.audio.setMuted(muted);
    // Der Knopf zählt auch als Klick, der den Ton freischaltet
    this.audio.unlock();
  }

  /** M schaltet stumm, ohne die Maus auf den Fernseher zu schieben. */
  @HostListener('window:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (event.key === 'm' || event.key === 'M') this.toggleMute();
  }

  // --- Texte ---
  private readonly tr = (key: string, vars?: Record<string, string | number>) =>
    this.i18n.t(key, vars);

  qText(q: QuizQuestion | QuizHint): string {
    this.i18n.lang();
    return questionText(q, this.tr);
  }

  extras(h: QuizHint) {
    return hintExtras(h);
  }

  since(x: { vars?: Record<string, string | number> }): string {
    this.i18n.lang();
    return sinceText(x.vars, this.tr);
  }

  oText(o: QuizOption | string): string {
    return optionText(o, this.tr);
  }

  oImage(o: QuizOption | string): string | null {
    return optionImage(o);
  }

  oColors(o: QuizOption | string): string[] | null {
    return optionColors(o);
  }

  awardTitle(a: QuizAward): string {
    return a.key ? this.i18n.t(a.key) : (a.text ?? '');
  }
}
