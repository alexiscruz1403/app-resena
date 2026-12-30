import {
  HttpClient,
  type HttpErrorResponse,
  type HttpInterceptorFn,
  httpResource,
} from '@angular/common/http';
import { computed, inject, Injectable, Injector } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import {
  type CanActivateFn,
  type CanMatchFn,
  Router,
  type RouterStateSnapshot,
} from '@angular/router';
import type { Me, SessionResponse } from '@vinlist/shared';
import { catchError, filter, firstValueFrom, map, take, throwError } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class Session {
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly state = httpResource<SessionResponse>(() => '/api/auth/session');
  /** Null for a visitor, and also while the API does not answer. */
  readonly me = computed(() => (this.state.hasValue() ? this.state.value().me : null));

  set(me: Me | null): void {
    this.state.set({ me });
  }

  /** After signing in. */
  async refresh(): Promise<void> {
    this.state.set(await firstValueFrom(this.#http.get<SessionResponse>('/api/auth/session')));
  }

  /** The connection is back, and the session that was shown came from the device. */
  async revalidate(): Promise<void> {
    const before = this.me();
    const { me } = await firstValueFrom(this.#http.get<SessionResponse>('/api/auth/session'));
    if (JSON.stringify(me) === JSON.stringify(before)) return;
    this.set(me);
    if (before && !me) await this.closed();
  }

  /** It ended somewhere else. */
  closed(): Promise<boolean> {
    const next = this.#router.url;
    return this.#router.navigate(['/login'], { queryParams: { next, notice: 'closed' } });
  }

  async signOut(): Promise<void> {
    await firstValueFrom(this.#http.post('/api/auth/sign-out', null));
    this.set(null);
    await this.#router.navigate(['/login']);
  }
}

type Decision = ReturnType<Router['createUrlTree']> | true;

/** With the API down it goes home, which explains the problem and lets the person retry. */
function decide(allow: (me: Me | null, router: Router, url: string) => Decision): CanActivateFn {
  return (_route, { url }: RouterStateSnapshot) => {
    const session = inject(Session);
    const router = inject(Router);
    return toObservable(session.state.status).pipe(
      filter((status) => status === 'resolved' || status === 'local' || status === 'error'),
      take(1),
      map((status) =>
        status === 'error' ? router.createUrlTree(['/']) : allow(session.me(), router, url),
      ),
    );
  };
}

const enter = (me: Me | null, router: Router, url: string): Decision => {
  if (!me) return router.createUrlTree(['/login'], { queryParams: { next: url } });
  return (
    me.termsAccepted || router.createUrlTree(['/accept-terms'], { queryParams: { next: url } })
  );
};

export const memberGuard = decide(enter);
export const adminGuard = decide((me, router, url) =>
  me?.role === 'user' ? router.createUrlTree(['/']) : enter(me, router, url),
);
/** Signing in or registering makes no sense for someone who is already in. */
export const guestGuard = decide((me, router) => (me ? router.createUrlTree(['/']) : true));
/** Only to accept the terms, so it does not ask for them. */
export const signedInGuard = decide((me, router) => (me ? true : router.createUrlTree(['/login'])));

/** Without a session, a shared profile has its own page. */
export const visitorMatch: CanMatchFn = () => {
  const session = inject(Session);
  return toObservable(session.state.status).pipe(
    filter((status) => status === 'resolved' || status === 'local' || status === 'error'),
    take(1),
    map((status) => status !== 'error' && !session.me()),
  );
};

/** The session can end, or the terms change, while the app is open. */
export const sessionInterceptor: HttpInterceptorFn = (request, next) => {
  const router = inject(Router);
  // Asked for later: the session itself starts with a request.
  const injector = inject(Injector);
  return next(request).pipe(
    catchError((error: HttpErrorResponse) => {
      const session = injector.get(Session);
      const code = (error.error as { error?: string } | null)?.error;
      if (code === 'unauthenticated' && session.me()) {
        session.set(null);
        void session.closed();
      } else if (code === 'terms_required') {
        const me = session.me();
        if (me) session.set({ ...me, termsAccepted: false });
        void router.navigate(['/accept-terms'], { queryParams: { next: router.url } });
      }
      return throwError(() => error);
    }),
  );
};
