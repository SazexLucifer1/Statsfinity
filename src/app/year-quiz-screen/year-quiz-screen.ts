import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { I18nService } from '../i18n.service';
import { AuthService } from '../auth.service';
import { YearQuizService } from '../year-quiz.service';
import {
  QuizHint,
  QuizOption,
  QuizQuestion,
  optionColors,
  optionImage,
  optionText,
  questionText,
  sinceText,
} from '../year-quiz';
import { ARTWORK_CELLS, QuizAward, artworkStep, voteWinners } from '../year-quiz-rounds';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';
import { Icon } from '../ui/icon/icon';

/**
 * Fernseher des Jahresquiz (Wunsch des Users, 04.12.2026): eigenes Fenster (`?quizscreen`), das
 * der Quizmaster vom Pult aus öffnet und auf den Fernseher zieht. Läuft mit dem Konto des
 * Quizmasters und kennt deshalb Hinweise und Artwork, zeigt aber nur, was gerade dran ist.
 * Gesteuert wird ausschließlich am Pult (year-quiz-view/) - hier gibt es keinen Knopf außer
 * "Vollbild & Ton" (Browser spielen Töne erst nach einem Klick im Fenster).
 */
@Component({
  selector: 'app-year-quiz-screen',
  imports: [DecimalPipe, ManaSymbol, Icon],
  templateUrl: './year-quiz-screen.html',
  styleUrl: './year-quiz-screen.scss',
})
export class YearQuizScreen implements OnInit, OnDestroy {
  readonly i18n = inject(I18nService);
  readonly auth = inject(AuthService);
  readonly quizService = inject(YearQuizService);

  readonly letters = ['A', 'B', 'C', 'D'];
  readonly started = signal(false);
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('pixel');
  private audio: AudioContext | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Uhr für die Pixelung, tickt nur während eine Artwork-Frage läuft. */
  readonly now = signal(Date.now());
  private image: HTMLImageElement | null = null;
  private imageUrl: string | null = null;
  private drawnKey = '';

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

