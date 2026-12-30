import type { HttpResourceRef } from '@angular/common/http';
import { Component, computed, input } from '@angular/core';
import type { ResourceReviews } from '@vynlist/shared';
import { pluralize } from '../../shared/text';
import { MyScore } from './my-score';

const tenths = (score: number) => Math.round(score * 10);

/** The average of everyone, next to the own score (CAT-7). */
@Component({
  selector: 'app-group-score',
  imports: [MyScore],
  template: `<app-my-score
    name="Promedio"
    empty="Sin reseñas"
    [group]="true"
    [score]="average()?.score"
    [detail]="detail()"
  />`,
})
export class GroupScore {
  readonly reviews = input.required<HttpResourceRef<ResourceReviews | undefined>>();
  /** Only when it can be compared: a complete record, or an artist. */
  readonly mine = input<number | null>();
  protected readonly average = computed(() =>
    this.reviews().hasValue() ? this.reviews().value()?.average : undefined,
  );
  protected readonly detail = computed(() => {
    const average = this.average();
    if (average === undefined) return this.reviews().error() ? 'No disponible' : '';
    if (!average) return 'Sin reseñas';
    const count = pluralize(average.count, 'reseña', 'reseñas');
    const mine = this.mine();
    // Comparing with oneself says nothing.
    if (mine === null || mine === undefined || average.count === 1) return count;
    const gap = tenths(mine) - tenths(average.score);
    if (gap === 0) return `${count}. El tuyo es igual`;
    return `${count}. El tuyo: ${(Math.abs(gap) / 10).toFixed(1)} por ${gap > 0 ? 'encima' : 'debajo'}`;
  });
}
