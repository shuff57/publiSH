// The billing buttons on the owner's board (app/api/publish/owner/billing, components/owner/OwnerAdmin.tsx):
// who may press them, what they ask Stripe for, what comes back to the page, and what the page shows.
// Stripe is a stand-in; nothing leaves this machine.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';

let sqlite: DatabaseSync;
let cookieHeader = '';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { to });
  },
}));

// termsPublic is spied on so the "public" case can be shown without the real, still-bracketed terms.
vi.mock('@/lib/hosting-terms', async (orig) => {
  const m = await orig<typeof import('@/lib/hosting-terms')>();
  return { ...m, termsPublic: vi.fn(m.termsPublic) };
});

const terms = await import('@/lib/hosting-terms');
const owner = await import('@/lib/publish-owner');
const { setSiteKey } = await import('@/lib/site');
const { showcaseGate, withOwnerAdminHeaders } = await import('@/lib/showcase');
const billingRoute = await import('@/app/api/publish/owner/billing/route');
const { default: AdminPage } = await import('@/app/(admin)/admin/page');

const ORIGIN = 'https://publish.lefthanddev.com';
const SESSION = 's'.repeat(48);
const KEY = 'sk_test_' + 'k'.repeat(24);
const INVOICE = 'https://invoice.stripe.com/i/acct_1/test_inv';
const CHECKOUT = 'https://checkout.stripe.com/c/pay/cs_test_1';
const PORTAL = 'https://billing.stripe.com/p/session/test_1';

// A Stripe that records every call and answers like the real one, unless told otherwise.
interface StripeCall { path: string; form: Record<string, string> }
let stripeCalls: StripeCall[] = [];
let stripeAnswer: (path: string) => Response | null = () => null;
function pretendStripe() {
  stripeCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://api.stripe.com/v1')) {
        const p = url.replace('https://api.stripe.com/v1', '');
        stripeCalls.push({ path: p, form: Object.fromEntries(new URLSearchParams(String(init?.body))) });
        const custom = stripeAnswer(p);
        if (custom) return custom;
        if (p === '/customers') return Response.json({ id: 'cus_new' });
        if (p === '/invoices') return Response.json({ id: 'in_1' });
        if (p === '/invoiceitems') return Response.json({ id: 'ii_1' });
        if (p === '/invoices/in_1/finalize') return Response.json({ id: 'in_1', hosted_invoice_url: INVOICE });
        if (p === '/checkout/sessions') return Response.json({ id: 'cs_test_1', url: CHECKOUT });
        if (p === '/billing_portal/sessions') return Response.json({ url: PORTAL });
      }
      // Everything else (the sites' reachability checks, visit counts) is "nobody home".
      throw new Error('offline');
    })
  );
}

