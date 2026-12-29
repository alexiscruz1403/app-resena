import { Component, type ElementRef, input, linkedSignal, viewChild } from '@angular/core';

let next = 0;

@Component({
  selector: 'app-copy-link',
  host: { class: 'grid gap-4' },
  template: `<div class="grid gap-1.5">
      <label class="font-semibold" [for]="id">Enlace</label>
      <input #link class="input" readonly [id]="id" [value]="url()" (focus)="link.select()" />
    </div>
    <div class="flex flex-wrap gap-2.5">
      <button type="button" class="btn btn-primary" (click)="copy()">
        {{ copied() ? 'Copiado' : 'Copiar enlace' }}
      </button>
      <ng-content />
    </div>
    <p class="sr-only" role="status">{{ copied() ? 'Enlace copiado' : '' }}</p>`,
})
export class CopyLink {
  readonly url = input.required<string>();
  protected readonly id = `link-${next++}`;
  protected readonly copied = linkedSignal({ source: this.url, computation: () => false });
  private readonly link = viewChild.required<ElementRef<HTMLInputElement>>('link');

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.url());
      this.copied.set(true);
    } catch {
      // Without permission, it stays selected to copy it by hand.
      this.link().nativeElement.focus();
    }
  }
}
