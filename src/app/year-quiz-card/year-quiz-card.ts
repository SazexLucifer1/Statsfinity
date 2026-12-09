import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../i18n.service';
import { QuizCardFace } from '../year-quiz';
import { CardStepItem, cardSteps, textWithSymbols } from '../year-quiz-rounds';
import { artCrop } from '../year-quiz.service';
import { ManaSymbol } from '../ui/mana-symbol/mana-symbol';

/**
 * Karten-Rätsel am Fernseher (Wunsch des Users, 07.12.2026, statt des Artwork-Rätsels): eine
 * nachgebaute Karte, deren Teile der Quizmaster einzeln freigibt (Teile in cardSteps()).
 * Verdeckte Teile sind graue Balken, der Name bleibt bis zur Auflösung "?". Aufgelöst steht das
 * echte Kartenbild da. Ältere Quizze ohne Kartenteile zeigen nur das Artwork.
 */
@Component({
  selector: 'app-year-quiz-card',
  imports: [ManaSymbol],
  templateUrl: './year-quiz-card.html',
  styleUrl: './year-quiz-card.scss',
})
export class YearQuizCard {
  readonly face = input<QuizCardFace | undefined>(undefined);
  readonly image = input<string | null | undefined>(null);
  readonly i18n = inject(I18nService);
  /** Aufgedeckte Schritte (Nummern in cardSteps()), vom Quizmaster freigegeben. */
  readonly shown = input<readonly number[]>([]);
  readonly solved = input(false);
  readonly started = input(false);

  readonly steps = computed(() => cardSteps(this.face()));
  readonly art = computed(() => artCrop(this.image() ?? null));

  private readonly open = computed(() => {
    const shown = new Set(this.shown());
    return this.steps().filter((_, i) => shown.has(i));
  });

  isOpen(kind: CardStepItem['kind'], index?: number): boolean {
    return this.open().some((s) => s.kind === kind && (index === undefined || s.index === index));
  }

  readonly manaSymbols = computed(() =>
    (this.face()?.manaCost?.match(/\{[^}]+\}/g) ?? []).map((m) => m.slice(1, -1)),
  );

  readonly frame = computed(() => {
    const colors = this.face()?.colors ?? '';
    if (!this.isOpen('mana')) return 'none';
    if (colors.length > 1) return 'multi';
    return colors || 'colorless';
  });

  parts(text: string) {
    return textWithSymbols(text);
  }

  /** Breite des Balkens für eine verdeckte Textstelle, damit die Länge ungefähr stimmt. */
  barWidth(text: string): number {
    return Math.min(100, 25 + text.length * 0.6);
  }
}
