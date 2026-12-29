import { DestroyRef, inject, type Signal, signal } from '@angular/core';

/** The width where a record has room for the score card on its side: `lg` in styles.css. */
export const WIDE = '(width >= 1000px)';
export const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** Needs an injection context. */
export function mediaQuery(query: string): Signal<boolean> {
  const list = matchMedia(query);
  const matches = signal(list.matches);
  const update = () => matches.set(list.matches);
  list.addEventListener('change', update);
  inject(DestroyRef).onDestroy(() => list.removeEventListener('change', update));
  return matches.asReadonly();
}
