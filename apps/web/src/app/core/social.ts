import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { FollowResponse, FollowState } from '@vinlist/shared';
import { firstValueFrom } from 'rxjs';
import { KeptLists } from './kept-lists';
import { Notices } from './notices';
import { Saved } from './saved';

/** Follows and blocks. They change what the person can see, so what is kept is not good afterwards. */
@Injectable({ providedIn: 'root' })
export class Social {
  readonly #http = inject(HttpClient);
  readonly #lists = inject(KeptLists);
  readonly #notices = inject(Notices);
  readonly #saved = inject(Saved);

  /** A private profile gets a request instead. */
  async follow(username: string): Promise<FollowState> {
    const { follow } = await firstValueFrom(
      this.#http.put<FollowResponse>(`/api/following/${username}`, null),
    );
    this.#forget();
    return follow;
  }
  /** Also cancels a request. */
  unfollow(username: string): Promise<void> {
    return this.#change('DELETE', `following/${username}`);
  }
  accept(username: string): Promise<void> {
    return this.#change('PUT', `follow-requests/${username}`);
  }
  reject(username: string): Promise<void> {
    return this.#change('DELETE', `follow-requests/${username}`);
  }
  removeFollower(username: string): Promise<void> {
    return this.#change('DELETE', `followers/${username}`);
  }
  block(username: string): Promise<void> {
    return this.#change('PUT', `blocks/${username}`);
  }
  unblock(username: string): Promise<void> {
    return this.#change('DELETE', `blocks/${username}`);
  }

  async #change(method: 'PUT' | 'DELETE', path: string): Promise<void> {
    await firstValueFrom(this.#http.request(method, `/api/${path}`));
    this.#forget();
    this.#notices.refresh();
  }

  #forget(): void {
    this.#lists.clear();
    void this.#saved.refresh();
  }
}
