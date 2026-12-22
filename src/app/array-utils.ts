/**
 * Teilt ein Array in Päckchen auf - nötig für Supabase-Filter wie `.in(...)`, die bei sehr vielen
 * IDs (z.B. hunderte Matches aus einem Excel-Import) sonst eine zu lange Anfrage-URL erzeugen und
 * mit "Bad Request" fehlschlagen.
 */
export function chunk<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

/** Höchstzahl Zeilen, die PostgREST je Anfrage liefert - mehr schneidet es ohne Fehlermeldung ab. */
const DB_PAGE_SIZE = 1000;

/**
 * Lädt alle Zeilen einer Abfrage seitenweise. `page` baut die Abfrage mit .range(from, to) und
 * einer eindeutigen Sortierung (sonst können Zeilen doppelt kommen oder fehlen).
 */
export async function fetchAllRows(
  page: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>,
): Promise<{ data: any[] | null; error: any }> {
  const rows: any[] = [];
  for (let from = 0; ; from += DB_PAGE_SIZE) {
    const { data, error } = await page(from, from + DB_PAGE_SIZE - 1);
    if (error || !data) return { data: null, error };
    rows.push(...data);
    if (data.length < DB_PAGE_SIZE) return { data: rows, error: null };
  }
}

/** Kleine Pause - nötig zwischen vielen aufeinanderfolgenden Scryfall-Anfragen, sonst greift deren Rate-Limit (429). */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Normalisiert einen Kartennamen für den Vergleich zwischen zwei Quellen (z.B. gespeicherter
 * Deck-Kartenname vs. von Scryfall zurückgelieferter Name) - vereinheitlicht verschiedene
 * Apostroph-Zeichen (’ ‘ ´ `) auf ein gerades Apostroph ('). Nötig, weil ein reiner
 * lowercase-Stringvergleich sonst Karten mit Apostroph im Namen (z.B. "Dovin's Veto") verpassen
 * kann, falls eine der beiden Quellen eine andere Unicode-Variante verwendet.
 */
export function normalizeCardName(name: string): string {
  return name.toLowerCase().replace(/[’‘´`]/g, "'");
}

/** Fisher-Yates - liefert eine neu gemischte Kopie, mutiert das Original nicht. */
export function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
