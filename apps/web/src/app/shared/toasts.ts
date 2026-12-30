import { Component, inject, Injectable, signal } from '@angular/core';

interface Toast {
  text: string;
  undo?: (() => void) | undefined;
}

@Injectable({ providedIn: 'root' })
export class Toasts {
  readonly current = signal<Toast | null>(null);
  #timer: ReturnType<typeof setTimeout> | undefined;

  show(text: string, undo?: () => void): void {
    clearTimeout(this.#timer);
    this.current.set({ text, undo });
    // Undoing takes longer than reading.
    this.#timer = setTimeout(() => this.current.set(null), undo ? 10_000 : 5_000);
  }

  undo(): void {
    const toast = this.current();
    clearTimeout(this.#timer);
    this.current.set(null);
    toast?.undo?.();
  }
}

@Component({
  selector: 'app-toasts',
  host: {
    class:
      'pointer-events-none fixed inset-x-0 bottom-[calc(6.75rem+env(safe-area-inset-bottom))] z-20 grid justify-items-center px-4 lg:bottom-6',
    role: 'status',
  },
  template: `@if (toasts.current(); as toast) {
    <div
      class="toast pointer-events-auto flex min-h-12 items-center gap-2 rounded-full bg-toast px-5 py-1.5 text-on-toast"
    >
      <span>{{ toast.text }}</span>
      @if (toast.undo) {
        <button
          type="button"
          class="min-h-11 px-3 font-semibold underline underline-offset-4"
          (click)="toasts.undo()"
        >
          Deshacer
        </button>
      }
    </div>
  }`,
})
export class ToastRegion {
  protected readonly toasts = inject(Toasts);
}
