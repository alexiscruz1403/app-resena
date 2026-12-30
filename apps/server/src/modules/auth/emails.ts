import type { Email } from '../../lib/mailer.js';

const FOOTER = 'Te escribimos solo por temas de tu cuenta. Esta casilla no recibe respuestas.';

const escape = (text: string) => text.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);

type Part = string | { big: string } | { button: string; url: string } | { bold: string };

/** Without images: some programs block them. The text version says the same. */
function compose(subject: string, name: string, parts: Part[]): Email {
  const all: Part[] = [`Hola, ${name}:`, ...parts];
  const text = [
    ...all.map((part) => {
      if (typeof part === 'string') return part;
      if ('big' in part) return part.big;
      if ('bold' in part) return part.bold;
      return `${part.button}:\n${part.url}`;
    }),
    `-- \n${FOOTER}`,
  ].join('\n\n');
  const html = all
    .map((part) => {
      if (typeof part === 'string') return `<p>${escape(part)}</p>`;
      if ('bold' in part) return `<p><strong>${escape(part.bold)}</strong></p>`;
      if ('big' in part) {
        return `<p style="font-size:32px;font-weight:700;letter-spacing:4px">${escape(part.big)}</p>`;
      }
      const url = escape(part.url);
      return `<p><a href="${url}" style="display:inline-block;padding:12px 18px;border-radius:99px;background:#610092;color:#ffffff;font-weight:600;text-decoration:none">${escape(part.button)}</a></p><p>Si el botón no funciona, copiá este enlace en el navegador:<br><span style="word-break:break-all">${url}</span></p>`;
    })
    .join('\n');
  return {
    subject,
    text,
    html: `<!doctype html><html lang="es-AR"><body style="max-width:32rem;margin:0 auto;padding:24px;font:17px/1.45 system-ui,sans-serif;color:#2b0539;background:#ffffff">${html}<hr style="border:0;border-top:1px solid #e6cff2"><p style="font-size:14px;color:#5c3a6b">${FOOTER}</p></body></html>`,
  };
}

export function codeEmail(name: string, code: string): Email {
  const shown = `${code.slice(0, 3)} ${code.slice(3)}`;
  return compose(`${shown} es tu código de Vinlist`, name, [
    'Escribí este código en la app para confirmar tu email:',
    { big: shown },
    'Vence en 15 minutos. No se lo pases a nadie: nunca te lo vamos a pedir por mensaje.',
    'Si no creaste una cuenta, ignorá este email.',
  ]);
}

/** Only for the administrator. */
export function alertEmail(name: string, subject: string, text: string, url: string): Email {
  return compose(`${subject} · Vinlist`, name, [
    { bold: `${subject}.` },
    text,
    { button: 'Ver el estado', url },
    'Si sigue igual, te volvemos a avisar mañana.',
  ]);
}

export function resetEmail(name: string, username: string, url: string): Email {
  return compose('Elegí una contraseña nueva', name, [
    `Pediste recuperar la contraseña de @${username}. Tocá el botón para elegir otra:`,
    { button: 'Elegir contraseña', url },
    'Vence en 30 minutos y sirve una sola vez.',
    'Si no lo pediste, ignorá este email. Tu contraseña no cambia.',
  ]);
}

export function passwordChangedEmail(
  name: string,
  username: string,
  when: Date,
  url: string,
): Email {
  const date = new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(when);
  return compose('Cambiaste tu contraseña', name, [
    `La contraseña de @${username} se cambió el ${date} (hora de Argentina).`,
    'Si fuiste vos, no hace falta que hagas nada.',
    { bold: 'Si no fuiste vos, recuperá la cuenta ahora. Eso cierra todas las sesiones.' },
    { button: 'Recuperar mi cuenta', url },
  ]);
}
