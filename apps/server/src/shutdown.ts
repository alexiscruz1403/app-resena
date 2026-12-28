import type { BaseLogger } from 'pino';

/** Docker sends SIGTERM and kills the process after 10 seconds. */
export function onShutdown(
  log: Pick<BaseLogger, 'info' | 'error'>,
  close: () => Promise<unknown>,
): void {
  let closing = false;
  const stop = (signal: NodeJS.Signals) => {
    if (closing) return;
    closing = true;
    log.info({ signal }, 'shutting down');
    close().then(
      () => process.exit(0),
      (error: unknown) => {
        log.error(error, 'shutdown failed');
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
