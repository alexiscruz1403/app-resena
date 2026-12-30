import { Component, DestroyRef, inject, output, signal } from '@angular/core';

const HOLD_MS = 1200;

/** Asks to keep it pressed instead of opening a dialog. */
@Component({
  selector: 'button[appHold]',
  host: {
    type: 'button',
    class: 'btn',
    '[class.holding]': 'holding()',
    '(pointerdown)': 'press($event)',
    '(pointermove)': 'move($event)',
    '(pointerup)': 'release()',
    '(pointercancel)': 'release()',
    '(blur)': 'release()',
    '(keyup)': 'release()',
    '(keydown.space)': 'key($event)',
    '(keydown.enter)': 'key($event)',
    '(contextmenu)': '$event.preventDefault()',
    '(click)': 'click($event)',
  },
  styles: `
    :host {
      position: relative;
      overflow: hidden;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
    }
    :host(:not(:disabled)) {
      color: var(--color-error);
    }
    .hold-fill {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      background: var(--color-error);
      clip-path: inset(0 100% 0 0);
      color: var(--color-on-error);
      transition: clip-path 200ms var(--ease-out);
    }
    :host(.holding) .hold-fill {
      clip-path: inset(0);
      transition: clip-path 1.2s linear;
    }
    @media (prefers-reduced-motion: reduce) {
      .hold-fill {
        transition: none;
      }
    }
  `,
  template: `<span><ng-content /></span>
    <span class="hold-fill" aria-hidden="true">Mantené: borrar</span>`,
})
export class HoldButton {
  readonly held = output();
  protected readonly holding = signal(false);
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.#timer));
  }

  protected press(event: PointerEvent): void {
    if (event.button) return;
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    this.#begin();
  }
  protected key(event: Event): void {
    event.preventDefault();
    this.#begin();
  }
  protected move(event: PointerEvent): void {
    const box = (event.currentTarget as Element).getBoundingClientRect();
    const inside =
      event.clientX >= box.left &&
      event.clientX <= box.right &&
      event.clientY >= box.top &&
      event.clientY <= box.bottom;
    if (!inside) this.release();
  }
  protected release(): void {
    clearTimeout(this.#timer);
    this.holding.set(false);
  }
  /** A screen reader cannot hold it: it presses with a click that has no pointer. */
  protected click(event: MouseEvent): void {
    if (event.detail === 0) this.held.emit();
  }

  #begin(): void {
    if (this.holding()) return;
    this.holding.set(true);
    this.#timer = setTimeout(() => {
      this.release();
      this.held.emit();
    }, HOLD_MS);
  }
}
