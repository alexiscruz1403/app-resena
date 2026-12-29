import { inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Connection } from './connection';

/** What a page does when the connection is back. Needs an injection context. */
export function onBack(run: () => void): void {
  inject(Connection).back.pipe(takeUntilDestroyed()).subscribe(run);
}
