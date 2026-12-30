import type { BaseLogger } from 'pino';
import type { Report } from '../../lib/services.js';

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 5;
const TYPES = ['image/jpeg', 'image/png'];

export interface Cover {
  type: string;
  body: Buffer;
}

/**
 * The covers of Cover Art Archive, the only ones a device can keep (docs/LEGAL.md). They go through
 * this server, which does not store them, so Internet Archive never gets the address of a person.
 */
export class Covers {
  readonly #url: string;
  readonly #userAgent: string;
  readonly #log: Pick<BaseLogger, 'warn'>;
  readonly #report: Report;

  constructor(
    url: string,
    userAgent: string,
    log: Pick<BaseLogger, 'warn'>,
    report: Report = () => undefined,
  ) {
    this.#url = url;
    this.#userAgent = userAgent;
    this.#log = log;
    this.#report = report;
  }

  /** Null when there is none. Undefined when it could not be known. */
  async ofRelease(mbid: string): Promise<Cover | null | undefined> {
    try {
      return await this.#download(this.#address(mbid));
    } catch (error) {
      this.#log.warn({ err: error }, 'cover art archive is not answering');
      return undefined;
    }
  }

  /** Without downloading it. Undefined when it could not be known. */
  async exists(mbid: string): Promise<boolean | undefined> {
    try {
      const { status, body } = await this.#ask(
        this.#address(mbid),
        AbortSignal.timeout(TIMEOUT_MS),
      );
      await body?.cancel();
      if (status === 404) return false;
      // It answers with where the cover is.
      if (status < 400) return true;
      throw new Error(`answered ${status}`);
    } catch (error) {
      this.#log.warn({ err: error }, 'cover art archive is not answering');
      return undefined;
    }
  }

  #address(mbid: string): URL {
    return new URL(`${this.#url}/release-group/${mbid}/front-250`);
  }

  async #ask(url: URL, signal: AbortSignal): Promise<Response> {
    try {
      const response = await fetch(url, {
        signal,
        redirect: 'manual',
        headers: { 'User-Agent': this.#userAgent },
      });
      this.#report(response.status);
      return response;
    } catch (error) {
      this.#report(null);
      throw error;
    }
  }

  async #download(first: URL): Promise<Cover | null> {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let url = first;
    for (let n = 0; n <= MAX_REDIRECTS; n++) {
      const response = await this.#ask(url, signal);
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        url = new URL(location, url);
        // It answers with http addresses, that also work with https.
        if (isArchive(url)) url.protocol = 'https:';
        else if (url.origin !== first.origin) throw new Error('redirected somewhere else');
        continue;
      }
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
      if (!response.ok || !response.body || !TYPES.includes(type)) {
        await response.body?.cancel();
        throw new Error(`answered ${response.status} ${type}`);
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      // Leaving the loop also closes the download.
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > MAX_BYTES) throw new Error('too big');
        chunks.push(chunk);
      }
      return { type, body: Buffer.concat(chunks) };
    }
    throw new Error('too many redirects');
  }
}

/** Without a port of its own, which `https:` would keep. */
const isArchive = ({ hostname, port }: URL) =>
  port === '' &&
  ['archive.org', 'coverartarchive.org'].some(
    (host) => hostname === host || hostname.endsWith(`.${host}`),
  );
