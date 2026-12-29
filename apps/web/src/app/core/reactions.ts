import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { Likes, Review, ReviewList } from '@vynlist/shared';
import { firstValueFrom, Subject } from 'rxjs';
import { messageOf } from '../shared/forms';
import { Toasts } from '../shared/toasts';
import { KeptLists } from './kept-lists';

type Change = Partial<Pick<Review, 'likes' | 'liked' | 'commentCount'>>;

/** The key of a list of reviews in the kept ones. */
export const listKey = (url: string) => `reviews:${url}`;

/** The same review can be in many places: all of them listen to `changed`. */
@Injectable({ providedIn: 'root' })
export class Reactions {
  readonly changed = new Subject<{ id: string; change: Change }>();
  readonly #http = inject(HttpClient);
  readonly #lists = inject(KeptLists);
  readonly #toasts = inject(Toasts);

  /** Shown at once, and undone if it did not work. */
  async toggleLike({ id, likes, liked }: Review): Promise<void> {
    this.tell(id, { liked: !liked, likes: likes + (liked ? -1 : 1) });
    try {
      const url = `/api/reviews/${id}/like`;
      const request = liked ? this.#http.delete<Likes>(url) : this.#http.put<Likes>(url, null);
      this.tell(id, await firstValueFrom(request));
    } catch (error) {
      this.tell(id, { liked, likes });
      this.#toasts.show(messageOf(error));
    }
  }

  tell(id: string, change: Change): void {
    this.changed.next({ id, change });
    this.#lists.update<ReviewList[]>(listKey(''), (pages) =>
      pages.map((page) => ({ ...page, reviews: applied(page.reviews, id, change) })),
    );
  }
}

/** The same list when the review is not in it. */
export const applied = <T extends Review>(reviews: T[], id: string, change: Change): T[] =>
  reviews.some((review) => review.id === id)
    ? reviews.map((review) => (review.id === id ? { ...review, ...change } : review))
    : reviews;
