import { Component, type ElementRef, input, output, viewChild } from '@angular/core';

let next = 0;

/** The browser keeps the focus inside, closes it with Escape and gives the focus back. */
@Component({
  selector: 'app-dialog',
  template: `<dialog
    #dialog
    class="m-auto w-[min(30rem,calc(100%-2rem))] rounded-base bg-surface p-5 text-ink backdrop:bg-black/50"
    [attr.aria-labelledby]="id"
    (close)="closed.emit()"
  >
    <div class="grid gap-4">
      <h2 class="title-2 wrap-anywhere" [id]="id">{{ heading() }}</h2>
      <ng-content />
    </div>
  </dialog>`,
})
export class Dialog {
  readonly heading = input.required<string>();
  /** Also with Escape. */
  readonly closed = output();
  protected readonly id = `dialog-${next++}`;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  open(): void {
    this.dialog().nativeElement.showModal();
  }
  close(): void {
    this.dialog().nativeElement.close();
  }
}
