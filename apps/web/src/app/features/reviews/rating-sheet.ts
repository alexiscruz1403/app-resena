import { afterNextRender, Component, type ElementRef, output, viewChild } from '@angular/core';

/** The score card on a phone. It closes by dragging it down, far enough or fast enough. */
@Component({
  selector: 'app-rating-sheet',
  host: { class: 'contents' },
  styles: `
    .sheet {
      width: min(32rem, 100%);
      max-width: 100%;
      max-height: 94dvh;
      margin: auto auto 0;
      border-radius: var(--radius-panel) var(--radius-panel) 0 0;
      background: var(--color-surface);
      padding-bottom: env(safe-area-inset-bottom);
      color: var(--color-ink);
      overflow-y: auto;
      overscroll-behavior: contain;
      transform: translateY(100%);
      transition:
        transform 280ms var(--ease-out),
        overlay 280ms allow-discrete,
        display 280ms allow-discrete;
    }
    .sheet[open] {
      transform: none;
      transition-duration: 380ms;
    }
    @starting-style {
      .sheet[open] {
        transform: translateY(100%);
      }
    }
    .sheet-handle {
      display: grid;
      height: 1.5rem;
      place-items: center;
      cursor: grab;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
    }
    .sheet-handle::after {
      width: 2.5rem;
      height: 5px;
      border-radius: 9px;
      background: var(--color-border);
      content: '';
    }
    @media (prefers-reduced-motion: reduce) {
      .sheet,
      .sheet[open] {
        transform: none;
        transition: none;
      }
    }
  `,
  template: `<dialog
    #dialog
    class="sheet"
    aria-label="Puntuar"
    (close)="hide()"
    (pointerdown)="grab($event)"
    (pointermove)="drag($event)"
    (pointerup)="release($event)"
    (pointercancel)="release($event)"
  >
    <div class="sheet-handle" aria-hidden="true"></div>
    <ng-content />
  </dialog>`,
})
export class RatingSheet {
  readonly closed = output();
  /** Once it is out of sight, so it does not go away empty. */
  readonly hidden = output();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  #from: number | undefined;
  #offset = 0;
  #last = { time: 0, y: 0, speed: 0 };

  constructor() {
    // The dark part around it. With the keyboard, Escape does the same.
    afterNextRender(() => {
      const dialog = this.dialog().nativeElement;
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) this.close();
      });
    });
  }

  open(): void {
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) dialog.showModal();
  }
  close(): void {
    this.dialog().nativeElement.close();
  }

  protected hide(): void {
    this.closed.emit();
    setTimeout(() => {
      if (!this.dialog().nativeElement.open) this.hidden.emit();
    }, 300);
  }

  protected grab(event: PointerEvent): void {
    const target = event.target as Element;
    if (!target.closest('.sheet-handle, .rating-head header') || target.closest('button')) return;
    const dialog = this.dialog().nativeElement;
    this.#from = event.clientY;
    this.#offset = 0;
    this.#last = { time: event.timeStamp, y: event.clientY, speed: 0 };
    dialog.setPointerCapture(event.pointerId);
    dialog.style.transition = 'none';
  }

  protected drag(event: PointerEvent): void {
    if (this.#from === undefined) return;
    this.#offset = Math.max(0, event.clientY - this.#from);
    const time = event.timeStamp - this.#last.time;
    if (time > 0) {
      const speed = (event.clientY - this.#last.y) / time;
      this.#last = { time: event.timeStamp, y: event.clientY, speed };
    }
    this.dialog().nativeElement.style.transform = `translateY(${this.#offset}px)`;
  }

  protected release(event: PointerEvent): void {
    if (this.#from === undefined) return;
    const dialog = this.dialog().nativeElement;
    this.#from = undefined;
    dialog.style.transition = '';
    const speed = event.timeStamp - this.#last.time > 50 ? 0 : this.#last.speed;
    const far = this.#offset > dialog.offsetHeight * 0.4;
    if (event.type === 'pointerup' && (far || (speed > 0.4 && this.#offset > 0))) this.close();
    // From where the finger left it, not from the start.
    void dialog.offsetWidth;
    dialog.style.transform = '';
  }
}
