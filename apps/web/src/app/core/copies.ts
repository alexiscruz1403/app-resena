import {
  HttpBackend,
  type HttpErrorResponse,
  type HttpInterceptorFn,
  HttpRequest,
  HttpResponse,
} from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { catchError, filter, firstValueFrom, from, of, switchMap, tap, throwError } from 'rxjs';
import { Connection } from './connection';
import type { Copy } from './database';
import { LocalDb } from './local-db';
import { localSetting } from './local-setting';

const SIGN_OUT = '/api/auth/sign-out';
/** The person signed out without a connection, and the server does not know. */
const leaving = localSetting('leaving');

/** Answers that are in the device, for when the server can not give them. */
@Injectable({ providedIn: 'root' })
export class Copies {
  readonly #db = inject(LocalDb);
  readonly #backend = inject(HttpBackend);
  readonly #shown = signal<ReadonlyMap<string, string>>(new Map());

  /** When the copy that is on the screen was downloaded. Undefined if it is not a copy. */
  dateOf(url: string): string | undefined {
    return this.#shown().get(url);
  }

  async find(url: string): Promise<Copy | undefined> {
    try {
      const copies = await (await this.#db.open()).copies.where({ url }).sortBy('date');
      const copy = copies.at(-1);
      if (copy) this.#shown.update((shown) => new Map(shown).set(url, copy.date));
      return copy;
    } catch {
      return undefined;
    }
  }

  answered(url: string): void {
    if (!this.#shown().has(url)) return;
    this.#shown.update((shown) => new Map([...shown].filter(([other]) => other !== url)));
  }

  /** Always there, whoever is in. */
  async keep(url: string, body: unknown): Promise<void> {
    try {
      const database = await this.#db.open();
      await database.copies.put({ source: 'app', url, body, date: new Date().toISOString() });
    } catch {
      // It works the same with a connection.
    }
  }

  leaveLater(): void {
    leaving.set('1');
  }

  /** Before any other request, which would go in with the session that was left. */
  async finishLeaving(): Promise<void> {
    if (!leaving.get()) return;
    try {
      await firstValueFrom(
        this.#backend
          .handle(new HttpRequest('POST', SIGN_OUT, null))
          .pipe(filter((event) => event instanceof HttpResponse)),
      );
    } catch (error) {
      const { status } = error as HttpErrorResponse;
      if (status === 0 || status >= 500) throw error;
    }
    leaving.clear();
  }
}

export const copiesInterceptor: HttpInterceptorFn = (request, next) => {
  const connection = inject(Connection);
  const copies = inject(Copies);
  const url = request.urlWithParams;
  const answer = leaving.get()
    ? from(copies.finishLeaving()).pipe(switchMap(() => next(request)))
    : next(request);
  return answer.pipe(
    tap((event) => {
      if (!(event instanceof HttpResponse)) return;
      copies.answered(url);
      if (url === '/api/health') void copies.keep(url, event.body);
      connection.answered();
    }),
    catchError((error: HttpErrorResponse) => {
      connection.failed(error);
      if (request.method !== 'GET' || (error.status !== 0 && error.status < 500)) {
        return throwError(() => error);
      }
      return from(copies.find(url)).pipe(
        switchMap((copy) =>
          copy
            ? of(new HttpResponse({ status: 200, url, body: copy.body }))
            : throwError(() => error),
        ),
      );
    }),
  );
};
