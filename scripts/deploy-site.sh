#!/usr/bin/env bash
# Build and deploy a client site's own PRODUCTION Worker (wrangler env "<key>", beside its "<key>-staging" copy).
#
#   bash scripts/deploy-site.sh <key>
#
# Connect reads runtime shop settings. Only publish-demo holds the live platform Stripe key.
# Apply migrations first (npx wrangler d1 migrations apply <db> --remote --env <key>); this checks them, then
# snapshots the database to backups/ before anything is built.
set -euo pipefail
cd "$(dirname "$0")/.."
export CLOUDFLARE_ACCOUNT_ID=YOUR_CLOUDFLARE_ACCOUNT_ID

KEY="${1:-}"
[[ "$KEY" =~ ^[a-z0-9-]+$ ]] && [[ "$KEY" != *-staging ]] && grep -qx "\[env\.$KEY\]" wrangler.toml && grep -qx "\[env\.$KEY-staging\]" wrangler.toml || {
  echo "Usage: bash scripts/deploy-site.sh <key>, a client site with its own [env.<key>] beside [env.<key>-staging] in wrangler.toml" >&2; exit 1; }
DB=$(sed -n "/^\[\[env\.$KEY\.d1_databases\]\]/,/^$/s/^database_name = \"\(.*\)\"/\1/p" wrangler.toml)
URL=$(sed -n "/^\[env\.$KEY\.vars\]/,/^\[/s/^NEXT_PUBLIC_SITE_URL = \"\(.*\)\"/\1/p" wrangler.toml)
[ -n "$DB" ] && [ -n "$URL" ] || { echo "Refusing: [env.$KEY] needs a D1 database and NEXT_PUBLIC_SITE_URL." >&2; exit 1; }

# Fails (and stops here) when the list can't be read, except for a Worker not yet deployed.
if ! SECRETS=$(npx wrangler secret list --env "$KEY" 2>&1); then
  grep -qE '10007|Worker "[^"]+".* not found' <<<"$SECRETS" || { echo "Refusing: could not read the Worker's secrets." >&2; exit 1; }
fi
if grep -oE '"(NEXT_PUBLIC_)?STRIPE_[A-Z0-9_]+"' <<<"$SECRETS" |
  grep -vE '^"STRIPE_CONNECT_(PUBLISHABLE_KEY|BROKER_KEY|SELLER_EMAIL|SELLER_COUNTRY|SELLER_WEBSITE)"$' >/dev/null; then
  echo "Refusing: the $KEY Worker holds a Stripe credential that belongs on the platform." >&2; exit 1
fi

node scripts/check-migrations.mjs --env "$KEY"
mkdir -p backups
npx wrangler d1 export "$DB" --env "$KEY" --remote --output="backups/$DB-$(date -u +%Y%m%dT%H%M%S).sql"

restore() { [ -f .env.local.deploying ] && mv .env.local.deploying .env.local || true; }
trap restore EXIT
[ -f .env.local ] && mv .env.local .env.local.deploying
NEXT_PUBLIC_CONTACT_ORIGIN="https://contact.lefthanddev.com" npx opennextjs-cloudflare build
if grep -rlqE 'pk_(test|live)_[A-Za-z0-9]{20,}' .open-next --include=*.js --include=*.mjs 2>/dev/null; then
  echo "Refusing: a Stripe key was baked into the build." >&2; exit 1
fi
node scripts/check-cloudflare-build.mjs
npx opennextjs-cloudflare deploy -- --env "$KEY"
node scripts/wait-live.mjs "$URL"
