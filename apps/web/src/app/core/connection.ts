import { HttpClient, type HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';

const PROBE_MS = [3_000, 10_000, 30_000];

/** Whether the server can be reached. The browser only knows about the network of the device. */
@Injectable({ providedIn: 'root' })
export class Connection {
  readonly #http = inject(HttpClient);
  /** `down`: there is a network, and the service does not answer. */
  readonly state = signal<'online' | 'offline' | 'down'>(navigator.onLine ? 'online' : 'offline');
  readonly online = computed(() => this.state() === 'online');
  /** How every notice about it starts. */
  readonly problem = computed(() =>
    this.state() === 'offline' ? 'Sin conexión.' : 'El servicio no responde.',
  );
  /** It is back: what was not up to date can be asked again. */
  readonly back = new Subject<void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #probes = 0;

  constructor() {
    addEventListener('offline', () => this.#lost('offline'));
    addEventListener('online', () => this.probe());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !this.online()) this.probe();
    });
    if (!this.online()) this.#wait();
  }

  /** Any answer of the app, also one that says no, means that it is there. */
  answered(): void {
    if (this.online()) return;
    clearTimeout(this.#timer);
    this.#probes = 0;
    this.state.set('online');
    this.back.next();
  }

  failed({ status, error }: HttpErrorResponse): void {
    if (status === 0) this.#lost(navigator.onLine ? 'down' : 'offline');
    // Another service being down is not a problem of the connection.
    else if (
      [502, 503, 504].includes(status) &&
      (error as { error?: string } | null)?.error !== 'provider_down'
    ) {
      this.#lost('down');
    } else if (status < 500) this.answered();
  }

  /** Its answer goes through the interceptor, which tells how it went. */
  probe(): void {
    clearTimeout(this.#timer);
    this.#http.get('/api/health').subscribe({ error: () => undefined });
  }

  #lost(state: 'offline' | 'down'): void {
    this.state.set(state);
    this.#wait();
  }

  #wait(): void {
    clearTimeout(this.#timer);
    const delay = PROBE_MS[Math.min(this.#probes++, PROBE_MS.length - 1)];
    this.#timer = setTimeout(() => {
      // Coming back to the app asks at once.
      if (!document.hidden) this.probe();
    }, delay);
  }
}
