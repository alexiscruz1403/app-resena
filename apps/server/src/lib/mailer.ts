import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { BaseLogger } from 'pino';
import type { Report } from './services.js';

export interface Email {
  subject: string;
  text: string;
  html: string;
}

const TIMEOUT_MS = 10_000;
const FIRST_RETRY_MS = 1_000;
const LONGEST_RETRY_MS = 60_000;

/**
 * Sends with Resend, in the background: the page never waits for it. The job queue is not used
 * because it would store the code or the link, and the database only has their hash.
 */
export class Mailer {
  readonly #apiKey: string | undefined;
  readonly #url: string;
  readonly #from: string;
  readonly #log: Pick<BaseLogger, 'info' | 'warn' | 'error'>;
  readonly #report: Report;
  readonly #closing = new AbortController();

  constructor(parts: {
    apiKey: string | undefined;
    url: string;
    from: string;
    log: Pick<BaseLogger, 'info' | 'warn' | 'error'>;
    report?: Report;
  }) {
    this.#apiKey = parts.apiKey;
    this.#url = parts.url;
    this.#from = parts.from;
    this.#log = parts.log;
    this.#report = parts.report ?? (() => undefined);
  }

  /** Gives up after `seconds`: by then the code or the link no longer works. */
  send(kind: string, to: string, email: Email, seconds: number): void {
    // The logs never have the address nor the content.
    this.#deliver(kind, to, email, Date.now() + seconds * 1000).catch((error: unknown) => {
      if (!this.#closing.signal.aborted) this.#log.error({ err: error, kind }, 'email not sent');
    });
  }

  close(): void {
    this.#closing.abort();
  }

  async #deliver(kind: string, to: string, email: Email, until: number): Promise<void> {
    if (!this.#apiKey) throw new Error('RESEND_API_KEY is missing');
    // The same key in every attempt, so a lost answer does not send it twice.
    const headers = {
      Authorization: `Bearer ${this.#apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': randomUUID(),
    };
    const body = JSON.stringify({ from: this.#from, to: [to], ...email });
    for (let wait = FIRST_RETRY_MS; ; wait = Math.min(wait * 3, LONGEST_RETRY_MS)) {
      let reason: string;
      try {
        const response = await fetch(`${this.#url}/emails`, {
          method: 'POST',
          headers,
          body,
          signal: AbortSignal.any([this.#closing.signal, AbortSignal.timeout(TIMEOUT_MS)]),
        });
        this.#report(response.status);
        await response.body?.cancel();
        if (response.ok) {
          this.#log.info({ kind }, 'email sent');
          return;
        }
        reason = `Resend answered ${response.status}`;
        if (response.status < 500 && response.status !== 429 && response.status !== 409) {
          throw new Rejected(reason);
        }
      } catch (error) {
        if (error instanceof Rejected || this.#closing.signal.aborted) throw error;
        reason = error instanceof Error ? error.name : 'unknown';
        this.#report(null);
      }
      if (Date.now() + wait >= until) throw new Error(reason);
      this.#log.warn({ kind, reason }, 'email will be retried');
      await sleep(wait, undefined, { signal: this.#closing.signal });
    }
  }
}

/** Trying again would give the same answer. */
class Rejected extends Error {}
