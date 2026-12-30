# Despliegue en la VPS

Sigue el mismo método que `bodegon-tano`, `mesa-de-ayuda` y `ruta-nacional`: Docker en la VPS compartida, con el usuario `deploy` y sin `sudo`. El sitio estático se sirve como en `portfolio-web`.

**Estado:** en producción desde el 28 de diciembre de 2026. El respaldo diario a R2 funciona, y ese mismo día se restauró uno en una base temporal.

```text
                    ┌──────────── red Docker "portfolio" ─────────────┐
internet ─ 80/443 ─ │ portfolio-caddy ─┬─ vynlist-web:80               │
                    │                  └─ vynlist-api:4000 ─┐          │
                    │ portfolio-postgres:5432 ◄── API y worker        │
                    └──────────────────────────────────────┼──────────┘
                      red interna "vynlist_cache": vynlist-redis ◄─ API y worker
```

Caddy y PostgreSQL son compartidos y pertenecen al repositorio `bodegon-tano` (`deploy/infra/`). Este proyecto comprueba que estén corriendo y no los modifica.

La app se llamaba Vynlist. La base, las carpetas, los contenedores, los volúmenes y los respaldos conservan `vynlist`: son nombres internos y cambiarlos obligaría a mover datos. La dirección vieja redirige a la nueva.

## Cómo llega un cambio a producción

1. Se integra un cambio en `main`.
2. GitHub Actions revisa formato, tipos y pruebas, y compila.
3. Si todo pasa, se conecta a la VPS por SSH con la clave de GitHub Actions y comprueba la huella del servidor.
4. La VPS actualiza su copia del repositorio y ejecuta `deploy/deploy.sh`, que construye las imágenes, aplica las migraciones, reinicia y recarga Caddy.
5. GitHub Actions consulta `/api/health` hasta que responda la versión nueva. `version` es el commit con el que se construyó la imagen.

| Archivo                   | Qué hace                                                                   |
| ------------------------- | -------------------------------------------------------------------------- |
| `setup-vps.sh`            | Primera vez: crea los archivos de configuración vacíos                     |
| `deploy.sh`               | Despliegue completo. Se puede repetir                                      |
| `bootstrap-project-db.sh` | Crea la base `vynlist_db` y su usuario, y guarda la conexión sin mostrarla |
| `docker-compose.yml`      | API, worker, web y Redis                                                   |
| `caddy/vynlist.caddy`     | Dominio y rutas                                                            |
| `app.sh`                  | Atajo de `docker compose` para este proyecto                               |
| `backup.sh`               | Respaldo diario cifrado. Anota la fecha en la base al terminar             |

## Diferencias con los otros proyectos

| Tema                           | Los otros                  | Este                                              | Motivo                                       |
| ------------------------------ | -------------------------- | ------------------------------------------------- | -------------------------------------------- |
| Si la versión nueva no arranca | Queda caída                | Vuelve la anterior                                | Lo pide la spec                              |
| Respaldo                       | Sin cifrar, 7 días         | Cifrado, con las fotos de perfil, 30 días         | Son datos de personas reales, no de una demo |
| Credencial de R2               | Compartida                 | Propia, para un solo bucket con jurisdicción `eu` | Igual que arriba                             |
| Usuario de la base             | Sin límites                | 20 conexiones y 15 segundos por consulta          | Que no afecte a los demás proyectos          |
| Contenedores                   | API con sus tareas adentro | API y worker separados                            | Arquitectura de la spec                      |

La vuelta atrás recupera las imágenes, no la base: las migraciones ya aplicadas quedan. Por eso cada migración tiene que funcionar también con la versión anterior.

## Archivos en la VPS (fuera de git, `chmod 600`)

| Archivo                          | Contenido                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------------- |
| `~/portfolio/vynlist/api.env`    | Claves de Spotify y Resend. `DATABASE_URL` y `BETTER_AUTH_SECRET` los agrega el primer despliegue |
| `~/portfolio/vynlist/backup.env` | Bucket y credencial de R2                                                                         |
| `~/portfolio/vynlist/backup.crt` | Certificado para cifrar los respaldos. No sirve para abrirlos                                     |

## Catálogo

La búsqueda y las páginas de discos y artistas piden una cuenta. Además empiezan **cerradas en producción**: si falta `CATALOG_ENABLED` en `api.env`, cuenta como cerrado.

Para abrirlo, completar `SPOTIFY_CLIENT_ID` y `SPOTIFY_CLIENT_SECRET`, poner `CATALOG_ENABLED=true` y repetir `bash deploy/deploy.sh`. `/api/health` lo muestra en `catalog`.

## Cuentas y emails

Sin emails nadie puede confirmar su cuenta, así que esto va antes de crear la primera:

