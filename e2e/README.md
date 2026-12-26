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

- **Global setup** creates a throwaway admin `e2e-admin@4u3d.test`. Sign-in is LeftHandDev now, so there is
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
(setup and teardown use `wrangler d1 execute` on `3d4u-staging`, 4U3D's staging D1, which keeps its name after the
site key became 4u3d).

## The page editor's views

The page editor opens for everyone in one view (`page-editor.spec`). The older ones (Guided, Full canvas,
Advanced) are under its three dots, and the browser remembers a pick. A spec about an older view calls
`pickEditorView` (`e2e/editor-view.ts`) before the page opens. An address with `?panel=` always opens the
page editor.

## Without staging

Most specs also run against `wrangler dev` on your own machine. Set both of these, or neither (one alone
stops the run, so the site and the SQL are never two different places):

- `E2E_BASE_URL=http://localhost:<port>`
- `E2E_LOCAL_STATE=<folder>`: the folder `wrangler dev --env staging --persist-to <folder>` keeps its
  database in. The SQL then uses `--local --persist-to <folder>`, never `--remote`.

The database needs the migrations, one current menu (`scripts/seed-sample.ts`) and `shop_settings.live = 1`.
The admin specs also need a published Home that opens with a scene (a heading, a photo and at least two links).
"checking payment setup" and "setup saves" only run while the shop is offline (`live = 0`).
"a payment reminder" needs that too, no Stripe keys, and a site that cannot send email: start the local server from a
copy of wrangler.toml without `[[env.staging.send_email]]`.
`E2E_AUTH_SECRET` is the made-up `AUTH_SECRET` the local server was started with. The database file takes one
writer at a time, so keep the one worker the config sets. checkout, tax, guest-book and the paid part of
custom need the real Stripe sandbox, its webhook and real email, so those stay on staging. Going live needs
Stripe keys to be set: made-up ones are enough for go-live.spec.

## A client's site

4U3D has no classes, sells from a cart and opens itself, so `client-site.spec` runs against a made-up client's site
(`e2e/client-site.json`), on your own machine only. Start the local server as above, with these added to its variables:

- `SITE=juniper` and `SITE_CONFIG=<client-site.json on one line>`
- `PREVIEW=open` for the site while it is still being made; leave it out for the site open to visitors.

Keep `[[env.staging.send_email]]` in its wrangler.toml: asking the team to open the site is only offered when the site can send email.
The database also needs a published Home page, or the "still being made" tests fail.
Then run it once for each stage, each on its own fresh database:

```
E2E_CLIENT_SITE=live    npx playwright test e2e/client-site.spec.ts   # booking a day, "Ask to buy this"
E2E_CLIENT_SITE=preview npx playwright test e2e/client-site.spec.ts   # "Publish this page?", "Ask them to open my site"
```

The contact form's script comes from a file, not from its live address, and what it would send is stopped and read by the
test: `E2E_CONTACT_EMBED=<path to embed.client.js>`, or the `lhd-contact` checkout beside this one. The tests of the other
stage are skipped, and in a run without `E2E_CLIENT_SITE` so are all of them. `owner-view.spec` (the owner's bar and the logo) runs on
4U3D like the rest.
