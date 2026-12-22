import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../i18n.service';
import {
  OverallSummary,
  PerformanceSummary as Summary,
  WinConditionCount,
} from '../../match-insights';
import { InfoToggle } from '../info-toggle/info-toggle';
import { BarChart, BarChartDatum } from '../bar-chart/bar-chart';

/** Platzhalter für einen fehlenden Wert - nie null, NaN oder eine erfundene 0. */
export const NO_VALUE = '—';

/** Zahl in der Sprache der Oberfläche (Komma im Deutschen), höchstens `digits` Nachkommastellen. */
export function formatNumber(value: number, lang: string, digits = 1): string {
  return value.toLocaleString(lang === 'de' ? 'de-DE' : 'en-US', {
    maximumFractionDigits: digits,
  });
}

/** Prozentwert ohne Nachkommastellen, "—" ohne Spiele. */
export function formatRate(value: number | null, lang: string): string {
  return value === null ? NO_VALUE : `${formatNumber(value, lang, 0)} %`;
}

/** Durchschnitt mit `digits` Nachkommastellen, "—" ohne Werte. */
export function formatAverage(value: number | null, lang: string, digits = 1): string {
  return value === null ? NO_VALUE : formatNumber(value, lang, digits);
}

/** Minuten als "42 Min." bzw. "1 Std. 5 Min.", "—" ohne Werte. */
export function formatMinutes(value: number | null, i18n: I18nService): string {
  if (value === null) return NO_VALUE;
  const m = Math.round(value);
  if (m < 60) return i18n.t('match.durationMinutes', { min: m });
  return i18n.t('match.durationHours', { h: Math.floor(m / 60), min: m % 60 });
}

/** "1 Spiel" / "15 Spiele". */
export function gameCount(count: number, i18n: I18nService): string {
  return count === 1
    ? i18n.t('stats.performance.gameCountOne')
    : i18n.t('stats.performance.gameCount', { count });
}

/** Grundlage eines Schnitts: "aus 3 Spielen" bzw. "Keine Daten". */
export function basisLabel(count: number, i18n: I18nService): string {
  if (count === 0) return i18n.t('stats.performance.noData');
  return count === 1
    ? i18n.t('stats.performance.fromGameOne')
    : i18n.t('stats.performance.fromGames', { count });
}

interface Fact {
  label: string;
  value: string;
  basis: string;
  missing: boolean;
}

/**
 * Kennzahlen einer Performance-Auswertung (match-insights.ts) - gemeinsam für den Statistik-Tab
 * (performance-stats/) und die Deck-Ansicht (deck-performance/).
 *
 * Aufbau nach Wichtigkeit: oben eine ruhige Zeile mit Winrate, Spielen und Siegen; darunter die
 * Schnitte als Liste, jeder mit seiner Grundlage ("aus 3 Spielen" bzw. "Keine Daten"); zuletzt
 * die Siegarten. Bewusst keine Kachel je Zahl - die Werte sollen sich auf einen Blick lesen
 * lassen, nicht als Raster gleich lauter Kästen.
 */
@Component({
  selector: 'app-performance-summary',
  imports: [InfoToggle, BarChart],
  templateUrl: './performance-summary.html',
  styleUrl: './performance-summary.scss',
})
export class PerformanceSummaryView {
  readonly i18n = inject(I18nService);

  /** Auswertung eines Spielers oder Decks. */
  readonly summary = input<Summary | null>(null);
  /** Überblick ohne Spieler (Gruppe) - ohne Winrate; die Spielezahl steht schon im Überblick. */
  readonly overall = input<OverallSummary | null>(null);
  /** Rechnerischer Schnitt am Tisch (expectedWinRate()) als Zeile unter der Winrate. */
  readonly expected = input<number | null>(null);
  readonly expectedText = computed(() => formatRate(this.expected(), this.i18n.lang()));

  /** Winrate/Spiele/Siege zeigen - aus, wo diese Zahlen schon direkt darüber stehen. */
  readonly showCounts = input(true);

  /** Ø Spieldauer zeigen - aus, wo die Spiel-Analysen darunter ohnehin einen Kasten "Spieldauer"
   *  haben (Rückmeldung des Users, 21.10.2026: stand sonst zweimal da). */
  readonly showDuration = input(true);
  readonly winConditions = input<readonly WinConditionCount[] | null>(null);

  readonly rate = computed(() => formatRate(this.summary()?.winRate ?? null, this.i18n.lang()));

  readonly facts = computed<Fact[]>(() => {
    const lang = this.i18n.lang();
    const fact = (label: string, value: string, count: number): Fact => ({
      label: this.i18n.t(label),
      value: count === 0 ? NO_VALUE : value,
      basis: basisLabel(count, this.i18n),
      missing: count === 0,
    });
    const s = this.summary();
    if (s) {
      return [
        fact(
          'stats.performance.avgPlacement',
          formatAverage(s.avgPlacement, lang, 2),
          s.placementGames,
        ),
        fact('stats.performance.avgWinTurn', formatAverage(s.avgWinTurn, lang), s.winTurnGames),
        ...(this.showDuration()
          ? [
              fact(
                'stats.performance.avgDuration',
                formatMinutes(s.avgMinutes, this.i18n),
                s.durationGames,
              ),
            ]
          : []),
      ];
    }
    const o = this.overall();
    if (o) {
      return [
        fact('stats.performance.avgTurn', formatAverage(o.avgTurn, lang), o.turnGames),
        ...(this.showDuration()
          ? [
              fact(
                'stats.performance.avgDuration',
                formatMinutes(o.avgMinutes, this.i18n),
                o.durationGames,
              ),
            ]
          : []),
      ];
    }
    return [];
  });

  /** "Ø Platzierung: erfasst seit 17.07.2026" - je Schnitt die erste Partie mit Wert. */
  readonly since = computed<{ label: string; date: string }[]>(() => {
    const locale = this.i18n.lang() === 'de' ? 'de-DE' : 'en-US';
    const entry = (label: string, iso: string | null) =>
      iso ? [{ label: this.i18n.t(label), date: new Date(iso).toLocaleDateString(locale) }] : [];
    const s = this.summary();
    if (s) {
      return [
        ...entry('stats.performance.avgPlacement', s.placementSince),
        ...entry('stats.performance.avgWinTurn', s.winTurnSince),
        ...(this.showDuration() ? entry('stats.performance.avgDuration', s.durationSince) : []),
      ];
    }
    const o = this.overall();
    if (o) {
      return [
        ...entry('stats.performance.avgTurn', o.turnSince),
        ...(this.showDuration() ? entry('stats.performance.avgDuration', o.durationSince) : []),
      ];
    }
    return [];
  });

  /** Nur Siegarten mit Treffern, "Unbekannt" zuletzt - Nullzeilen wären reines Rauschen. */
  readonly conditions = computed(() => (this.winConditions() ?? []).filter((w) => w.count > 0));
  /** Siegarten als Balkendiagramm - "Anderes" (ohne Angabe) leiser, es ist eine Lücke, kein Ergebnis. */
  readonly conditionChart = computed<BarChartDatum[]>(() =>
    this.conditions().map((w) => ({
      label: this.i18n.t('stats.winCondition.' + w.condition),
      value: w.count,
      ...(w.condition === 'other' ? { color: 'var(--series-neutral)' } : {}),
    })),
  );
}
