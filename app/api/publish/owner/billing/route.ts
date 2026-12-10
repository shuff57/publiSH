import { flashQuery } from '@/lib/billing-flash';
import { applyBillingPatch } from '@/lib/billing-store';
import { StripeError, isStripeLink, createCardLink, createSetupInvoice, createSubscriptionLink, ensureCustomer, parseDollars, stripeMode, type StripeOpts } from '@/lib/billing-stripe';
import { getD1 } from '@/lib/db';
import { HOSTING_NAME, type HostingPlan, type Interval } from '@/lib/hosting-plans';
import { TERMS_URL, termsPublic } from '@/lib/hosting-terms';
import { currentOwner, ownerEnv, ownerSecret, sameOrigin } from '@/lib/publish-owner';
import { boardRows } from '@/lib/publish-owner-sites';
import { cleanEmail } from '@/lib/owner-input';
import { site } from '@/lib/site';
import { SITES, type SiteKey } from '@/lib/sites';
import { blankSite, readLedgerStrict } from '@/lib/trials';

// The billing buttons on publiSH's own /admin (showcase Worker only): form POST { site, action, ... }.
// Owner session only (lib/publish-owner.ts). Each action asks the OWNER's Stripe account (key
// PUBLISH_STRIPE_SECRET_KEY, lib/billing-stripe.ts) to make one thing and comes back to /admin showing its
// link to copy and send. Nothing here charges anyone, and none of it changes a site: the ledger changes
// only when Stripe reports a payment back through the webhook.
const ACTIONS = ['setup_invoice', 'subscribe_link', 'card_link'] as const;
type Action = (typeof ACTIONS)[number];

const back = (origin: string, query: string) => new Response(null, { status: 303, headers: { location: `${origin}/admin${query}`, 'cache-control': 'no-store' } });
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return back(origin, '?error=signed_out');

  const form = await req.formData().catch(() => null);
  const key = String(form?.get('site') ?? '');
  const action = String(form?.get('action') ?? '') as Action;
  const known = form && ACTIONS.includes(action) ? await boardRows(getD1()).then((rows) => rows.some((r) => r.key === key), () => false) : false;
  if (!form || !known) return back(origin, '?error=billing_failed');
  const at = `#site-${encodeURIComponent(key)}`;

  const secret = (process.env as Record<string, string | undefined>).PUBLISH_STRIPE_SECRET_KEY;
  if (!stripeMode(secret)) return back(origin, `?error=billing_off${at}`);
  const stripe: StripeOpts = { key: secret! };

  try {
    const db = getD1();
    const row = (await readLedgerStrict(db)).get(key) ?? blankSite(key);
    const name = row.client || SITES[key as SiteKey]?.name || key;

    // What each action needs, checked before Stripe is asked anything.
    // Read as meant: "Jane Doe <jane@example.com>", mailto:, quotes and spaces all give the bare address.
    const email = cleanEmail(String(form.get('email') ?? '')) ?? '';
    // A preview's login address is made up (nobody reads it), so receipts to it would vanish.
    if (!row.stripeCustomerId && (!EMAIL.test(email) || /@preview\.lefthanddev\.com$/i.test(email))) return back(origin, `?error=billing_email&site=${encodeURIComponent(key)}${at}`);
    let amountCents = 0;
    if (action === 'setup_invoice') {
      // The amount box can be on the card twice (under the setup-fee note and in Billing), both sending with the
      // same form: the one that reads as dollars wins, else the first that was filled in.
      const filled = form.getAll('amount').map(String).filter((v) => v.trim());
      const typed = filled.find((v) => parseDollars(v)) ?? filled[0] ?? '';
      amountCents = parseDollars(typed) ?? 0;
      // A refused amount comes back to its field (not money, so the address may carry it), with the error beside it.
      if (!amountCents) return back(origin, `?error=billing_amount&site=${encodeURIComponent(key)}&amount=${encodeURIComponent(typed.slice(0, 24))}${at}`);
    }
    const plan = (String(form.get('plan') ?? row.plan) || 'site') as HostingPlan;
    const interval = String(form.get('interval') ?? 'month') as Interval;
    if (action === 'subscribe_link' && (!(plan in HOSTING_NAME) || (interval !== 'month' && interval !== 'year'))) return back(origin, `?error=billing_failed${at}`);
    if (action === 'card_link' && !row.stripeCustomerId) return back(origin, `?error=billing_nocustomer${at}`);

    const customerId = await ensureCustomer(stripe, { siteKey: key, name, email, existingId: row.stripeCustomerId });
    // Keep the customer straight away: later events find the site by it, and a retry won't make a second one.
    if (customerId !== row.stripeCustomerId) await applyBillingPatch(db, key, { stripeCustomerId: customerId });

    const returnUrl = `${origin}/pricing`;
    // The hosting terms are linked from the invoice and the Checkout page only once that page is public.
    const termsUrl = termsPublic(ownerEnv()) ? TERMS_URL : undefined;
    const made =
      action === 'setup_invoice'
        ? await createSetupInvoice(stripe, { customerId, siteKey: key, siteName: name, amountCents, termsUrl })
        : action === 'subscribe_link'
          ? await createSubscriptionLink(stripe, { customerId, siteKey: key, siteName: name, plan, interval, returnUrl, termsUrl })
          : await createCardLink(stripe, { customerId, returnUrl });

    // The link goes back in the address of the owner's own, never-cached admin page, once, to copy.
    if (!isStripeLink(made.url)) return back(origin, `?error=billing_failed${at}`);
    return back(origin, `?${await flashQuery({ site: key, made: action, url: made.url, why: '' }, ownerSecret()!)}${at}`);
  } catch (e) {
    // Stripe's reason is signed too: the board only repeats words this route wrote.
    const why = e instanceof StripeError ? `&${await flashQuery({ site: key, made: '', url: '', why: e.detail }, ownerSecret()!)}` : '';
    return back(origin, `?error=billing_failed${why}${at}`);
  }
}