  readonly step = computed(() => artworkStep(this.quiz()?.round, this.now()));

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
    const step = quiz.ceremonyStep;
    if (step < 2 * quiz.awards.length) {
      const index = Math.floor(step / 2);
      const award = quiz.awards[index];
      const results = this.quizService.voteResults().get(index) ?? [];
      const winners =
        award.type === 'stat' ? (award.winner ? [award.winner] : []) : voteWinners(results);
      return {
        kind: 'award' as const,
        award,
        index,
        total: quiz.awards.length,
        revealed: step % 2 === 1,
        winners,
        votes: Math.max(0, ...results.map((r) => r.votes)),
      };
    }
    if (step === 2 * quiz.awards.length) return { kind: 'tournament' as const };
    return { kind: 'year' as const };
  });

  constructor() {
    effect(() => {
      // Pixelung: Bild laden, Uhr nur laufen lassen, solange die Artwork-Frage offen ist
      const q = this.current();
      const quiz = this.quiz();
      const url = q?.mode === 'artwork' ? (this.secret()?.image ?? null) : null;
      untracked(() => this.loadImage(url));
      const running = !!quiz?.round && !quiz.round.pausedAt && !this.revealed() && !!url;
      untracked(() => this.setTicking(running));
    });
    effect(() => {
      this.step();
      this.revealed();
      this.canvas();
      untracked(() => this.draw());
    });
    // Töne: Buzz, richtig/falsch, Trommelwirbel und Tusch der Siegerehrung
    let lastPending = '';
    let judged: Set<string> | null = null;
    let lastCeremony = -2;
    effect(() => {
      const pending = this.quizService.pendingBuzz();
      const key = pending ? `${pending.questionIndex}|${pending.participant}` : '';
      if (key && key !== lastPending) untracked(() => this.sound('buzz'));
      lastPending = key;
    });
    effect(() => {
      const done = this.quizService.buzzes().filter((b) => b.verdict !== null);
      const keyOf = (b: { questionIndex: number; participant: string }) =>
        `${b.questionIndex}|${b.participant}`;
      const fresh = judged ? done.find((b) => !judged!.has(keyOf(b))) : undefined;
      if (fresh) untracked(() => this.sound(fresh.verdict ? 'right' : 'wrong'));
      judged = new Set(done.map(keyOf));
    });
    effect(() => {
      const quiz = this.quiz();
      const step = quiz?.status === 'ceremony' ? quiz.ceremonyStep : -2;
      if (step !== lastCeremony && step >= 0) {
        const award = step < 2 * (quiz?.awards.length ?? 0);
        untracked(() => this.sound(award && step % 2 === 0 ? 'drum' : 'fanfare'));
      }
      lastCeremony = step;
    });
  }

  ngOnInit(): void {
    this.quizService.screen.set(true);
    void this.quizService.reload();
  }

  ngOnDestroy(): void {
    this.quizService.screen.set(false);
    this.setTicking(false);
  }

  /** Ein Klick im Fenster: Vollbild und Ton freischalten. */
  start(): void {
    this.started.set(true);
    try {
      this.audio ??= new AudioContext();
      void this.audio.resume();
    } catch {
      // ohne Ton
    }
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

  private loadImage(url: string | null): void {
    if (url === this.imageUrl) return;
    this.imageUrl = url;
    this.image = null;
    this.drawnKey = '';
    if (!url) return;
    const img = new Image();
    img.onload = () => {
      if (this.imageUrl !== url) return;
      this.image = img;
      this.drawnKey = '';
      this.draw();
    };
    img.src = url;
  }

  /**
   * Artwork verpixelt zeichnen: klein auf eine Hilfsfläche, dann ohne Glättung groß. Kein
   * getImageData - das fremde Bild darf das Canvas "vergiften", es wird nie ausgelesen.
   * Scryfalls art_crop ist schon der Bildausschnitt, andere Bilder (eigene Deck-Bilder) sind ganze
   * Karten: dann nur die Bildfläche, sonst stünde der Kartenname mit drauf.
   */
  private draw(): void {
    const el = this.canvas()?.nativeElement;
    const img = this.image;
    if (!el || !img) return;
    const sharp = this.revealed() || this.step() >= ARTWORK_CELLS.length;
    const key = `${this.imageUrl}|${sharp ? 'sharp' : this.step()}`;
    if (key === this.drawnKey) return;
    this.drawnKey = key;
    const crop = this.imageUrl?.includes('/art_crop/')
      ? { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight }
      : {
          x: img.naturalWidth * 0.08,
          y: img.naturalHeight * 0.11,
          w: img.naturalWidth * 0.84,
          h: img.naturalHeight * 0.45,
        };
    const width = 1200;
    const height = Math.round((width * crop.h) / crop.w);
    el.width = width;
    el.height = height;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    if (sharp) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
      return;
    }
    const cells = ARTWORK_CELLS[this.step()];
    const rows = Math.max(1, Math.round((cells * height) / width));
    const small = document.createElement('canvas');
    small.width = cells;
    small.height = rows;
    const sctx = small.getContext('2d');
    if (!sctx) return;
    sctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, cells, rows);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, cells, rows, 0, 0, width, height);
  }

  /** Kleine Töne per Web Audio, ohne Dateien (wie der Scanner). */
  private sound(kind: 'buzz' | 'right' | 'wrong' | 'drum' | 'fanfare'): void {
    const ctx = this.audio;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const tone = (freq: number, start: number, dur: number, type: OscillatorType, vol = 0.25) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(vol, t + start);
      gain.gain.exponentialRampToValueAtTime(0.001, t + start + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t + start);
      osc.stop(t + start + dur);
    };
    switch (kind) {
      case 'buzz':
        tone(140, 0, 0.5, 'sawtooth', 0.3);
        tone(147, 0, 0.5, 'square', 0.15);
        break;
      case 'right':
        [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.3, 'triangle'));
        break;
      case 'wrong':
        tone(220, 0, 0.25, 'square', 0.2);
        tone(185, 0.22, 0.45, 'square', 0.2);
        break;
      case 'drum':
        for (let i = 0; i < 24; i++)
          tone(90 + (i % 2) * 8, i * 0.07, 0.08, 'triangle', 0.05 + i * 0.01);
        break;
      case 'fanfare':
        [392, 523, 659, 784].forEach((f, i) => tone(f, i * 0.12, 0.5, 'sawtooth', 0.12));
        tone(1047, 0.5, 0.9, 'triangle', 0.2);
        break;
    }
  }

  // --- Texte ---
  private readonly tr = (key: string, vars?: Record<string, string | number>) =>
    this.i18n.t(key, vars);

  qText(q: QuizQuestion | QuizHint): string {
    this.i18n.lang();
    return questionText(q, this.tr);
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
