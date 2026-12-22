import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';

/**
 * Seitlich wischbarer Bereich, der zeigt, dass rechts noch etwas kommt: Solange sich weiter
 * wischen lässt, trägt er `more-right`, und sein rechter Rand läuft weich aus (Stil
 * `.scroll-fade` in styles/_stats-boxes.scss). Per Klasse statt reinem CSS, weil der Rand am
 * Ende der Tabelle wieder voll zu sehen sein muss.
 */
@Directive({ selector: '[appScrollFade]', host: { class: 'scroll-fade' } })
export class ScrollFade {
  constructor() {
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const update = () =>
      el.classList.toggle('more-right', el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    el.addEventListener('scroll', update, { passive: true });
    if (typeof ResizeObserver === 'undefined') return;
    // Auch den Inhalt beobachten: Die Tabelle wird breiter, wenn Stufen oder Namen dazukommen.
    const resize = new ResizeObserver(update);
    resize.observe(el);
    queueMicrotask(() => {
      if (el.firstElementChild) resize.observe(el.firstElementChild);
    });
    inject(DestroyRef).onDestroy(() => resize.disconnect());
  }
}
