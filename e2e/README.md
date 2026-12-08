# End-to-end tests (Playwright, against staging)

```
npm run e2e                                   # everything, phone (Pixel 7) and desktop
npx playwright test e2e/checkout.spec.ts      # one file
npx playwright show-report e2e/.report        # last run, with traces of failures
```

They run against `https://4u3d-staging.your-account.workers.dev` (override with `E2E_BASE_URL`; the config
refuses production). Deploy staging first (`npm run deploy:staging`) so the tests see the code you
changed.

What a run does to staging:

- **Global setup** creates a throwaway admin `e2e-admin@3d4u.test`. Sign-in is LeftHandDev now, so there is
  no password to type: setup MINTS the admin's session cookie with the staging Worker's `AUTH_SECRET`
  (export it as `E2E_AUTH_SECRET` for the run; never write it to a file or commit it) and checks staging
  accepts it. The admin's row gets a random password nobody knows. It also adds a fixture piece ("E2E test piece …", $1, limited
  run of 50) to the current menu, so the checkouts never use real pieces.
- **checkout.spec** places 2 real Stripe **sandbox** orders (shipped and pickup) with card 4242…,
  waits for the webhook to mark them paid, then marks them shipped / ready for pickup in the admin.
  Buyers are `e2e-…@example.com` (never delivered). The maker alert goes to the address in staging
  Settings, so the team mailbox gets 2 "E2E Test" order alerts per run.
- **Global teardown** archives the fixture piece and deletes the throwaway admin. The test orders stay.

Also checked on every public page: HTTP 200, no console errors, no sideways scroll, a meta
description, and axe-core WCAG 2.2 A/AA (this replaced the old example `scripts/a11y-audit.mjs`).
The admin pages are checked signed in, read-only.

Needs: `E2E_AUTH_SECRET` (above), `npx playwright install chromium` once, and a wrangler login on the Left Hand Dev account
(setup and teardown use `wrangler d1 execute` on `3d4u-staging`).
