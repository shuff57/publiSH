#!/usr/bin/env bash
# Build and deploy PRODUCTION (top-level wrangler.toml: Worker "3d4u" on 4u3d.lefthanddev.com,
# D1 "3d4u", R2 "3d4u-images").
#
#   bash scripts/deploy-prod.sh     (npm run deploy)
#
# The publishable key comes from .prod.vars (gitignored), one line:
#   NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_live_...
# It may be missing before launch: the shop then stays offline, because the Go Live switch
# (Admin → Settings) refuses to open without live keys and the webhook secret. A TEST key is
# always refused here. Secrets live on the Worker (`npx wrangler secret put NAME`), never in files.
# .env.local is moved aside during the build so local-only values never reach the bundle.
set -euo pipefail
cd "$(dirname "$0")/.."
export CLOUDFLARE_ACCOUNT_ID=YOUR_CLOUDFLARE_ACCOUNT_ID

PK=""
[ -f .prod.vars ] && PK=$(grep '^NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=' .prod.vars | cut -d= -f2- || true)

case "$PK" in
  "") echo "No Stripe publishable key in .prod.vars: deploying with checkout off (the shop cannot go live)." ;;
  pk_live_*)
    SECRETS=$(npx wrangler secret list 2>/dev/null || true)
    for name in AUTH_SECRET STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET; do
      echo "$SECRETS" | grep -q "\"$name\"" || { echo "Refusing: Worker secret $name is not set (npx wrangler secret put $name)." >&2; exit 1; }
    done ;;
  *) echo "Refusing: production takes only a Stripe LIVE publishable key (pk_live_...)." >&2; exit 1 ;;
esac

# Unapplied migrations break inserts that use new columns; then snapshot the database.
node scripts/check-migrations.mjs
node scripts/backup-db.mjs

restore() { [ -f .env.local.deploying ] && mv .env.local.deploying .env.local || true; }
trap restore EXIT
[ -f .env.local ] && mv .env.local .env.local.deploying

# The publishable key is a runtime var on the Worker (STRIPE_PUBLISHABLE_KEY), not baked into the
# build, so the same build can serve every site on the platform.
NEXT_PUBLIC_CONTACT_ORIGIN="https://contact.lefthanddev.com" \
  npx opennextjs-cloudflare build
VARS=()
[ -n "$PK" ] && VARS=(--var "STRIPE_PUBLISHABLE_KEY:$PK")
npx opennextjs-cloudflare deploy -- "${VARS[@]}"
node scripts/wait-live.mjs https://4u3d.lefthanddev.com
