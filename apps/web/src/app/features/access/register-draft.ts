import { Injectable, signal } from '@angular/core';

const empty = () => ({ name: '', username: '', email: '', password: '', terms: false });

/** Reading the terms and coming back does not lose what was written (LEG-1). Only in memory. */
@Injectable({ providedIn: 'root' })
export class RegisterDraft {
  readonly model = signal(empty());
  clear(): void {
    this.model.set(empty());
  }
}
