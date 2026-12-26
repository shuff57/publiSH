#!/usr/bin/env bash
# Build and deploy publiSH's site and template demos: Worker "publish-demo" (wrangler.toml
# [env.showcase], lib/showcase.ts). publish.lefthanddev.com reaches it through publiSH's Worker
# (publish-site/worker.js), so deploy this one first.
#
#   bash scripts/deploy-demo.sh             (npm run deploy:demo)
#   bash scripts/deploy-demo.sh --staging   publiSH's staging copy, Worker "publish-staging" (check here first)
#   NO_BUILD=1 bash scripts/deploy-demo.sh  reuse the last build
set -euo pipefail
cd "$(dirname "$0")/.."
export CLOUDFLARE_ACCOUNT_ID=YOUR_CLOUDFLARE_ACCOUNT_ID
ENV=showcase URL=https://publish-demo.your-account.workers.dev
[ "${1:-}" = --staging ] && ENV=showcase-stage URL=https://publish-staging.your-account.workers.dev
# Its D1 must have every migration before this build reaches it (read-only check).
node scripts/check-migrations.mjs --env "$ENV"

if [ -z "${NO_BUILD:-}" ]; then
  restore() { [ -f .env.local.deploying ] && mv .env.local.deploying .env.local || true; }
  trap restore EXIT
  [ -f .env.local ] && mv .env.local .env.local.deploying
  NEXT_PUBLIC_CONTACT_ORIGIN="https://contact.lefthanddev.com" npx opennextjs-cloudflare build
  restore
fi
node scripts/check-cloudflare-build.mjs
npx opennextjs-cloudflare deploy -- --env "$ENV"
# publiSH's pages and every demo must answer (wait-live.mjs checks a shop's home page instead).
KEYS=$(npx --silent tsx scripts/publish-site-shots.ts --keys)
[ -n "$KEYS" ] || { echo "No template keys" >&2; exit 1; }
PATHS="/ /templates /pricing /start"
for key in $KEYS; do PATHS="$PATHS /demo/$key /demo/$key/view"; done
for path in $PATHS; do
  for try in 1 2 3 4 5 6; do
    code=$(curl -s -o /dev/null -w '%{http_code}' "$URL$path") && [ "$code" = 200 ] && break
    sleep 5
  done
  [ "$code" = 200 ] || { echo "$path answered $code" >&2; exit 1; }
done
echo "publiSH's pages and all demos answer on $URL"