1. En [Resend](https://resend.com), activar la verificación en dos pasos y agregar el dominio `alexis-cruz.website`, el principal: para Resend, un subdominio es otro dominio. Cargar en el DNS los registros SPF y DKIM que indica, y uno DMARC. El seguimiento de aperturas y clics queda desactivado.
2. Crear una clave con permiso solo para enviar, limitada a ese dominio, y ponerla en `RESEND_API_KEY`. `MAIL_FROM` ya viene completo, con `no-reply@alexis-cruz.website`. Si el dominio no coincide con el verificado, Resend rechaza el envío con un 403 y la API registra `email not sent`.
3. Crear el alias `contacto@alexis-cruz.website`, que aparece en los términos y en la política de privacidad.
4. Repetir `bash deploy/deploy.sh` y crear el administrador:

```bash
bash deploy/app.sh exec api node dist/cli/invite-admin.js
```

Muestra un enlace que sirve una sola vez y vence a los 7 días. Si ya hay un administrador, se niega. Mientras no se use, se puede repetir: solo funciona el último.

Las demás cuentas se invitan desde el panel, en Plataforma. El tope es de cinco invitados y se cambia con `MAX_GUESTS`, pero Spotify no admite más.

Cambiar `BETTER_AUTH_SECRET` cierra todas las sesiones.

Cada persona elimina su cuenta desde Cuenta. La del administrador solo se elimina desde acá, y no se puede deshacer:

```bash
bash deploy/app.sh exec api node dist/cli/delete-account.js @usuario
```

## Limpiar datos de prueba

Sin `--yes` solo muestra qué borraría. No se puede deshacer, así que conviene hacer antes un respaldo con `bash deploy/backup.sh`.

```bash
bash deploy/app.sh exec api node dist/cli/clear-data.js --all                  # toda la base
bash deploy/app.sh exec api node dist/cli/clear-data.js persona@ejemplo.com    # una persona
```

- `--all` borra a los invitados, toda la actividad, las denuncias, las invitaciones, el catálogo, las tareas pendientes y Redis. Quedan la cuenta del administrador y los ajustes.
- Con el email de un invitado, borra su cuenta y todo lo suyo.
- Con el del administrador, su cuenta queda y se borra solo su actividad: reseñas, comentarios, me gusta, seguidores, bloqueos, búsquedas y recomendaciones.

Un dispositivo con cambios sin enviar los vuelve a subir cuando se conecta.

## Límites de uso

Cada dirección IP puede hacer 600 pedidos por minuto, sin contar `/api/health`. Se cambia con `MAX_REQUESTS_PER_MINUTE` en `api.env`. Las acciones más costosas, como buscar o descargar los datos, tienen además un tope propio en el código.

## Primer despliegue

La VPS ya tiene 2 GB de swap. Antes, comprobar que exista el registro DNS A de `vinlist.alexis-cruz.website` hacia la VPS, sin el proxy de Cloudflare, para que Caddy obtenga el certificado.

```bash
git clone https://github.com/alexiscruz1403/app-resena.git ~/apps/vynlist
cd ~/apps/vynlist
bash deploy/setup-vps.sh     # después, completar api.env y backup.env
bash deploy/deploy.sh
curl https://vinlist.alexis-cruz.website/api/health
```

## GitHub Actions

En el repositorio, environment `production`:

- **Secret** `VPS_SSH_KEY`: la clave privada de GitHub Actions que ya está autorizada en `~/.ssh/authorized_keys` de `deploy`. Si se cambia, hay que actualizarla en todos los repositorios que la usen.
- **Variables:** `VPS_HOST`, `VPS_USER=deploy`, `VPS_SSH_FINGERPRINT` (la huella ECDSA del servidor) y `PUBLIC_URL=https://vinlist.alexis-cruz.website`.

`DEPLOY_ENABLED=true` va como variable **del repositorio**, porque la condición del job se evalúa antes de cargar el environment. Se crea recién después del primer despliegue manual.

Las imágenes se construyen en la VPS: no conviene integrar cambios en dos proyectos a la vez.

## Respaldos

El certificado se crea una vez, **en tu computadora y no en la VPS**. `backup.key` abre los respaldos: si se pierde, no se pueden recuperar. Se guarda en un gestor de contraseñas y no se sube a ningún repositorio.

```bash
openssl req -x509 -newkey rsa:3072 -nodes -keyout backup.key -out backup.crt -days 3650 -subj "/CN=vynlist-backup"
```

Se copia solo `backup.crt` a `~/portfolio/vynlist/`. El horario no se pisa con el de los otros proyectos:

```text
0 5 * * * bash $HOME/apps/vynlist/deploy/backup.sh >> $HOME/logs/backup-vynlist.log 2>&1
```

Para restaurar, se descifra en tu computadora y se copia el resultado a la VPS:

```bash
openssl cms -decrypt -binary -inform DER -inkey backup.key -in vynlist_db-FECHA.dump.cms -out vynlist_db.dump
docker exec -i portfolio-postgres pg_restore -U postgres -d vynlist_db --clean --if-exists < vynlist_db.dump
```

Después hay que volver a borrar las cuentas eliminadas desde esa fecha. La lista está en el volumen `vynlist_files`, fuera de la base, así que **no hay que pisarla con el archivo de fotos del respaldo**:

```bash
bash deploy/app.sh exec api node dist/cli/delete-account.js --repeat
```

Para comprobar un respaldo sin tocar la base real, se restaura en una temporal:

```bash
docker exec portfolio-postgres createdb -U postgres vynlist_restore_test
docker exec -i portfolio-postgres pg_restore -U postgres -d vynlist_restore_test --no-owner --exit-on-error < vynlist_db.dump
docker exec portfolio-postgres dropdb -U postgres vynlist_restore_test
```

## Monitoreo

| Quién mira                                       | Qué revisa                                                     | Cómo avisa                                         |
| ------------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------- |
| El worker, cada hora                             | Respaldo con más de 26 horas, Spotify en 403 y tareas fallidas | Email al administrador, uno por problema y por día |
| `.github/workflows/monitor.yml`, cada 30 minutos | Que respondan la web, la base, Redis y el worker               | Falla la ejecución, y GitHub manda un email        |

En el panel, Plataforma muestra lo mismo al momento, con el último uso real de cada proveedor.

- El de GitHub empieza a correr cuando está en `main`. Se prueba a mano desde Actions, con "Run workflow".
- GitHub lo pausa tras 60 días sin actividad en el repositorio y avisa por email. Se reactiva desde Actions.
- El primer aviso de respaldo necesita que `backup.sh` haya terminado una vez con esta versión.

## Operación

```bash
bash deploy/app.sh logs -f api worker
bash deploy/app.sh ps
bash deploy/app.sh exec redis redis-cli FLUSHALL
```
