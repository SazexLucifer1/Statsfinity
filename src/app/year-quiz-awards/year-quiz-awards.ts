import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { I18nService } from '../i18n.service';
import { YearQuizService } from '../year-quiz.service';
import { QuizAward } from '../year-quiz-rounds';
import { InfoToggle } from '../ui/info-toggle/info-toggle';
import { Icon } from '../ui/icon/icon';

/**
 * Reiter "Awards" des Jahresquiz (Wunsch des Users, 04.12.2026): geheime Abstimmung, jederzeit
 * während des Events bis zum Beginn der Siegerehrung. Jeder sieht nur die eigene Stimme und wie
 * viele schon abgestimmt haben - wer wen gewählt hat, gibt die Datenbank nie heraus
 * (year_quiz_vote_status/-results). Die Statistik-Awards bleiben bis zur Siegerehrung geheim.
 */
@Component({
  selector: 'app-year-quiz-awards',
  imports: [InfoToggle, Icon, FormsModule],
  templateUrl: './year-quiz-awards.html',
  styleUrl: './year-quiz-awards.scss',
})
export class YearQuizAwards {
  readonly i18n = inject(I18nService);
  readonly quizService = inject(YearQuizService);

  /** Abstimm-Kategorien mit ihrem Index in `awards` (= Kategorie in der Datenbank). */
  readonly categories = computed(() =>
    (this.quizService.quiz()?.awards ?? [])
      .map((award, index) => ({ award, index }))
      .filter((x) => x.award.type === 'vote'),
  );

  readonly statCount = computed(
    () => (this.quizService.quiz()?.awards ?? []).filter((a) => a.type === 'stat').length,
  );

  readonly closed = computed(() => (this.quizService.quiz()?.ceremonyStep ?? -1) >= 0);

  /** Alle Spieler der Gruppe, auch man selbst (Wünsche des Users, 04.12. und 14.12.2026). */
  readonly candidates = this.quizService.awardCandidates;

  /** Darf abstimmen: Mitspieler mit Handy und der Quizmaster, sobald er einen Spielernamen hat. */
  readonly canVote = computed(
    () => !!this.quizService.me() || (!!this.quizService.hostName() && this.quizService.isHost()),
  );

  readonly voters = computed(
    () =>
      this.quizService.participants().filter((p) => !!p.userId).length +
      (this.quizService.hostName() ? 1 : 0),
  );

  /** Eigene Kategorien vorschlagen: alle Teilnehmer, nur in der Lobby (Wunsch des Users, 11.12.2026). */
  readonly canSuggest = computed(
    () =>
      this.quizService.quiz()?.status === 'lobby' &&
      this.canVote() &&
      this.quizService.addAwardAvailable(),
  );

  readonly suggestText = signal('');
  readonly suggesting = signal(false);

  async suggest(): Promise<void> {
    const text = this.suggestText().trim();
    if (!text || this.suggesting()) return;
    this.suggesting.set(true);
    try {
      if (await this.quizService.addAward(text)) this.suggestText.set('');
    } finally {
      this.suggesting.set(false);
    }
  }

  title(a: QuizAward): string {
    return a.key ? this.i18n.t(a.key) : (a.text ?? '');
  }

  mine(index: number): string | null {
    return this.quizService.voteStatus().get(index)?.mine ?? null;
  }

  votes(index: number): number {
    return this.quizService.voteStatus().get(index)?.votes ?? 0;
  }

  vote(index: number, name: string): void {
    if (this.closed() || !this.canVote()) return;
    void this.quizService.vote(index, this.mine(index) === name ? null : name);
  }
}
