import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { appSetting, appUser } from '../db/schema.js';
import type { Mailer } from '../lib/mailer.js';
import type { Services } from '../lib/services.js';
import { failedJobs, readSignals } from '../modules/admin/signals.js';
import { alertEmail } from '../modules/auth/emails.js';

const HOUR = 3_600;
/** Less than a day, so checking each hour does not move the next one later every time. */
const REPEAT_HOURS = 23;

interface Problem {
  id: string;
  subject: string;
  text: string;
}

async function findProblems(db: Db, services: Services): Promise<Problem[]> {
  const [{ backup }, spotify, failed] = await Promise.all([
    readSignals(db),
    services.last('spotify'),
    failedJobs(db),
  ]);
  const problems: Problem[] = [];
  if (backup.late) {
    problems.push({
      id: 'backup',
      subject: 'El respaldo no se hizo',
      text: 'Pasaron más de 26 horas desde el último respaldo. Revisá en el servidor el registro backup-vynlist.log.',
    });
  }
  if (spotify && !spotify.ok && spotify.status === 403) {
    problems.push({
      id: 'spotify',
      subject: 'Spotify rechaza los pedidos',
      text: 'Spotify responde 403. Suele pasar cuando la cuenta dueña de la app deja de tener Premium. Mientras tanto no se puede buscar en su catálogo.',
    });
  }
  if (failed > 0) {
    problems.push({
      id: 'jobs',
      subject: 'Hay tareas que fallaron',
      text: `En el último día ${failed === 1 ? 'falló una tarea' : `fallaron ${failed} tareas`} después de varios intentos. Son las que traen datos de MusicBrainz o calculan recomendaciones. Revisá los registros del worker.`,
    });
  }
  return problems;
}

/** Emails the administrator, at most once a day for each problem. */
export async function alertProblems(parts: {
  db: Db;
  services: Services;
  mailer: Pick<Mailer, 'send'>;
  publicUrl: string;
}): Promise<void> {
  const { db, services, mailer, publicUrl } = parts;
  const problems = await findProblems(db, services);
  if (problems.length === 0) return;
  const [admin] = await db
    .select({ name: appUser.name, email: appUser.email })
    .from(appUser)
    .where(eq(appUser.role, 'admin'));
  if (!admin) return;
  for (const { id, subject, text } of problems) {
    const [first] = await db
      .insert(appSetting)
      .values({ key: `alert.${id}`, value: true })
      .onConflictDoUpdate({
        target: appSetting.key,
        set: { updatedAt: sql`now()` },
        setWhere: sql`${appSetting.updatedAt} < now() - make_interval(hours => ${REPEAT_HOURS})`,
      })
      .returning({ key: appSetting.key });
    if (!first) continue;
    const url = new URL('/admin/platform', publicUrl).href;
    mailer.send('alert', admin.email, alertEmail(admin.name, subject, text, url), HOUR);
  }
}
