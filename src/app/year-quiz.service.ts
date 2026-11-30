import { Injectable, computed, effect, inject, signal } from '@angular/core';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase.client';
import { AuthService } from './auth.service';
import { GroupService } from './group.service';
import { PageVisibilityService } from './page-visibility.service';
import { CardDataService } from './card-data.service';
import { QuizOption, QuizQuestion, QuizQuestionDraft } from './year-quiz';

export type QuizStatus = 'lobby' | 'question' | 'reveal' | 'review' | 'finished';

export interface YearQuiz {
  id: string;
  groupId: string;
  createdBy: string;
  title: string;
  questions: QuizQuestion[];
  status: QuizStatus;
  currentIndex: number;
  /** Aufgedeckte Lösungen je Frage, null = noch nicht aufgedeckt. */
  revealed: (number | null)[];
  /** Vom Quizsieger festgelegte Draft-Pods (Namen), null = noch nicht festgelegt. */
  pods: string[][] | null;
  createdAt: string;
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

/** Fehlende Tabelle bzw. Funktion: Migration nicht ausgeführt. */
const MISSING = new Set(['42P01', 'PGRST205', 'PGRST202', '42883']);

/**
 * Sicherheits-Poll, nur solange die Quiz-Seite offen und sichtbar ist: Steht die Realtime-Verbindung,
 * reicht ein langsamer Rückfall, ohne Verbindung fragt jedes Gerät alle 2 s nach.
 */
const POLL_LIVE_MS = 5000;
const POLL_OFFLINE_MS = 2000;
/** Neuer Verbindungsversuch nach einem Realtime-Fehler. */
const RESUBSCRIBE_MS = 3000;

/**
 * Jahresquiz (sql/jahresquiz-2026-11-28.sql): eigene Seite wie Sammlung und Cubes (`view`), geöffnet
 * aus dem Statistik-Tab. Je Gruppe gilt das neueste Quiz. Der Quizmaster (created_by) steuert und
 * liest als Einziger die Lösungen, Teilnehmer antworten am eigenen Handy, wer keins hat, wird vom
 * Quizmaster eingetragen. Änderungen kommen per Realtime, dazu ein Poll, solange die Seite offen ist.
 * Fehlt die Migration, schaltet sich alles beim ersten Fehler ab (`available`).
 */
@Injectable({ providedIn: 'root' })
export class YearQuizService {
  private readonly auth = inject(AuthService);
  private readonly groups = inject(GroupService);
  private readonly visibility = inject(PageVisibilityService);
  private readonly cardData = inject(CardDataService);

  readonly available = signal(true);
  readonly view = signal(false);
  readonly loading = signal(false);
  readonly quiz = signal<YearQuiz | null>(null);
  readonly participants = signal<QuizParticipant[]>([]);
  readonly answers = signal<QuizAnswer[]>([]);
  /** Nur für den Quizmaster gefüllt. */
  readonly solutions = signal<number[]>([]);
  readonly error = signal<string | null>(null);
  /** Steht die Realtime-Verbindung? Ohne sie fragt der Poll öfter nach. */
  readonly live = signal(false);

  readonly isHost = computed(() => {
    const uid = this.auth.currentUser()?.id;
    return !!uid && this.quiz()?.createdBy === uid;
  });

  readonly me = computed(() => {
    const uid = this.auth.currentUser()?.id;
    return this.participants().find((p) => p.userId === uid) ?? null;
  });

  /** Läuft in der aktiven Gruppe gerade ein Quiz (noch nicht ausgewertet)? Für den Hinweis im Statistik-Tab. */
  readonly running = computed(() => {
    const q = this.quiz();
    return !!q && q.status !== 'finished';
  });

  private channel: RealtimeChannel | null = null;
  private channelKey = '';
  private poll: ReturnType<typeof setTimeout> | null = null;
  private resubscribe: ReturnType<typeof setTimeout> | null = null;
  private wasVisible = true;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private reloading = false;
  private reloadAgain = false;
  /** Gruppe, für die schon einmal geladen wurde - "Lädt…" nur beim ersten Mal, nicht bei jedem Poll. */
  private loadedGroup: string | null = null;

