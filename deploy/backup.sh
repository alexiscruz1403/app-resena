#!/usr/bin/env bash
# Daily encrypted backup of vynlist_db and the profile photos to Cloudflare R2, 30 day retention.
# The VPS only has the public certificate: the private key that opens the backups lives elsewhere.
# Credentials in ~/portfolio/vynlist/backup.env, certificate in ~/portfolio/vynlist/backup.crt.
# deploy user cron:
#   0 5 * * * bash $HOME/apps/vynlist/deploy/backup.sh >> $HOME/logs/backup-vynlist.log 2>&1
set -euo pipefail

DIR="${PORTFOLIO_DIR:-$HOME/portfolio}/vynlist"
SECRETS="$DIR/backup.env"
CERT="$DIR/backup.crt"
PREFIX=backups/vynlist
RETENTION_DAYS=30
STAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"

bucket="$(grep -E '^BACKUP_BUCKET=' "$SECRETS" | cut -d= -f2-)"
endpoint="$(grep -E '^AWS_ENDPOINT=' "$SECRETS" | cut -d= -f2-)"
aws() {
  docker run --rm -i --env-file <(grep -E '^AWS_(ACCESS_KEY_ID|SECRET_ACCESS_KEY)=' "$SECRETS") \
    -e AWS_DEFAULT_REGION=auto amazon/aws-cli:2.27.0 --endpoint-url "$endpoint" "$@"
}
encrypt() { openssl cms -encrypt -binary -stream -aes-256-cbc -outform DER "$CERT"; }

# Encrypted to disk first: if the dump fails halfway, nothing incomplete is uploaded.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
docker exec portfolio-postgres pg_dump -U postgres -d vynlist_db --format=custom --no-owner \
  | encrypt > "$tmp/vynlist_db-${STAMP}.dump.cms"
docker run --rm -v vynlist_files:/data:ro redis:7.4-alpine tar -C /data -cz . \
  | encrypt > "$tmp/vynlist_files-${STAMP}.tar.gz.cms"

for f in "$tmp"/*; do
  aws s3 cp - "s3://${bucket}/${PREFIX}/$(basename "$f")" --only-show-errors < "$f"
  echo "$(date -u +%FT%TZ) ✓ ${PREFIX}/$(basename "$f")"
done

# The administration and the alerts of the worker look at this date. Failing here does not lose the backup.
docker exec portfolio-postgres psql -U postgres -d vynlist_db -qv ON_ERROR_STOP=1 -c "
  INSERT INTO app_setting (key, value) VALUES ('backup.last', 'true')
  ON CONFLICT (key) DO UPDATE SET updated_at = now()" \
  || echo "$(date -u +%FT%TZ) ✗ the backup is uploaded, but its date was not saved"

cutoff="$(date -u -d "-${RETENTION_DAYS} days" +%Y-%m-%dT%H%M%SZ)"
aws s3 ls "s3://${bucket}/${PREFIX}/" | awk '{print $4}' | while read -r name; do
  stamp="${name#*-}"; stamp="${stamp%%.*}"
  if [[ "$stamp" == 20*Z && "$stamp" < "$cutoff" ]]; then
    aws s3 rm "s3://${bucket}/${PREFIX}/${name}" --only-show-errors < /dev/null
    echo "  deleted (older than ${RETENTION_DAYS} days): ${name}"
  fi
done