const post = (body: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/publish/owner/billing`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader, ...headers }, body: new URLSearchParams(body) });
const session = async () => (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
const where = (res: Response) => new URL(res.headers.get('location') ?? '', ORIGIN);
const { flashQuery } = await import('@/lib/billing-flash');
/** The address parameters the route would redirect with for this result, signed with the owner secret. */
const flashed = async (f: { site?: string; made?: string; url?: string; why?: string }, at?: number) =>
  Object.fromEntries(new URLSearchParams(await flashQuery({ site: 'testcandles', made: '', url: '', why: '', ...f }, SESSION, at)));
const query = (res: Response) => Object.fromEntries(where(res).searchParams);
const row = (key: string) => sqlite.prepare('SELECT * FROM hosted_sites WHERE site_key = ?').all(key)[0] as Record<string, unknown>;
const render = async (q: Record<string, string> = {}) => renderToStaticMarkup((await AdminPage({ searchParams: Promise.resolve(q) })) as ReactElement);

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(TEST_LEDGER_SQL);
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
  vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', KEY);
  stripeAnswer = () => null;
  pretendStripe();
  cookieHeader = await session();
  // Each test starts with the real rule (the terms still have choices left, so not public).
  vi.mocked(terms.termsPublic).mockImplementation(((await vi.importActual<typeof import('@/lib/hosting-terms')>('@/lib/hosting-terms')).termsPublic) as never);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey('4u3d');
});

describe('who may press the billing buttons', () => {
  const ask = { site: 'testcandles', action: 'setup_invoice', amount: '250', email: 'client@example.com' };

  it('nobody on a site that is not publiSH, from another origin, or signed out', async () => {
    setSiteKey('4u3d');
    expect((await billingRoute.POST(post(ask))).status).toBe(404);
    setSiteKey('showcase');
    expect((await billingRoute.POST(post(ask, { origin: 'https://evil.example' }))).status).toBe(403);
    cookieHeader = '';
    expect(where(await billingRoute.POST(post(ask))).searchParams.get('error')).toBe('signed_out');
    expect(stripeCalls).toHaveLength(0);
  });

  it('is let through publiSH’s gate as a POST', () => {
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/owner/billing`, { method: 'POST' }))).toBeNull();
    // The board's Make a password button posts here; without it the showcase Worker answers 405.
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/owner/preview-password`, { method: 'POST' }))).toBeNull();
    // The Marketing tab's forms post here; without it the showcase Worker answers 405.
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/owner/marketing`, { method: 'POST' }))).toBeNull();
  });

  it('lets the Marketing tab through publiSH’s gate, owner-only headers and all, but nothing else under /admin/', () => {
    expect(showcaseGate(new Request(`${ORIGIN}/admin/marketing`))).toBeNull();
    expect(showcaseGate(new Request(`${ORIGIN}/admin`))).toBeNull();
    for (const other of ['/admin/pages', '/admin/marketing/x', '/admin/settings']) {
      expect(showcaseGate(new Request(`${ORIGIN}${other}`))!.status).toBe(302);
    }
    const page = withOwnerAdminHeaders(new Request(`${ORIGIN}/admin/marketing`), new Response('ok', { headers: { 'content-security-policy': "default-src 'self'" } }));
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const elsewhere = withOwnerAdminHeaders(new Request(`${ORIGIN}/templates`), new Response('ok'));
    expect(elsewhere.headers.get('x-robots-tag')).toBeNull();
  });

  it('says Stripe is not connected, and asks Stripe nothing, when the key is missing or is not a Stripe key', async () => {
    for (const key of ['', 'pk_test_abc', 'whsec_abc']) {
      vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', key);
      expect(where(await billingRoute.POST(post(ask))).searchParams.get('error')).toBe('billing_off');
    }
    expect(stripeCalls).toHaveLength(0);
  });

  it('refuses a site it does not host and an action it does not have', async () => {
    expect(where(await billingRoute.POST(post({ ...ask, site: 'nope' }))).searchParams.get('error')).toBe('billing_failed');
    expect(where(await billingRoute.POST(post({ ...ask, action: 'refund' }))).searchParams.get('error')).toBe('billing_failed');
    expect(stripeCalls).toHaveLength(0);
  });
});

describe('what it checks before it asks Stripe anything', () => {
  const err = async (body: Record<string, string>) => where(await billingRoute.POST(post(body))).searchParams.get('error');

  it('wants a real email for a new customer, a readable amount, and a customer for the card link', async () => {
    expect(await err({ site: 'testcandles', action: 'setup_invoice', amount: '250' })).toBe('billing_email');
    expect(await err({ site: 'testcandles', action: 'setup_invoice', amount: '250', email: 'not-an-email' })).toBe('billing_email');
    // The preview login is made up: nobody reads it, so receipts to it would vanish.
    expect(await err({ site: 'testcandles', action: 'setup_invoice', amount: '250', email: 'testcandles@preview.lefthanddev.com' })).toBe('billing_email');
    expect(await err({ site: 'testcandles', action: 'setup_invoice', amount: 'lots', email: 'a@b.co' })).toBe('billing_amount');
    expect(await err({ site: 'testcandles', action: 'setup_invoice', amount: '99999999', email: 'a@b.co' })).toBe('billing_amount');
    expect(await err({ site: 'testcandles', action: 'card_link', email: 'a@b.co' })).toBe('billing_nocustomer');
    expect(await err({ site: 'testcandles', action: 'subscribe_link', plan: 'platinum', interval: 'month', email: 'a@b.co' })).toBe('billing_failed');
    expect(await err({ site: 'testcandles', action: 'subscribe_link', plan: 'site', interval: 'weekly', email: 'a@b.co' })).toBe('billing_failed');
    expect(stripeCalls).toHaveLength(0);
  });

  it('reads input the way it was meant, and gives a refused amount back to its field', async () => {
    // A pasted "Name <address>" and an amount in words-and-numbers pass the checks (they fail later only for want of Stripe).
    expect(String(await err({ site: 'testcandles', action: 'setup_invoice', amount: '250 dollars', email: 'Jane Doe <Jane@Example.com>' }))).not.toMatch(/billing_(email|amount)/);
    // A refused amount comes back with its site and what was typed, so the board reopens that box with it.
    const back = where(await billingRoute.POST(post({ site: 'testcandles', action: 'setup_invoice', amount: 'two fifty', email: 'a@b.co' })));
    expect(back.searchParams.get('error')).toBe('billing_amount');
    expect(back.searchParams.get('site')).toBe('testcandles');
    expect(back.searchParams.get('amount')).toBe('two fifty');
    // An email refusal names the site but never carries the address.
    const mail = where(await billingRoute.POST(post({ site: 'testcandles', action: 'setup_invoice', amount: '250', email: 'jane at example' })));
    expect(mail.searchParams.get('site')).toBe('testcandles');
    expect(mail.search).not.toContain('jane');
  });
});

