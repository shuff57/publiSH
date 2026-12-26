#!/usr/bin/env bash
# Build and deploy PRODUCTION (top-level wrangler.toml: Worker "3d4u" on 4u3d.lefthanddev.com,
# D1 "3d4u", R2 "3d4u-images").
#
#   bash scripts/deploy-prod.sh     (npm run deploy)
#
# The shop's live publishable key and broker credential are runtime bindings. Stripe's API key stays on publish-demo.
# .env.local is moved aside during the build so local-only values never reach the bundle.
set -euo pipefail
cd "$(dirname "$0")/.."
export CLOUDFLARE_ACCOUNT_ID=YOUR_CLOUDFLARE_ACCOUNT_ID

if ! SECRETS=$(npx wrangler secret list 2>&1); then
  grep -qE '10007|Worker "[^"]+".* not found' <<<"$SECRETS" || { echo "Refusing: could not read the Worker's secrets." >&2; exit 1; }
fi
if grep -oE '"(NEXT_PUBLIC_)?STRIPE_[A-Z0-9_]+"' <<<"$SECRETS" |
  grep -vE '^"STRIPE_CONNECT_(PUBLISHABLE_KEY|BROKER_KEY|SELLER_EMAIL|SELLER_COUNTRY|SELLER_WEBSITE)"$' >/dev/null; then
  echo "Refusing: the production Worker holds a Stripe credential that belongs on the platform." >&2; exit 1
fi

# Unapplied migrations break requests that use new tables or columns (read-only check of D1 "3d4u"); then
# snapshot the database.
node scripts/check-migrations.mjs
node scripts/backup-db.mjs

restore() { [ -f .env.local.deploying ] && mv .env.local.deploying .env.local || true; }
trap restore EXIT
[ -f .env.local ] && mv .env.local .env.local.deploying

# The shared build has no site-specific Stripe settings.
NEXT_PUBLIC_CONTACT_ORIGIN="https://contact.lefthanddev.com" \
  npx opennextjs-cloudflare build
node scripts/check-cloudflare-build.mjs
npx opennextjs-cloudflare deploy
node scripts/wait-live.mjs https://4u3d.lefthanddev.com
