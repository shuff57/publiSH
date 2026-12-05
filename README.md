# publiSH

A website builder and host for small businesses, by [Left Hand Dev](https://lefthanddev.com): one Next.js
build on Cloudflare Workers (OpenNext), D1, R2 and Auth.js that runs several sites, each as its own Worker
with its own database, photos, login and admin. Live at [publish.lefthanddev.com](https://publish.lefthanddev.com).

- **Page builder**: sections with preset layouts, a live preview, editing right on the page, drafts,
  scheduled publishing and version history.
- **Templates**: 21 designs, each with its own colours and fonts, applied to a draft and made live on Publish.
- **Site style**: colour palettes (one follows the visitor's light or dark setting), font pairings and
  button shapes, every combination checked for WCAG AA contrast.
- **Shop**: a seasonal "menu" of products, cart, Stripe checkout, orders, pickup, reviews and privacy requests.
- **publiSH's own site** is drawn by the same build (`SITE=showcase`, `lib/showcase.ts`), with a Try it panel
  that restyles any page with the editor's own choices.

The `SITE` var picks the site from `lib/sites.ts`. 3D4U (3d4u.lefthanddev.com) is the first site and the
default; `example` is a made-up second one.

## Run it locally

```bash
npm ci
npx wrangler d1 migrations apply 3d4u --local   # wrangler.toml: put your Cloudflare account and D1 IDs in before deploying
npx next dev --webpack -p 3400
```

Local secrets live in two gitignored files: `.dev.vars` (Worker env) and `.env.local`. Both need
`AUTH_SECRET=<random>` and `AUTH_TRUST_HOST=true`. To see publiSH's own site, run with `SITE=showcase`.

## Checks

```bash
npx tsc --noEmit && npm run lint && npm test
```

## Licence

All rights reserved, Left Hand Dev. The template photos are CC0 (public/templates/CREDITS.md).
