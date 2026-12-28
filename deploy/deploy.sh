#!/usr/bin/env bash
# Deploy on the VPS (GitHub Actions runs it over SSH after updating the checkout).
# Checks the shared infrastructure, builds the images, migrates and restarts.
# If the new version does not start, the previous images come back.
set -euo pipefail

export PORTFOLIO_DIR="${PORTFOLIO_DIR:-$HOME/portfolio}"
API_ENV="$PORTFOLIO_DIR/vynlist/api.env"
SITE="$PORTFOLIO_DIR/infra/sites/vynlist.caddy"
cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Travels inside the image: /api/health says which commit is running.
export APP_VERSION="$(git rev-parse HEAD)"

app() { bash deploy/app.sh "$@"; }
caddy() { docker exec portfolio-caddy caddy "$@" --config /etc/caddy/Caddyfile --adapter caddyfile; }

echo "→ Shared infrastructure (owned by the bodegon-tano repo)"
docker network inspect portfolio >/dev/null 2>&1 || {
  echo "✗ Docker network 'portfolio' not found. Deploy the shared infrastructure first."
  exit 1
}
for c in portfolio-postgres portfolio-caddy; do
  [[ "$(docker inspect -f '{{.State.Running}}' "$c" 2>/dev/null)" == "true" ]] || {
    echo "✗ Container $c is not running. Deploy the shared infrastructure first."
    exit 1
  }
done
test -f "$API_ENV" || { echo "✗ Missing $API_ENV. Run bash deploy/setup-vps.sh first."; exit 1; }

echo "→ Project database"
bash deploy/bootstrap-project-db.sh vynlist_db vynlist_app "$API_ENV" DATABASE_URL

echo "→ API secrets"
# Generated once and never printed.
if ! grep -q '^BETTER_AUTH_SECRET=..*' "$API_ENV"; then
  (umask 077 && echo "BETTER_AUTH_SECRET=$(openssl rand -hex 32)" >> "$API_ENV")
  echo "✓ Generated BETTER_AUTH_SECRET"
fi

echo "→ Build images"
# What runs now, not the last build: a failed deploy may have left a newer "latest" behind.
has_previous=true
for s in api web; do
  id="$(app ps -q "$s" 2>/dev/null || true)"
  if [[ -n "$id" ]]; then
    docker tag "$(docker inspect -f '{{.Image}}' "$id")" "vynlist-$s:previous"
  else
    has_previous=false
  fi
done
app --profile tools build

echo "→ Migrations"
app run --rm migrate

echo "→ API, worker, web and cache"
if ! app up -d --wait --remove-orphans redis api worker web; then
  app logs --tail 50 api worker web || true
  if $has_previous; then
    echo "✗ The new version did not start. Restoring the previous one (migrations stay applied)."
    for s in api web; do docker tag "vynlist-$s:previous" "vynlist-$s:latest"; done
    app up -d --wait --no-build redis api worker web
  fi
  exit 1
fi

echo "→ Caddy"
# Shared with the other projects: a site file that does not validate is never loaded.
backup="$(mktemp)"
trap 'rm -f "$backup"' EXIT
had_site=false
if [[ -f "$SITE" ]]; then
  cp "$SITE" "$backup"
  had_site=true
fi
install -m 644 deploy/caddy/vynlist.caddy "$SITE"
if ! caddy validate; then
  if $had_site; then install -m 644 "$backup" "$SITE"; else rm -f "$SITE"; fi
  echo "✗ Invalid Caddy configuration. The previous one was restored and nothing was reloaded."
  exit 1
fi
caddy reload

docker image prune -f >/dev/null
echo "✓ Deploy finished: ${APP_VERSION:0:7}"
