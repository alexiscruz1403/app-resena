import { httpResource } from '@angular/common/http';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import type { FollowState, HiddenList, Profile as ProfileData } from '@vinlist/shared';
import { AppState } from '../../core/app-state';
import { Connection } from '../../core/connection';
import { Copies } from '../../core/copies';
import { KeptLists } from '../../core/kept-lists';
import { Notices } from '../../core/notices';
import { onBack } from '../../core/on-back';
import { Reporting } from '../../core/reporting';
import { Session } from '../../core/session';
import { Social } from '../../core/social';
import { Avatar } from '../../shared/avatar';
import { Confirm } from '../../shared/confirm';
import { DetailBar } from '../../shared/detail-bar';
import { messageOf } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { LoadError, NotFound, OfflineNotice } from '../../shared/notices';
import { SkeletonDetail } from '../../shared/skeleton';
import { formatRecent, pluralize } from '../../shared/text';
import { Toasts } from '../../shared/toasts';
import { FollowButton } from '../people/follow-button';
import { ReviewFeed } from '../reviews/review-feed';
import { FollowRequests } from './follow-requests';
import { RankedList } from './ranked-list';
import { ShareProfile } from './share-profile';

@Component({
  selector: 'app-profile',
  imports: [
    Avatar,
    DetailBar,
    FollowButton,
    FollowRequests,
    Icon,
    LoadError,
    NotFound,
    OfflineNotice,
    RankedList,
    ReviewFeed,
    RouterLink,
    ShareProfile,
    SkeletonDetail,
  ],
  styleUrl: '../../shared/scene.css',
  templateUrl: './profile.html',
})
export class Profile {
  readonly username = input.required<string>();

  readonly #lists = inject(KeptLists);
  protected readonly returning = this.#lists.returning();
  /** What was here before, when the person goes back. */
  readonly #kept = linkedSignal<string, ProfileData | undefined>({
    source: this.username,
    computation: (username, previous) =>
      !previous && this.returning ? this.#lists.get(`profile:${username}`) : undefined,
  });
  protected readonly profile = httpResource<ProfileData>(() =>
    this.#kept() ? undefined : `/api/profiles/${encodeURIComponent(this.username())}`,
  );
  protected readonly data = computed(
    () => this.#kept() ?? (this.profile.hasValue() ? this.profile.value() : undefined),
  );
  readonly #me = inject(Session).me;
  /** Known before it loads: the own one is in the navigation, so it needs no way back. */
  protected readonly own = computed(() => this.#me()?.username === this.username());
  protected readonly isMine = computed(() => {
    const p = this.data();
    return p?.access === 'full' && p.isMe;
  });
  protected readonly notFound = computed(() => [400, 404].includes(this.profile.statusCode() ?? 0));
  protected readonly about = computed(() => {
    const p = this.data()!;
    if (p.access === 'blocked') return '';
    const hidden = p.access === 'full' && p.hidden;
    return `${hidden ? ', perfil oculto' : ''}${p.followsMe ? ', te sigue' : ''}`;
  });
  protected readonly isPrivate = computed(() => {
    const p = this.data();
    return p?.access === 'limited' || (p?.access === 'full' && !p.isPublic);
  });
  /** What the follow button needs. */
  protected readonly person = computed(() => {
    const p = this.data()!;
    return {
      username: p.username,
      name: p.name,
      isPublic: p.access === 'full' && p.isPublic,
      follow: p.access === 'blocked' ? ('none' as const) : p.follow,
    };
  });
  protected readonly historyUrl = computed(
    () => `/api/profiles/${encodeURIComponent(this.username())}/reviews`,
  );

  readonly #hidden = httpResource<HiddenList>(() => (this.isMine() ? '/api/me/hidden' : undefined));
  protected readonly hiddenText = computed(() => {
    const items = this.#hidden.hasValue() ? this.#hidden.value().items : [];
    if (!items.length) return '';
    if (items.some(({ kind }) => kind === 'profile')) return 'La administración ocultó tu perfil.';
    return `La administración ocultó ${pluralize(items.length, 'publicación tuya', 'publicaciones tuyas')}.`;
  });
  protected readonly notices = inject(Notices).current;
  protected readonly catalog = inject(AppState).catalog;
  protected readonly reporting = inject(Reporting);
  protected readonly pluralize = pluralize;
  protected readonly busy = signal(false);
  protected readonly share = viewChild(ShareProfile);
  readonly #copies = inject(Copies);
  readonly #connection = inject(Connection);
  protected readonly offline = computed(() => {
    const url = `/api/profiles/${encodeURIComponent(this.username())}`;
    const date = this.#kept() ? undefined : this.#copies.dateOf(url);
    if (date) return `Este perfil se descargó ${formatRecent(date)}.`;
    return this.#connection.online() ? '' : 'Puede haber cambios más nuevos.';
  });
  readonly #social = inject(Social);
  readonly #confirm = inject(Confirm);
  readonly #toasts = inject(Toasts);

  constructor() {
    onBack(() => this.reload());
    const title = inject(Title);
    // The resource is already empty when the page is destroyed.
    let shown: ProfileData | undefined;
    effect(() => {
      shown = this.data();
      if (shown) title.setTitle(`${shown.name} · Vinlist`);
    });
    inject(DestroyRef).onDestroy(() => {
      if (shown?.username === this.username()) {
        this.#lists.keep(`profile:${shown.username}`, shown);
      }
    });
  }

  protected reload(): void {
    if (this.#kept()) this.#kept.set(undefined);
    else this.profile.reload();
  }

  /** The content only changes with a private profile, but the number of followers always does. */
  protected followed(state: FollowState): void {
    const p = this.data();
    if (p && p.access !== 'blocked' && p.follow !== state) this.reload();
  }

  protected async block(): Promise<void> {
    const { username, name } = this.data()!;
    const sure = await this.#confirm.ask({
      heading: `¿Bloquear a ${name}?`,
      text: [
        'No va a poder ver tu perfil, tus reseñas, tus “me gusta” ni tus comentarios. Vos tampoco vas a ver los suyos.',
        'Dejan de seguirse, y eso no vuelve al desbloquear. No le avisamos. Tus puntajes siguen contando en los promedios, sin tu nombre.',
      ],
      action: 'Bloquear',
      danger: true,
    });
    if (sure) await this.#do(() => this.#social.block(username), `Bloqueaste a ${name}`);
  }

  protected async unblock(): Promise<void> {
    const { username, name } = this.data()!;
    await this.#do(() => this.#social.unblock(username), `Desbloqueaste a ${name}`);
  }

  async #do(action: () => Promise<void>, done: string): Promise<void> {
    this.busy.set(true);
    try {
      await action();
      this.#toasts.show(done);
      this.reload();
    } catch (error) {
      this.#toasts.show(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }
}
