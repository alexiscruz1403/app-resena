import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  type OnDestroy,
  output,
  signal,
} from '@angular/core';
import type { FollowState, Person } from '@vynlist/shared';
import { Social } from '../../core/social';
import { Confirm } from '../../shared/confirm';
import { messageOf } from '../../shared/forms';
import { Icon, type IconName } from '../../shared/icon';
import { Toasts } from '../../shared/toasts';

/** Follow, ask to follow, cancel the request and stop following. */
@Component({
  selector: 'app-follow-button',
  imports: [Icon],
  template: `<button
    type="button"
    class="btn"
    [class]="style()"
    [attr.aria-label]="view().label"
    [disabled]="busy()"
    (click)="press()"
  >
    <app-icon [name]="view().icon" [size]="18" />{{ view().text }}
  </button>`,
})
export class FollowButton implements OnDestroy {
  readonly person = input.required<Pick<Person, 'username' | 'name' | 'isPublic' | 'follow'>>();
  readonly onHero = input(false);
  readonly changed = output<FollowState>();

  readonly #social = inject(Social);
  readonly #toasts = inject(Toasts);
  readonly #confirm = inject(Confirm);
  protected readonly busy = signal(false);
  #gone = false;
  readonly #state = linkedSignal(() => this.person().follow);

  protected readonly view = computed((): { text: string; icon: IconName; label: string } => {
    const { name, isPublic } = this.person();
    switch (this.#state()) {
      case 'following':
        return { text: 'Siguiendo', icon: 'done', label: `Siguiendo. Dejar de seguir a ${name}` };
      case 'pending':
        return {
          text: 'Solicitud enviada',
          icon: 'clock',
          label: `Solicitud enviada. Cancelar la solicitud a ${name}`,
        };
      default:
        return isPublic
          ? { text: 'Seguir', icon: 'follow', label: `Seguir a ${name}` }
          : { text: 'Pedir seguir', icon: 'lock', label: `Pedir seguir a ${name}` };
    }
  });
  protected readonly style = computed(() => {
    const main = this.#state() === 'none';
    if (this.onHero()) return main ? 'btn-on-hero' : 'bg-highlight text-on-violet';
    return main ? 'btn-primary' : '';
  });

  ngOnDestroy(): void {
    this.#gone = true;
  }

  protected async press(): Promise<void> {
    const { username, name, isPublic } = this.person();
    const before = this.#state();
    if (before === 'none') return this.#follow();
    if (before === 'following' && !isPublic) {
      const sure = await this.#confirm.ask({
        heading: `¿Dejar de seguir a ${name}?`,
        text: [
          'Su perfil es privado. Para volver a verlo vas a tener que mandarle otra solicitud.',
        ],
        action: 'Dejar de seguir',
      });
      if (!sure) return;
    }
    await this.#do(async () => {
      await this.#social.unfollow(username);
      this.#set('none');
      this.#toasts.show(
        before === 'pending' ? 'Solicitud cancelada' : `Dejaste de seguir a ${name}`,
        before === 'pending' || isPublic ? () => void this.#follow() : undefined,
      );
    });
  }

  #follow(): Promise<void> {
    const { username, name } = this.person();
    return this.#do(async () => {
      const state = await this.#social.follow(username);
      this.#set(state);
      this.#toasts.show(
        state === 'following' ? `Seguís a ${name}` : `Le enviaste una solicitud a ${name}`,
      );
    });
  }

  /** Undoing also works from another page. */
  #set(state: FollowState): void {
    if (this.#gone) return;
    this.#state.set(state);
    this.changed.emit(state);
  }

  async #do(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    try {
      await action();
    } catch (error) {
      this.#toasts.show(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }
}
