import type { BaseLogger } from 'pino';
import { setTimeout as esperar } from 'node:timers/promises';

const TIMEOUT_MS = 10_000;

interface Opciones {
  url: string;
  /** Name, version and a contact: without them MusicBrainz blocks the requests. */
  userAgent: string;
  log: Pick<BaseLogger, 'debug'>;
  /** One request per second and IP, with some margin. */
  intervaloMs?: number;
  esperasMs?: number[];
}

/** Only the worker uses it, one request at a time. */
export class MusicBrainz {
  readonly #opciones: Opciones;
  #proximo = 0;
  #turno: Promise<unknown> = Promise.resolve();

  constructor(opciones: Opciones) {
    this.#opciones = opciones;
  }

  /** Null for a 404. Throws when it keeps failing, so the job is tried again later. */
  pedir<T>(ruta: string, parametros: Record<string, string | number> = {}): Promise<T | null> {
    const pedido = this.#turno.then(() => this.#conReintentos<T>(ruta, parametros));
    this.#turno = pedido.catch(() => undefined);
    return pedido;
  }

  async #conReintentos<T>(ruta: string, parametros: Record<string, string | number>) {
    const { url: base, userAgent, log, intervaloMs = 1_100 } = this.#opciones;
    // It answers 503 often, even below the limit.
    const esperas = this.#opciones.esperasMs ?? [2_000, 5_000, 12_000, 30_000];
    const url = new URL(base + ruta);
    url.searchParams.set('fmt', 'json');
    for (const [clave, valor] of Object.entries(parametros)) {
      url.searchParams.set(clave, String(valor));
    }
    for (let intento = 0; ; intento++) {
      await esperar(Math.max(0, this.#proximo - Date.now()));
      this.#proximo = Date.now() + intervaloMs;
      let motivo: string;
      try {
        const respuesta = await fetch(url, {
          headers: { 'user-agent': userAgent, accept: 'application/json' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (respuesta.ok) return (await respuesta.json()) as T;
        await respuesta.body?.cancel();
        // 400: an identifier it does not accept. Asking again would not change it.
        if (respuesta.status === 404 || respuesta.status === 400) return null;
        motivo = `status ${respuesta.status}`;
      } catch (error) {
        motivo = error instanceof Error ? error.name : 'unknown';
      }
      const espera = esperas[intento];
      if (espera === undefined) throw new Error(`MusicBrainz is not answering: ${motivo}`);
      log.debug({ motivo, espera }, 'musicbrainz failed, waiting');
      await esperar(espera);
    }
  }
}
