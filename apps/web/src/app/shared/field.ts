import {
  Component,
  computed,
  type ElementRef,
  input,
  model,
  signal,
  viewChild,
} from '@angular/core';
import type {
  FieldTree,
  FormCheckboxControl,
  FormValueControl,
  ValidationError,
} from '@angular/forms/signals';
import { Icon } from './icon';

type Errors = readonly ValidationError.WithOptionalFieldTree[];
let next = 0;

/** Label, help and error of a text field. The error only appears after trying to send. */
@Component({
  selector: 'app-field',
  host: { class: 'grid w-full gap-1.5' },
  template: `<label class="font-semibold" [for]="id">
      {{ label() }}
      @if (optional()) {
        <span class="text-[0.875rem] font-normal text-ink-2">Opcional</span>
      }
    </label>
    @if (rows()) {
      <textarea
        #control
        class="input py-2.5"
        [id]="id"
        [rows]="rows()"
        [attr.maxlength]="limit()"
        [attr.aria-invalid]="message() ? true : null"
        [attr.aria-describedby]="describedBy()"
        [value]="value()"
        (input)="value.set(control.value)"
      ></textarea>
    } @else {
      <span class="relative block">
        <input
          #control
          class="input"
          [class.pr-24]="type() === 'password'"
          [class.code]="code()"
          [id]="id"
          [name]="id"
          [type]="shown() ? 'text' : type()"
          [attr.autocomplete]="autocomplete()"
          [attr.inputmode]="numeric() || code() ? 'numeric' : null"
          [attr.maxlength]="limit()"
          [attr.autocapitalize]="plain() ? 'none' : null"
          [attr.spellcheck]="plain() ? 'false' : null"
          [attr.aria-invalid]="message() ? true : null"
          [attr.aria-describedby]="describedBy()"
          [value]="value()"
          (input)="value.set(control.value)"
        />
        @if (type() === 'password') {
          <button
            type="button"
            class="absolute inset-y-0 right-1 rounded-base px-3 font-semibold text-primary-text"
            [attr.aria-pressed]="shown()"
            [attr.aria-label]="'Mostrar ' + label().toLowerCase()"
            (click)="shown.set(!shown())"
          >
            {{ shown() ? 'Ocultar' : 'Mostrar' }}
          </button>
        }
      </span>
    }
    @if (hint()) {
      <p class="text-[0.875rem] text-ink-2" [id]="id + '-hint'">{{ hint() }}</p>
    }
    <p
      class="font-semibold text-error empty:hidden"
      role="alert"
      [id]="id + '-error'"
      [textContent]="message()"
    ></p>`,
})
export class Field implements FormValueControl<string> {
  readonly label = input.required<string>();
  readonly hint = input('');
  readonly type = input<'text' | 'email' | 'password'>('text');
  readonly autocomplete = input<AutoFill | 'nickname'>('off');
  readonly limit = input<number>();
  /** More than one line. */
  readonly rows = input<number>();
  readonly optional = input(false);
  /** The six numbers of the email. */
  readonly code = input(false);
  readonly numeric = input(false);
  /** Without capital letters nor spelling. */
  readonly plain = input(false);

  readonly value = model('');
  readonly errors = input<Errors>([]);
  readonly touched = input(false);

  protected readonly id = `field-${next++}`;
  protected readonly shown = signal(false);
  protected readonly message = computed(() => (this.touched() && this.errors()[0]?.message) || '');
  protected readonly describedBy = computed(
    () => `${this.hint() ? `${this.id}-hint ` : ''}${this.id}-error`,
  );
  private readonly control =
    viewChild.required<ElementRef<HTMLInputElement | HTMLTextAreaElement>>('control');

  focus(): void {
    this.control().nativeElement.focus();
  }
}

@Component({
  selector: 'app-checkbox',
  host: { class: 'grid gap-1.5' },
  template: `<div class="flex items-start gap-3">
      <input
        #control
        type="checkbox"
        class="mt-0.5 size-6 flex-none accent-primary aria-invalid:outline-2 aria-invalid:outline-offset-2 aria-invalid:outline-error"
        [id]="id"
        [attr.aria-invalid]="message() ? true : null"
        [attr.aria-describedby]="id + '-error'"
        [checked]="checked()"
        (change)="checked.set(control.checked)"
      />
      <label [for]="id"><ng-content /></label>
    </div>
    <p
      class="font-semibold text-error empty:hidden"
      role="alert"
      [id]="id + '-error'"
      [textContent]="message()"
    ></p>`,
})
export class Checkbox implements FormCheckboxControl {
  readonly checked = model(false);
  readonly errors = input<Errors>([]);
  readonly touched = input(false);
  protected readonly id = `field-${next++}`;
  protected readonly message = computed(() => (this.touched() && this.errors()[0]?.message) || '');
  private readonly control = viewChild.required<ElementRef<HTMLInputElement>>('control');

  focus(): void {
    this.control().nativeElement.focus();
  }
}

/** What went wrong with the whole form, such as too many attempts. */
@Component({
  selector: 'app-form-error',
  imports: [Icon],
  // Empty, it would add one more gap to the form.
  host: { '[class.hidden]': '!message()' },
  template: `<div role="alert">
    @if (message(); as text) {
      <p class="flex gap-3 rounded-base bg-warning px-4 py-3 text-on-warning">
        <app-icon class="mt-0.5" name="warning" />{{ text }}
      </p>
    }
  </div>`,
})
export class FormError {
  readonly form = input.required<FieldTree<unknown>>();
  protected readonly message = computed(() => this.form()().errors()[0]?.message);
}