describe('making a link', () => {
  it('a setup invoice: makes the customer, keeps its id, and comes back to the card with the link', async () => {
    const res = await billingRoute.POST(post({ site: 'testcandles', action: 'setup_invoice', amount: '$1,250.50', email: 'client@example.com' }));
    expect(res.status).toBe(303);
    const to = where(res);
    expect(to.pathname).toBe('/admin');
    expect(to.hash).toBe('#site-testcandles');
    expect(to.searchParams.get('link')).toBe(INVOICE);
    expect(to.searchParams.get('made')).toBe('setup_invoice');
    expect(to.searchParams.get('site')).toBe('testcandles');
    expect(to.searchParams.get('sig')).toBeTruthy();
    // ...and the board shows exactly that, straight from the route's own redirect.
    const html = await render(query(res));
    expect(html).toContain('Setup invoice made');
    expect(html).toContain(`value="${INVOICE}"`);
    expect(stripeCalls.map((c) => c.path)).toEqual(['/customers', '/invoices', '/invoiceitems', '/invoices/in_1/finalize']);
    expect(stripeCalls[0].form).toMatchObject({ email: 'client@example.com', 'metadata[site_key]': 'testcandles' });
    expect(stripeCalls[2].form.amount).toBe('125050');
    // The customer is on the ledger now, so the webhook can find the site by it. Nothing else changed.
    expect(row('testcandles')).toMatchObject({ stripe_customer_id: 'cus_new', status: 'preview', billing: '', setup_paid: 0 });
    // The key itself is nowhere in the answer.
    expect(res.headers.get('location')).not.toContain(KEY);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('links the hosting terms from the invoice and the checkout only once that page is public', async () => {
    // As it stands the terms still have choices in [brackets], so even with the switch on they are not public: no link.
    vi.stubEnv('PUBLISH_TERMS', 'live');
    await billingRoute.POST(post({ site: 'testcandles', action: 'setup_invoice', amount: '100', email: 'client@example.com' }));
    expect(stripeCalls.find((c) => c.path === '/invoices')!.form.footer).toBeUndefined();

    stripeCalls = [];
    vi.mocked(terms.termsPublic).mockReturnValue(true);
    await billingRoute.POST(post({ site: 'testcandles', action: 'setup_invoice', amount: '100' }));
    expect(stripeCalls.find((c) => c.path === '/invoices')!.form.footer).toBe('Hosting terms: https://publish.lefthanddev.com/terms');
    stripeCalls = [];
    await billingRoute.POST(post({ site: 'testcandles', action: 'subscribe_link', plan: 'site', interval: 'month' }));
    expect(stripeCalls[0].form['custom_text[submit][message]']).toContain('https://publish.lefthanddev.com/terms');
    // ...and the setup note on the board carries it too.
    sqlite.exec("UPDATE hosted_sites SET status = 'customer', plan = 'site', setup_paid = 0 WHERE site_key = 'testcandles'");
    expect(await render()).toContain('The hosting terms you’re agreeing to are here: https://publish.lefthanddev.com/terms');
  });

  it('a second one reuses the customer instead of making another, and needs no email', async () => {
    await billingRoute.POST(post({ site: 'testcandles', action: 'setup_invoice', amount: '100', email: 'client@example.com' }));
    stripeCalls = [];
    const res = await billingRoute.POST(post({ site: 'testcandles', action: 'subscribe_link', plan: 'shop', interval: 'year' }));
    expect(where(res).searchParams.get('link')).toBe(CHECKOUT);
    expect(stripeCalls.map((c) => c.path)).toEqual(['/checkout/sessions']);
    expect(stripeCalls[0].form).toMatchObject({ customer: 'cus_new', 'line_items[0][price_data][unit_amount]': '19000', 'subscription_data[metadata][plan]': 'shop' });
  });

  it('a card link needs the customer to exist, and then comes back with the portal address', async () => {
    sqlite.exec("UPDATE hosted_sites SET stripe_customer_id = 'cus_9' WHERE site_key = 'testcandles'");
    const res = await billingRoute.POST(post({ site: 'testcandles', action: 'card_link' }));
    expect(where(res).searchParams.get('link')).toBe(PORTAL);
    expect(stripeCalls[0].form.customer).toBe('cus_9');
  });

  it('works for a site with no ledger row yet (it is made on the way)', async () => {
    expect(row('example')).toBeUndefined();
    const res = await billingRoute.POST(post({ site: 'example', action: 'subscribe_link', plan: 'site', interval: 'month', email: 'j@example.com' }));
    expect(where(res).searchParams.get('link')).toBe(CHECKOUT);
    expect(row('example')).toMatchObject({ stripe_customer_id: 'cus_new' });
  });

  it('shows Stripe’s own reason when it refuses, and changes nothing else', async () => {
    stripeAnswer = (p) => (p === '/invoiceitems' ? Response.json({ error: { message: 'Amount must be at least 50 cents' } }, { status: 400 }) : null);
    const res = await billingRoute.POST(post({ site: 'testcandles', action: 'setup_invoice', amount: '0.25', email: 'client@example.com' }));
    const to = where(res);
    expect(to.searchParams.get('error')).toBe('billing_failed');
    expect(to.searchParams.get('why')).toBe('Amount must be at least 50 cents');
    expect(to.searchParams.get('link')).toBe('');
    expect(await render(query(res))).toContain('Stripe said: “Amount must be at least 50 cents');
    expect(row('testcandles')).toMatchObject({ status: 'preview', setup_paid: 0, billing: '' });
  });

  it('never hands back an address that is not Stripe’s', async () => {
    stripeAnswer = (p) => (p === '/checkout/sessions' ? Response.json({ id: 'cs_1', url: 'https://evil.example/pay' }) : null);
    const res = await billingRoute.POST(post({ site: 'testcandles', action: 'subscribe_link', plan: 'site', interval: 'month', email: 'a@b.co' }));
    expect(where(res).searchParams.get('error')).toBe('billing_failed');
    expect(res.headers.get('location')).not.toContain('evil.example');
  });
});

describe('what the board shows', () => {
  it('says Stripe is not connected, and turns the buttons off, without a key', async () => {
    vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', '');
    const html = await render();
    expect(html).toContain('Billing is off: Stripe isn’t connected yet');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Create setup invoice/);
  });

  it('says which mode Stripe is in, and turns the buttons on', async () => {
    const html = await render();
    expect(html).toContain('Stripe test mode');
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Create setup invoice/);
    expect(html).toContain('Create subscription link');
    // A site with no Stripe customer asks for the real email; there is no card link yet.
    expect(html).toContain('Customer’s email (for Stripe receipts)');
    // Asked once: the one field sends its value with both Stripe jobs.
    expect(html).toMatch(/<input[^>]*form="setup-[^"]*"[^>]*name="email"/);
    expect(html).toMatch(/<input[^>]*form="sub-[^"]*"[^>]*name="email"/);
    expect(html).not.toContain('Card-update link</button>');
    vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', 'sk_live_' + 'k'.repeat(24));
    expect(await render()).toContain('Stripe live mode.');
  });

  it('once a customer exists: no email box, and the card link appears', async () => {
    sqlite.exec("UPDATE hosted_sites SET stripe_customer_id = 'cus_1' WHERE site_key = 'testcandles'");
    const html = await render();
    expect(html).toContain('Card-update link</button>');
    // Only the other sites (with no customer) still ask for an email.
    const card = html.slice(html.indexOf('id="site-testcandles"'), html.indexOf('id="site-testdiner"'));
    expect(card).not.toContain('Customer’s email');
  });

  it('offers Make a password on a preview card, says what it did, and puts its error on that card', async () => {
    // The candle shop's card alone: up to the next card, wherever its stage puts it.
    const cardOf = (html: string) => {
      const at = html.indexOf('id="site-testcandles"');
      const next = html.indexOf('<li id="site-', at);
      return html.slice(at, next < 0 ? undefined : next);
    };
    const before = cardOf(await render());
    expect(before).toMatch(/<form[^>]*action="\/api\/publish\/owner\/preview-password"[^>]*>\s*<input type="hidden" name="site" value="testcandles"/);
    expect(before).toContain('>Make a password</button>');
    expect(cardOf(await render({ saved: 'testcandles', did: 'password' }))).toContain('new password made. Copy it below and send it');
    const failed = cardOf(await render({ error: 'password_failed', site: 'testcandles', did: 'password' }));
    expect(failed).toContain('the old password still works');
    // A customer has no preview password, so no button.
    sqlite.exec("UPDATE hosted_sites SET status = 'customer', plan = 'site' WHERE site_key = 'testcandles'");
    expect(cardOf(await render())).not.toContain('preview-password');
  });

  it('shows a link just made, once, for its own site only, with a copy button', async () => {
    const html = await render(await flashed({ made: 'setup_invoice', url: INVOICE }));
    const cn = html.slice(html.indexOf('id="site-testcandles"'), html.indexOf('id="site-testdiner"'));
    expect(cn).toContain('Setup invoice made');
    expect(cn).toContain(`value="${INVOICE}"`);
    expect(cn).toContain('Copy link');
    expect(html.split(INVOICE).length - 1).toBeGreaterThanOrEqual(1);
    const gg = html.slice(html.indexOf('id="site-testdiner"'));
    expect(gg.split('</li>')[0]).not.toContain(INVOICE);
  });

  it('shows nothing as a link that is not a Stripe address, even when it is signed', async () => {
    const html = await render(await flashed({ made: 'setup_invoice', url: 'https://evil.example/pay' }));
    expect(html).not.toContain('evil.example');
    expect(html).not.toContain('Setup invoice made');
    expect(await render(await flashed({ made: 'card_link', url: 'javascript:alert(1)' }))).not.toContain('javascript:');
  });

  // A stranger can write anything into a link and send it to the owner, whose cookie would ride along.
  // Their own checkout.stripe.com page is a real Stripe address: only the signature tells it from ours.
  describe('a link someone else wrote into an address', () => {
    const THEIRS = 'https://checkout.stripe.com/c/pay/cs_live_theirs';
    const shown = (html: string) => html.includes(THEIRS) || html.includes('Setup invoice made');

    it('is ignored when it has no signature', async () => {
      expect(shown(await render({ link: THEIRS, made: 'setup_invoice', site: 'testcandles' }))).toBe(false);
    });

    it('is ignored when the address was swapped after it was signed', async () => {
      const q = await flashed({ made: 'setup_invoice', url: INVOICE });
      expect(shown(await render({ ...q, link: THEIRS }))).toBe(false);
    });

    it('is ignored when the site, the kind or Stripe’s reason were changed', async () => {
      const q = await flashed({ made: 'setup_invoice', url: INVOICE });
      expect(await render({ ...q, site: 'testdiner' })).not.toContain(INVOICE);
      expect(await render({ ...q, made: 'card_link' })).not.toContain(INVOICE);
      const refused = await flashed({ why: 'Amount too small' });
      expect(await render({ error: 'billing_failed', ...refused, why: 'Call 555-0100 to fix this' })).not.toContain('555-0100');
    });

    it('is ignored when it was signed with some other key, or the key is missing', async () => {
      const other = Object.fromEntries(new URLSearchParams(await flashQuery({ site: 'testcandles', made: 'setup_invoice', url: INVOICE, why: '' }, 'x'.repeat(48))));
      expect(await render(other)).not.toContain(INVOICE);
      const { readFlash } = await import('@/lib/billing-flash');
      expect(await readFlash(await flashed({ made: 'setup_invoice', url: INVOICE }), null)).toBeNull();
    });

    it('is ignored once it is old, or from the future, and shown while fresh', async () => {
      const now = Math.floor(Date.now() / 1000);
      expect(await render(await flashed({ made: 'setup_invoice', url: INVOICE }, now - 14 * 60))).toContain(INVOICE);
      expect(await render(await flashed({ made: 'setup_invoice', url: INVOICE }, now - 16 * 60))).not.toContain(INVOICE);
      expect(await render(await flashed({ made: 'setup_invoice', url: INVOICE }, now + 3600))).not.toContain(INVOICE);
    });

    it('never fills the note with it', async () => {
      sqlite.exec("UPDATE hosted_sites SET status = 'customer', plan = 'site', setup_paid = 0 WHERE site_key = 'testcandles'");
      const html = await render({ link: THEIRS, made: 'setup_invoice', site: 'testcandles' });
      expect(html).not.toContain(THEIRS);
      expect(html).toContain('[invoice link]');
    });
  });

  it('puts the invoice link into the setup note, and the card link into the payment reminder', async () => {
    sqlite.exec("UPDATE hosted_sites SET status = 'customer', plan = 'site', setup_paid = 0 WHERE site_key = 'testcandles'");
    const setup = await render(await flashed({ made: 'setup_invoice', url: INVOICE }));
    expect(setup).toContain(`Your invoice, with how to pay, is here: ${INVOICE}`);
    expect(await render()).toContain('[invoice link]');

    // A failed payment: the stage says so and offers the reminder, with the card link filled in once it is made.
    const failed = new Date(Date.now() - 3 * 86_400_000).toISOString();
    sqlite.exec(`UPDATE hosted_sites SET setup_paid = 1, billing = 'past_due', past_due_since = '${failed}', stripe_customer_id = 'cus_1', stripe_subscription_id = 'sub_1' WHERE site_key = 'testcandles'`);
    const html = await render(await flashed({ made: 'card_link', url: PORTAL }));
    expect(html).toContain('Payment failed 3 days ago');
    expect(html).toContain('Payment reminder to send');
    expect(html).toContain(`update your card here: ${PORTAL}`);
    expect(await render()).toContain('[card link]');
  });

  it('offers a new subscription link on a cancelled site, and does not count the ended one as the subscription step', async () => {
    sqlite.exec("UPDATE hosted_sites SET status = 'paused', plan = 'shop', setup_paid = 1, billing = 'canceled', paused_at = '2027-01-01T12:00:00Z', stripe_customer_id = 'cus_1', stripe_subscription_id = 'sub_1' WHERE site_key = 'testcandles'");
    const html = await render();
    expect(html).toContain('Cancelled, nothing deleted');
    // The route allows a link here (it refuses only a paid-up or past-due subscription), so the form must be there.
    expect(html).toContain('id="sub-testcandles"');
    expect(html).not.toMatch(/✓\s*(<!-- -->)?Subscription/);
    // A paid-up customer with a subscription on record still gets no second link, and does count the step.
    sqlite.exec("UPDATE hosted_sites SET status = 'customer', billing = 'active' WHERE site_key = 'testcandles'");
    const paidUp = await render();
    expect(paidUp).not.toContain('id="sub-testcandles"');
    expect(paidUp).toMatch(/✓\s*(<!-- -->)?Subscription/);
  });

  it('offers Pause on a customer whose grace has run out, and not on one who is paid up', async () => {
    const paidUp = await render();
    expect(paidUp).not.toMatch(/value="pause"/);
    const failed = new Date(Date.now() - 20 * 86_400_000).toISOString();
    sqlite.exec(`UPDATE hosted_sites SET status = 'customer', plan = 'site', setup_paid = 1, billing = 'past_due', past_due_since = '${failed}', stripe_customer_id = 'cus_1', stripe_subscription_id = 'sub_1' WHERE site_key = 'testcandles'`);
    const html = await render();
    expect(html).toContain('Payment overdue by 6 days');
    expect(html).toMatch(/value="pause"[^>]*\/><button[^>]*>Pause the site/);
  });
});
