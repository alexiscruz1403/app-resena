import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface SentEmail {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
}

const KEPT = 200;

/**
 * Resend, but nothing leaves the computer. `GET /` shows the emails as text, the last one first,
 * and `GET /emails?to=` answers with JSON.
 */
export async function createFakeResend(port = 0, host = '127.0.0.1') {
  const emails: SentEmail[] = [];
  const keys = new Set<string>();
  const state = {
    emails,
    /** Status to answer with instead of accepting the email. */
    failure: (): number | undefined => undefined,
    attempts: 0,
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const send = (status: number, body: unknown) =>
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (request.method === 'GET') {
      const to = url.searchParams.get('to');
      if (url.pathname === '/emails') {
        return send(200, to ? emails.filter((email) => email.to.includes(to)) : emails);
      }
      return response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(
        emails
          .toReversed()
          .map((email) => `${email.to.join(', ')}\n${email.subject}\n\n${email.text}\n`)
          .join(`\n${'-'.repeat(60)}\n\n`) || 'No emails yet.',
      );
    }
    let text = '';
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      state.attempts++;
      const failure = state.failure();
      if (failure) return send(failure, { message: 'failure' });
      if (!request.headers.authorization?.startsWith('Bearer ')) return send(401, {});
      const key = String(request.headers['idempotency-key']);
      if (!keys.has(key)) emails.push(JSON.parse(text) as SentEmail);
      keys.add(key);
      if (emails.length > KEPT) emails.shift();
      return send(200, { id: key });
    });
    return undefined;
  });
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  return {
    state,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

if (process.argv[1]?.endsWith('resend.ts')) {
  // With a port as an argument it is for development, and only this computer reaches it.
  const port = process.argv[2];
  await createFakeResend(
    Number(port ?? process.env['PORT'] ?? 8080),
    port ? '127.0.0.1' : '0.0.0.0',
  );
}
