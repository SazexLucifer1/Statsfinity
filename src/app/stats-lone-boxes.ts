import { DestroyRef } from '@angular/core';

/**
 * Statistik-Raster ohne Lücken (Rückmeldung des Users, 17.12.2026): Welche Kästen eine Ansicht hat,
 * hängt von den Daten ab, und eine ungerade Zahl ließ neben dem letzten Kasten eine leere Hälfte.
 * Ein Kasten, der allein in seiner Reihe steht, bekommt die Klasse `stats-lone-wide` und geht
 * über die ganze Breite (Stil in src/styles/_stats-boxes.scss). Die Kästen eingebetteter Bausteine
 * mit display: contents (match-insights, performance-stats …) zählen mit.
 */
export function watchLoneBoxes(host: HTMLElement, destroyRef: DestroyRef): void {
  if (typeof ResizeObserver === 'undefined') return;
  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      fillLoneBoxes(host);
    });
  };
  const resize = new ResizeObserver(schedule);
  const mutations = new MutationObserver(schedule);
  resize.observe(host);
  mutations.observe(host, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-chapter-view'],
  });
  destroyRef.onDestroy(() => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    mutations.disconnect();
  });
}

function fillLoneBoxes(host: HTMLElement): void {
  if (getComputedStyle(host).display !== 'grid') {
    for (const box of host.querySelectorAll('.stats-lone-wide'))
      box.classList.remove('stats-lone-wide');
    return;
  }
  const inGrid = (el: HTMLElement): boolean => {
    for (let p = el.parentElement; p && p !== host; p = p.parentElement) {
      if (getComputedStyle(p).display !== 'contents') return false;
    }
    return true;
  };
  const boxes = [...host.querySelectorAll<HTMLElement>('section.glass-card')].filter(inGrid);
  for (const box of boxes) box.classList.remove('stats-lone-wide');
  const rows = new Map<number, HTMLElement[]>();
  for (const box of boxes) {
    if (box.getClientRects().length === 0) continue;
    const top = Math.round(box.getBoundingClientRect().top);
    rows.set(top, [...(rows.get(top) ?? []), box]);
  }
  const full = host.clientWidth * 0.75;
  for (const row of rows.values()) {
    if (row.length === 1 && row[0].getBoundingClientRect().width < full) {
      row[0].classList.add('stats-lone-wide');
    }
  }
}
