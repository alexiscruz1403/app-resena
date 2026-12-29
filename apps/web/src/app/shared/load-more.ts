import { afterNextRender, Component, DestroyRef, ElementRef, inject, output } from '@angular/core';

/**
 * Goes at the end of a list, only while there is more and nothing is loading. Each time it is
 * created it looks again, so a page that does not fill the screen brings the next one.
 */
@Component({
  selector: 'app-load-more',
  host: { class: 'block h-px', 'aria-hidden': 'true' },
  template: '',
})
export class LoadMore {
  readonly reached = output();

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let observer: IntersectionObserver | undefined;
    afterNextRender(() => {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) this.reached.emit();
        },
        // Before the person gets to the end.
        { rootMargin: '0px 0px 600px' },
      );
      observer.observe(element);
    });
    inject(DestroyRef).onDestroy(() => observer?.disconnect());
  }
}
