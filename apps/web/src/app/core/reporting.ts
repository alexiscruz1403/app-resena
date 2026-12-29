import { Injectable, signal } from '@angular/core';
import type { ReportKind } from '@vynlist/shared';

export interface Reported {
  kind: ReportKind;
  /** Of a profile, its username. */
  id: string;
  /** Of its author. */
  name: string;
}

/** What is being reported, for the only dialog of the app. */
@Injectable({ providedIn: 'root' })
export class Reporting {
  readonly target = signal<Reported | null>(null);
}
