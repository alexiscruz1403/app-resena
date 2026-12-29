import { Component, effect, inject, Injectable, signal, viewChild } from '@angular/core';
import { Dialog } from './dialog';

interface Question {
  heading: string;
  text: string[];
  action: string;
  danger?: boolean;
}

/** Asks before something that can not be undone. */
@Injectable({ providedIn: 'root' })
export class Confirm {
  readonly question = signal<Question | null>(null);
  #resolve: ((yes: boolean) => void) | undefined;

  ask(question: Question): Promise<boolean> {
    this.answer(false);
    this.question.set(question);
    return new Promise((resolve) => (this.#resolve = resolve));
  }

  answer(yes: boolean): void {
    this.question.set(null);
    this.#resolve?.(yes);
    this.#resolve = undefined;
  }
}

/** Once, next to the whole app. */
@Component({
  selector: 'app-confirm',
  imports: [Dialog],
  template: `@if (confirm.question(); as question) {
    <app-dialog [heading]="question.heading" (closed)="confirm.answer(accepted)">
      @for (paragraph of question.text; track $index) {
        <p>{{ paragraph }}</p>
      }
      <div class="flex flex-wrap justify-end gap-2.5">
        <button type="button" class="btn" (click)="close(false)">Cancelar</button>
        <button
          type="button"
          class="btn"
          [class]="question.danger ? 'btn-danger' : 'btn-primary'"
          (click)="close(true)"
        >
          {{ question.action }}
        </button>
      </div>
    </app-dialog>
  }`,
})
export class ConfirmDialog {
  protected readonly confirm = inject(Confirm);
  protected accepted = false;
  private readonly dialog = viewChild(Dialog);

  constructor() {
    effect(() => {
      this.accepted = false;
      this.dialog()?.open();
    });
  }

  /** Closing it first gives the focus back to the button that asked. */
  protected close(accepted: boolean): void {
    this.accepted = accepted;
    this.dialog()?.close();
  }
}
