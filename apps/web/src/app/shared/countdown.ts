import { DestroyRef, inject, signal } from '@angular/core';

/** Seconds left to be able to ask again. By the clock, so it is right after the phone sleeps. */
export class Countdown {
  readonly left = signal(0);
  #until = 0;

  constructor() {
    const timer = setInterval(() => this.#update(), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  start(seconds: number): void {
    this.#until = Date.now() + seconds * 1000;
    this.#update();
  }

  #update(): void {
    this.left.set(Math.max(0, Math.ceil((this.#until - Date.now()) / 1000)));
  }
}