  constructor() {
    effect(() => {
      const groupId = this.groups.groupId();
      const uid = this.auth.currentUser()?.id ?? null;
      if (!groupId || !uid) {
        this.clear();
        this.view.set(false);
        return;
      }
      void this.reload();
    });
    effect(() => {
      const visible = this.visibility.visible();
      const open = this.view();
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
    this.quiz.set(null);
    this.setIfChanged(this.participants, []);
    this.setIfChanged(this.answers, []);
    this.setIfChanged(this.solutions, []);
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

  /** Lädt das neueste Quiz der aktiven Gruppe samt Teilnehmern und Antworten. */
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
      const row = data?.[0];
      if (!row || groupId !== this.groups.groupId()) {
        if (!row) {
          this.clearData();
          this.loadedGroup = groupId;
        }
        this.watch(groupId);
        return;
      }
      const quiz: YearQuiz = {
        id: row.id,
        groupId: row.group_id,
        createdBy: row.created_by,
        title: row.title,
        questions: (row.questions ?? []) as QuizQuestion[],
        status: row.status,
        currentIndex: row.current_index,
        revealed: (row.revealed ?? []) as (number | null)[],
        pods: (row.pods ?? null) as string[][] | null,
        createdAt: row.created_at,
      };
      const [parts, answers, solutions] = await Promise.all([
        supabase
          .from('year_quiz_participants')
          .select('name, user_id')
          .eq('quiz_id', quiz.id)
          .order('joined_at'),
        supabase
          .from('year_quiz_answers')
          .select('participant, question_index, choice')
          .eq('quiz_id', quiz.id),
        quiz.createdBy === this.auth.currentUser()?.id
          ? supabase
              .from('year_quiz_solutions')
              .select('solutions')
              .eq('quiz_id', quiz.id)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);
      if (this.fail(parts.error) || this.fail(answers.error) || this.fail(solutions.error)) return;
      if (JSON.stringify(this.quiz()) !== JSON.stringify(quiz)) this.quiz.set(quiz);
      this.setIfChanged(
        this.participants,
        (parts.data ?? []).map((p) => ({ name: p.name, userId: p.user_id })),
      );
      this.setIfChanged(
        this.answers,
        (answers.data ?? []).map((a) => ({
          participant: a.participant,
          questionIndex: a.question_index,
          choice: a.choice,
        })),
      );
      const sol = (solutions.data as { solutions?: number[] } | null)?.solutions;
      if (sol) this.setIfChanged(this.solutions, sol);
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
    this.channelKey = key;
    this.live.set(false);
    if (!groupId) return;
    let channel = supabase
      .channel(`year-quiz:${key}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'year_quizzes', filter: `group_id=eq.${groupId}` },
        () => this.changed(),
      );
    if (quizId) {
      for (const table of ['year_quiz_participants', 'year_quiz_answers']) {
        channel = channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table, filter: `quiz_id=eq.${quizId}` },
          () => this.changed(),
        );
      }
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

  private changed(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.reload();
    }, 100);
  }

  private startPoll(): void {
    if (this.poll) return;
    const tick = () => {
      this.poll = setTimeout(
        () => {
          if (this.pollNeeded()) void this.reload();
          tick();
        },
        this.live() ? POLL_LIVE_MS : POLL_OFFLINE_MS,
      );
    };
    tick();
  }

  /** Erst wenn die Rangliste ganz freigegeben ist und die Pods stehen, ändert sich nichts mehr. */
  private pollNeeded(): boolean {
    const q = this.quiz();
    if (!q) return true;
    if (q.status !== 'finished') return true;
    return q.currentIndex < this.participants().length || !q.pods;
  }

  private stopPoll(): void {
    if (this.poll) clearTimeout(this.poll);
    this.poll = null;
  }

  // --- Quizmaster ---

  /** Quiz anlegen, die ausgewählten Spieler stehen gleich als Teilnehmer drin. */
  async create(
    title: string,
    drafts: readonly QuizQuestionDraft[],
    players: readonly string[],
  ): Promise<boolean> {
    const groupId = this.groups.groupId();
    if (!groupId || drafts.length === 0) return false;
    this.error.set(null);
    const { data, error } = await supabase
      .from('year_quizzes')
      .insert({
        group_id: groupId,
        title,
        questions: (await this.withImages(drafts)).map(
          ({ kind: _kind, correct: _correct, player: _player, ...q }) => q,
        ),
        revealed: drafts.map(() => null),
      })
      .select('id')
      .single();
    if (this.fail(error) || !data) return false;
    const sol = await supabase
      .from('year_quiz_solutions')
      .insert({ quiz_id: data.id, solutions: drafts.map((d) => d.correct) });
    if (this.fail(sol.error)) return false;
    if (players.length > 0) {
      const parts = await supabase
        .from('year_quiz_participants')
        .insert(players.map((name) => ({ quiz_id: data.id, name })));
      this.fail(parts.error);
    }
    await this.reload();
    return true;
  }

  /**
   * Bilder einmal beim Anlegen auflösen und mitspeichern, damit nicht jedes Handy sie nachschlägt:
   * bei Decks das im Deck eingestellte Commander-Artwork (deck_cards.image_url), sonst das
   * Kartenbild zum Namen (Nacht-Cache, Rest Scryfall).
   */
  private async withImages(drafts: readonly QuizQuestionDraft[]): Promise<QuizQuestionDraft[]> {
    const targets: (QuizOption | QuizQuestionDraft)[] = [];
    for (const d of drafts) {
      if (d.card || d.deckId) targets.push(d);
      for (const o of d.options) if (o.card || o.deckId) targets.push(o);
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
      options: d.options.map((o) => (o.card || o.deckId ? { ...o, image: imageOf(o) } : o)),
    }));
  }

  private async update(patch: Record<string, unknown>): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return;
    this.error.set(null);
    // Sofort auf dem eigenen Gerät zeigen, die Antwort der Datenbank holt reload() danach.
    const local: YearQuiz = { ...quiz };
    if ('status' in patch) local.status = patch['status'] as YearQuiz['status'];
    if ('current_index' in patch) local.currentIndex = patch['current_index'] as number;
    if ('revealed' in patch) local.revealed = patch['revealed'] as (number | null)[];
    if ('pods' in patch) local.pods = patch['pods'] as string[][] | null;
    this.quiz.set(local);
    const { error } = await supabase.from('year_quizzes').update(patch).eq('id', quiz.id);
    this.fail(error);
    await this.reload();
  }

  /*
   * Ablauf (Wunsch des Users, 28.11.2026) - die Status-Werte der Tabelle bleiben, ihre Bedeutung:
   *   question  alle beantworten Frage current_index, ohne Auflösung zwischendurch
   *   review    der Quizmaster prüft und trägt Antworten ohne Handy nach
   *   reveal    Auflösung Frage für Frage (current_index) mit Richtig/Falsch-Liste
   *   finished  Rangliste, current_index = wie viele Plätze schon freigegeben sind (von unten)
   */

  start(): Promise<void> {
    return this.update({ status: 'question', current_index: 0 });
  }

  /** In der Fragerunde vor/zurück; nach der letzten Frage geht es zur Prüfung. */
  stepQuestion(delta: 1 | -1): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return Promise.resolve();
    const next = quiz.currentIndex + delta;
    if (next < 0) return Promise.resolve();
    if (next >= quiz.questions.length) return this.update({ status: 'review' });
    return this.update({ current_index: next });
  }

  /** Auflösung starten: Frage 1 mit Lösung. */
  startSolutions(): Promise<void> {
    return this.showSolution(0);
  }

  /** In der Auflösung vor/zurück; nach der letzten Frage kommt die Rangliste. */
  stepSolution(delta: 1 | -1): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return Promise.resolve();
    const next = quiz.currentIndex + delta;
    if (next < 0) return Promise.resolve();
    if (next >= quiz.questions.length) {
      return this.update({
        status: 'finished',
        current_index: 0,
        revealed: quiz.questions.map((_, i) => this.solutions()[i] ?? null),
      });
    }
    return this.showSolution(next);
  }

  private showSolution(index: number): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return Promise.resolve();
    const revealed = quiz.questions.map((_, i) => quiz.revealed[i] ?? null);
    revealed[index] = this.solutions()[index] ?? null;
    return this.update({ status: 'reveal', current_index: index, revealed });
  }

  /** Rangliste: einen Platz mehr freigeben (von unten) bzw. zurücknehmen. */
  revealRank(delta: 1 | -1): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return Promise.resolve();
    const next = Math.max(0, Math.min(this.participants().length, quiz.currentIndex + delta));
    return this.update({ current_index: next });
  }

  /** Draft-Pods speichern - darf der Quizsieger (und der Quizmaster). */
  async setPods(pods: string[][]): Promise<boolean> {
    const quiz = this.quiz();
    if (!quiz) return false;
    this.error.set(null);
    const { data, error } = await supabase.rpc('year_quiz_set_pods', {
      p_quiz: quiz.id,
      p_pods: pods,
    });
    if (error) {
      this.error.set(
        error.code === 'PGRST202' || error.code === '42883' ? 'podsMissing' : error.message,
      );
      return false;
    }
    await this.reload();
    return data === true;
  }

  backToReview(): Promise<void> {
    return this.update({ status: 'review' });
  }

  /**
   * Neu starten (zum Testen und falls etwas schiefging): alle Antworten löschen, zurück in die
   * Lobby. Fragen, Lösungen und Teilnehmer samt übernommener Namen bleiben.
   */
  async restart(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return;
    this.error.set(null);
    const { error } = await supabase.from('year_quiz_answers').delete().eq('quiz_id', quiz.id);
    if (this.fail(error)) return;
    this.answers.set([]);
    await this.update({
      status: 'lobby',
      current_index: 0,
      revealed: quiz.questions.map(() => null),
      pods: null,
    });
  }

  async remove(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return;
    const { error } = await supabase.from('year_quizzes').delete().eq('id', quiz.id);
    if (this.fail(error)) return;
    this.clear();
    await this.reload();
  }

  /** Teilnehmer ohne Handy (ohne Konto) hinzufügen. */
  async addParticipant(name: string): Promise<void> {
    const quiz = this.quiz();
    const clean = name.trim();
    if (!quiz || !clean) return;
    this.error.set(null);
    const { error } = await supabase
      .from('year_quiz_participants')
      .insert({ quiz_id: quiz.id, name: clean });
    this.fail(error);
    await this.reload();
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

  /** Antwort setzen (choice) oder löschen (null) - als Quizmaster für jeden. */
  async setAnswer(
    participant: string,
    questionIndex: number,
    choice: number | null,
  ): Promise<void> {
    const quiz = this.quiz();
    if (!quiz) return;
    this.error.set(null);
    // sofort anzeigen, nicht erst nach dem Nachladen
    this.answers.update((list) => {
      const rest = list.filter(
        (a) => !(a.participant === participant && a.questionIndex === questionIndex),
      );
      return choice === null ? rest : [...rest, { participant, questionIndex, choice }];
    });
    const { error } =
      choice === null
        ? await supabase
            .from('year_quiz_answers')
            .delete()
            .eq('quiz_id', quiz.id)
            .eq('participant', participant)
            .eq('question_index', questionIndex)
        : await supabase.from('year_quiz_answers').upsert(
            {
              quiz_id: quiz.id,
              participant,
              question_index: questionIndex,
              choice,
              answered_at: new Date().toISOString(),
            },
            { onConflict: 'quiz_id,participant,question_index' },
          );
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
    // Funktion fehlt = Ergänzung des Skripts nicht ausgeführt; das Quiz selbst läuft trotzdem.
    if (error)
      this.error.set(
        error.code === 'PGRST202' || error.code === '42883' ? 'claimMissing' : error.message,
      );
    else if (data === false) this.error.set('duplicate');
    await this.reload();
  }

  async leave(): Promise<void> {
    const quiz = this.quiz();
    if (!quiz || !this.me()) return;
    const { error } = await supabase.rpc('year_quiz_unclaim', { p_quiz: quiz.id });
    if (error)
      this.error.set(
        error.code === 'PGRST202' || error.code === '42883' ? 'claimMissing' : error.message,
      );
    await this.reload();
  }

  answer(choice: number): Promise<void> {
    const quiz = this.quiz();
    const me = this.me();
    if (!quiz || !me || quiz.status !== 'question') return Promise.resolve();
    return this.setAnswer(me.name, quiz.currentIndex, choice);
  }
}
