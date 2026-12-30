import type { WritableSignal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import {
  type FieldTree,
  type SchemaPath,
  submit,
  validate,
  type ValidationError,
} from '@angular/forms/signals';
import { type ErrorResponse, PASSWORD_MAX, PASSWORD_MIN } from '@vinlist/shared';

const OFFLINE = 'No pudimos conectarnos. Revisá tu conexión y probá de nuevo.';

/** What to tell the person when a request fails. */
export function messageOf(error: unknown): string {
  if (!(error instanceof HttpErrorResponse)) throw error;
  return (error.error as Partial<ErrorResponse> | null)?.message ?? OFFLINE;
}

export const codeOf = (error: unknown) =>
  error instanceof HttpErrorResponse
    ? (error.error as Partial<ErrorResponse> | null)?.error
    : undefined;

/** Each error goes next to its field, and the ones without a field to the whole form. */
function toErrors<T>(tree: FieldTree<T>, error: unknown): ValidationError.WithOptionalFieldTree[] {
  const message = messageOf(error);
  const body = (error as HttpErrorResponse).error as Partial<ErrorResponse> | null;
  const fields = tree as unknown as Record<string, FieldTree<unknown> | undefined>;
  const found = (body?.details ?? []).flatMap((detail) => {
    const fieldTree = fields[detail.field.split('.')[0]!];
    if (!fieldTree) return [];
    // The API writes ours in Spanish. The ones of a wrong shape are for whoever calls it.
    const text = body?.error === 'invalid_data' ? 'Revisá este dato.' : detail.message;
    return [{ kind: 'server', message: text, fieldTree }];
  });
  return found.length > 0 ? found : [{ kind: 'server', message }];
}

/**
 * Validates and sends. What the person wrote always stays, and the focus goes to the first field
 * to correct. True when it worked.
 */
export async function send<T extends object>(
  tree: FieldTree<T>,
  action: () => Promise<unknown>,
): Promise<boolean> {
  if (tree().submitting()) return false;
  // What failed last time blocks the form until its value changes, and trying again is fine.
  (tree().value as WritableSignal<T>).update((value) => ({ ...value }));
  const done = await submit(tree, async () => {
    try {
      await action();
      return undefined;
    } catch (error) {
      return toErrors(tree, error);
    }
  });
  if (!done) {
    tree()
      .errorSummary()
      .find((error) => error.fieldTree !== tree)
      ?.fieldTree()
      .focusBoundControl();
  }
  return done;
}

type Path = SchemaPath<string>;
export const rule = (path: Path, check: (value: string) => string | false) =>
  validate(path, ({ value }) => {
    const message = check(value());
    return message ? { kind: 'rule', message } : undefined;
  });

export const filled = (path: Path, message: string) =>
  rule(path, (value) => !value.trim() && message);

export const emailRule = (path: Path) =>
  rule(path, (value) => {
    if (!value.trim()) return 'Escribí tu email.';
    return (
      !/^\S+@\S+\.\S{2,}$/.test(value.trim()) &&
      'Revisá el email. Tiene que ser como nombre@correo.com.'
    );
  });

export const newPasswordRule = (path: Path) =>
  rule(path, (value) => {
    if (value.length < PASSWORD_MIN) {
      return `Usá al menos ${PASSWORD_MIN} caracteres. Lleva ${value.length}.`;
    }
    return value.length > PASSWORD_MAX && `Usá hasta ${PASSWORD_MAX} caracteres.`;
  });
