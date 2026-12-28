#!/usr/bin/env bash
# First time (idempotent) VPS setup for Vynlist. Runs as the deploy user, without sudo.
# It does not touch the shared infrastructure (Caddy + Postgres): bodegon-tano owns it.
set -euo pipefail
umask 077

PORTFOLIO_DIR="${PORTFOLIO_DIR:-$HOME/portfolio}"
API_ENV="$PORTFOLIO_DIR/vynlist/api.env"
BACKUP_ENV="$PORTFOLIO_DIR/vynlist/backup.env"
PUBLIC_URL="${PUBLIC_URL:-https://vynlist.alexis-cruz.website}"

test -d "$PORTFOLIO_DIR/infra/sites" || {
  echo "Missing $PORTFOLIO_DIR/infra/sites: set up the shared infrastructure first (bodegon-tano repo)."
  exit 1
}
mkdir -p "$PORTFOLIO_DIR/vynlist" "$HOME/logs"

if [[ ! -f "$API_ENV" ]]; then
  {
    echo "NODE_ENV=production"
    echo "PORT=4000"
    echo "PUBLIC_URL=$PUBLIC_URL"
    echo "# Catalog. It stays closed until there are accounts (stage 2). It needs both keys:"
    echo "CATALOG_ENABLED=false"
    echo "SPOTIFY_CLIENT_ID="
    echo "SPOTIFY_CLIENT_SECRET="
    echo "LASTFM_API_KEY="
    echo "# Email (Resend). A key that can only send, limited to this domain:"
    echo "RESEND_API_KEY="
    echo "MAIL_FROM=Vynlist <no-responder@vynlist.alexis-cruz.website>"
  } > "$API_ENV"
  echo "✓ Created $API_ENV (DATABASE_URL and BETTER_AUTH_SECRET are added on the first deploy)"
fi

if [[ ! -f "$BACKUP_ENV" ]]; then
  {
    echo "# Private R2 bucket with EU jurisdiction. A key for that bucket only:"
    echo "BACKUP_BUCKET="
    echo "AWS_ENDPOINT="
    echo "AWS_ACCESS_KEY_ID="
    echo "AWS_SECRET_ACCESS_KEY="
  } > "$BACKUP_ENV"
  echo "✓ Created $BACKUP_ENV"
fi

echo "Done. Fill in both files and run: bash deploy/deploy.sh"
