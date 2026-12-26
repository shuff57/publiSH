#!/usr/bin/env bash
# Build and deploy a staging copy on workers.dev. Every site runs the same build; the wrangler env
# picks the site (its SITE var), database, bucket and secrets.
#
#   bash scripts/deploy-staging.sh              4U3D staging     (env "staging")
#   bash scripts/deploy-staging.sh <key>        any other site   (env "<key>-staging", scripts/new-site.mjs)
#   bash scripts/deploy-staging.sh all          one build, deployed to every staging site
#   NO_BUILD=1 bash scripts/deploy-staging.sh example   reuse the last build
#
# Nothing site-specific is baked into the build: the Stripe publishable key is passed to each
# Worker as a runtime var (STRIPE_PUBLISHABLE_KEY), read from that site's gitignored vars file.
# .env.local is moved aside during the build so local-only values (localhost contact origin,
# local secrets) never end up in the bundle.
set -euo pipefail
cd "$(dirname "$0")/.."
export CLOUDFLARE_ACCOUNT_ID=YOUR_CLOUDFLARE_ACCOUNT_ID

# Per site: wrangler env, address, and the file holding its Stripe TEST publishable key. 4U3D came
# first and keeps env "staging" and .dev.vars; every other site follows <key>-staging. Its key was 3d4u until
# 2026-12-21, so 3d4u still names it here.
is_4u3d() { [ "$1" = 4u3d ] || [ "$1" = 3d4u ]; }
env_of() { is_4u3d "$1" && echo staging || echo "$1-staging"; }
url_of() { echo "https://$( is_4u3d "$1" && echo 4u3d-staging || echo "$1-staging" ).your-account.workers.dev"; }
vars_of() { is_4u3d "$1" && echo .dev.vars || echo ".$1-staging.vars"; }
all_sites() { echo 4u3d; sed -nE 's/^\[env\.([a-z0-9-]+)-staging\]$/\1/p' wrangler.toml; }

case "${1:-4u3d}" in
  all) mapfile -t SITES < <(all_sites) ;;
  3d4u) SITES=(4u3d) ;;
  *) SITES=("${1:-4u3d}")
     grep -qx "\[env\.$(env_of "${SITES[0]}")\]" wrangler.toml || {
       echo "Unknown site: ${SITES[0]} (no [env.$(env_of "${SITES[0]}")] in wrangler.toml; see scripts/new-site.mjs)" >&2; exit 1; } ;;
esac

pk_of() {
  local f; f=$(vars_of "$1")
  [ -f "$f" ] || { echo ""; return; }
  grep '^NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=' "$f" | cut -d= -f2- || true
}

# Check every key before building anything.
for s in "${SITES[@]}"; do
  PK=$(pk_of "$s")
  case "$PK" in
    pk_test_*) ;;
    "") is_4u3d "$s" && { echo "Refusing: no Stripe test publishable key in $(vars_of "$s")" >&2; exit 1; }
        echo "$s: no Stripe key in $(vars_of "$s"), so checkout stays off there." ;;
    *) echo "Refusing: staging must use a Stripe TEST publishable key ($s)" >&2; exit 1 ;;
  esac
done

# Every site's own D1 must have every migration before this build reaches it (read-only check).
ENV_ARGS=()
for s in "${SITES[@]}"; do ENV_ARGS+=(--env "$(env_of "$s")"); done
node scripts/check-migrations.mjs "${ENV_ARGS[@]}"

if [ -z "${NO_BUILD:-}" ]; then
  restore() { [ -f .env.local.deploying ] && mv .env.local.deploying .env.local || true; }
  trap restore EXIT
  [ -f .env.local ] && mv .env.local .env.local.deploying
  NEXT_PUBLIC_CONTACT_ORIGIN="https://contact.lefthanddev.com" npx opennextjs-cloudflare build
  restore
  # One build for every site: nothing site-specific may be inlined into it.
  if grep -rlqE 'pk_(test|live)_[A-Za-z0-9]{20,}' .open-next --include=*.js --include=*.mjs 2>/dev/null; then
    echo "Refusing: a Stripe key was baked into the build (should be a runtime var)." >&2; exit 1
  fi
fi
node scripts/check-cloudflare-build.mjs

for s in "${SITES[@]}"; do
  PK=$(pk_of "$s")
  VARS=()
  [ -n "$PK" ] && VARS=(--var "STRIPE_PUBLISHABLE_KEY:$PK")
  npx opennextjs-cloudflare deploy -- --env "$(env_of "$s")" "${VARS[@]}"
  node scripts/wait-live.mjs "$(url_of "$s")"
done
