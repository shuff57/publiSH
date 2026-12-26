// A paying customer's site that publiSH has paused or taken down (lib/site-pause.ts, custom-worker.js):
// which requests show the notice and which must keep working, and that it fails open. The real Worker
// runs here, with a stand-in for the app behind it and for publiSH's status answer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pauseKind } from '@/lib/site-pause';
import { endedResponse, trialState } from '@/lib/trial-state';

// custom-worker.js imports the build output; vitest.config.ts aliases it to this stand-in, which answers "app".
// Spying on it counts how often the Worker got as far as the app.
import stub from './helpers/open-next-worker-stub.js';
import './helpers/test-sites';
const app = vi.spyOn(stub, 'fetch');
vi.mock('../lib/shop-gate.ts', () => ({ gateResponse: async () => null }));

const CUSTOMER = { SITE: '4u3d', BILLING: 'live' };
const TRIAL = { PREVIEW: 'open', TRIAL: 'live' };

describe('which requests ask publiSH first', () => {
  it('a customer site asks for its public pages only', () => {
    for (const p of ['/', '/menus', '/menus/winter', '/piece/mug', '/custom', '/cart', '/checkout', '/terms', '/maker', '/classes', '/p/about']) {
      expect(pauseKind(CUSTOMER, p), p).toBe('customer');
    }
  });

  it('...and lets through what must keep working while it is paused', () => {
    const open = [
      '/api/health', // monitoring
      '/api/stripe/webhook', // money already taken must still be recorded
      '/api/auth/handoff', // publiSH's owner opening the customer's admin
      '/api/auth/session',
      '/api/images/abc',
      '/admin', '/admin/pieces', '/admin/orders/12', // the customer's own data
      '/login', '/forgot-password', '/reset-password',
      '/orders/abc123', '/checkout/success/abc123', // order links buyers already hold
      '/privacy', // the policy's address keeps working (a Live Meta app needs it)
      '/booking/tok123', '/review/tok123', '/account', // a paid class booking, an emailed review link, their account
      '/pass/7.0123456789abcdef0123456789abcdef', '/classes/passes/thanks/7.0123456789abcdef0123456789abcdef', '/classes/passes/lost', // a class pass already bought
      '/builder/home', // the owner's page editor
      '/_next/static/chunks/main.js', '/brand/logo.svg', '/placeholders/a.png',
      '/favicon.ico', '/robots.txt', '/sitemap.xml',
    ];
    for (const p of open) expect(pauseKind(CUSTOMER, p), p).toBeNull();
  });

  it('does not treat a path that only starts like an open one as open', () => {
    for (const p of ['/administrator', '/loginhelp', '/orders', '/checkout/success', '/apix']) expect(pauseKind(CUSTOMER, p), p).toBe('customer');
  });

  it('a site without BILLING = "live" never asks, whatever it is', () => {
    for (const env of [{ SITE: '4u3d' }, { SITE: '4u3d', BILLING: '' }, { SITE: '4u3d', BILLING: 'on' }, { SITE: '4u3d', BILLING: 'LIVE' }]) {
      expect(pauseKind(env, '/'), JSON.stringify(env)).toBeNull();
    }
  });

  it('a trial asks for everything but the health check, and BILLING does not change that', () => {
    expect(pauseKind(TRIAL, '/')).toBe('trial');
    expect(pauseKind(TRIAL, '/admin')).toBe('trial');
    expect(pauseKind(TRIAL, '/api/stripe/webhook')).toBe('trial');
    expect(pauseKind(TRIAL, '/api/health')).toBeNull();
    expect(pauseKind({ ...TRIAL, BILLING: 'live' }, '/admin')).toBe('trial');
    // An open preview that is not a trial never asks, even with BILLING set.
    expect(pauseKind({ PREVIEW: 'open', BILLING: 'live' }, '/')).toBeNull();
  });
});

// Every top-level route in app/ is decided here, on purpose. A new route that is in neither list fails
// this test, so it cannot slip into a paused shop unnoticed (open to the public, or locked out of its own
// owner). When it fails: add the route to ONE of these, and, if it is "stays open", to STILL_OPEN in
// lib/site-pause.ts.
const STAYS_OPEN = [
  'admin', 'builder', 'login', 'forgot-password', 'reset-password', // the owner
  'api', // machines (Stripe webhook, owner handoff, images, health)
  'orders', 'booking', 'review', 'account', // buyers who already paid
  'pass', // a class pass already bought: the holder's page
  'privacy', // the policy's address (a Live Meta app needs it to answer)
];
const PAUSED_PAGES = [
  'accessibility', 'cart', 'classes', 'contact', 'custom', 'maker', 'menus', 'piece', 'product', 'products', 'returns', 'shipping', 'signup', 'terms',
  'offline', // the Go Live notice: the paused notice replaces it
  'p', // a private product link with a buy button: public face
  'demo', // publiSH's own template demos; not on a customer's site
  'join', // publiSH's invite-only intake: a 404 on every customer's site
  'makers', // publiSH's makers directory; on a customer's site, the owner's own /makers page if they made one
  '[slug]', // the owner's built pages
  'feeds', // the product feeds (/feeds/google.xml): the products for sale, a public face
  'quote', // a quote's pay page (lib/quotes.ts): a checkout, paused like /checkout
];
// Only part of these stays open: /checkout/success/ (the page after paying) but not the checkout itself.
const SPLIT = { checkout: { open: '/checkout/success/abc', paused: '/checkout' }, 'gift-cards': { open: '/gift-cards/balance', paused: '/gift-cards' } };

describe('every route in app/ has been decided', () => {
  const NOT_ROUTES = /^(layout|loading|error|not-found|global-error|template|default)\.(tsx|ts|js)$|\.css$/;
  const entries = readdirSync(join(process.cwd(), 'app'))
    .flatMap((n) => (n.startsWith('(') ? readdirSync(join(process.cwd(), 'app', n)) : [n]))
    .filter((n) => !NOT_ROUTES.test(n));
  const route = (n: string) => (n === 'page.tsx' ? '/' : n === '[slug]' ? '/some-page' : `/${n}`);

  it('is not empty, so the test is really looking', () => {
    expect(entries).toEqual(expect.arrayContaining(['api', 'menus', 'admin', 'page.tsx']));
  });

  it('every entry is in exactly one table', () => {
    const decided = [...STAYS_OPEN, ...PAUSED_PAGES, ...Object.keys(SPLIT)];
    const undecided = entries.filter((n) => !decided.includes(n) && n !== 'page.tsx' && !/\.[a-z0-9]{2,5}$/i.test(n));
    expect(undecided, 'new route(s) with no decision: add each to STAYS_OPEN or PAUSED_PAGES in __tests__/site-pause.test.ts (and lib/site-pause.ts)').toEqual([]);
    expect(decided.filter((n, i) => decided.indexOf(n) !== i), 'listed twice').toEqual([]);
    // ...and nothing in a table that is not in app/ any more.
    expect(decided.filter((n) => !entries.includes(n) && n !== 'demo'), 'in a table but no such route').toEqual([]);
  });

  it('what the tables say is what pauseKind does', () => {
    for (const n of entries) {
      const p = route(n);
      if (STAYS_OPEN.includes(n)) expect(pauseKind(CUSTOMER, `${p}/x`), `${p} stays open`).toBeNull();
      else if (PAUSED_PAGES.includes(n) || n === 'page.tsx') expect(pauseKind(CUSTOMER, p), `${p} is paused`).toBe('customer');
      else if (n in SPLIT) {
        expect(pauseKind(CUSTOMER, SPLIT[n as keyof typeof SPLIT].open), 'open part').toBeNull();
        expect(pauseKind(CUSTOMER, SPLIT[n as keyof typeof SPLIT].paused), 'paused part').toBe('customer');
      } else {
        // A file with an extension: a static asset or robots/sitemap, which stays open.
        expect(pauseKind(CUSTOMER, p), `${p} is a file`).toBeNull();
      }
    }
  });
});

describe('the notice', () => {
  it('speaks to the business’s visitors, points the owner to the admin, and says nothing about a trial', async () => {
    const res = endedResponse('paused', 'German <Guys>', 'customer');
    const html = await res.text();
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('retry-after')).toBe('86400');
    expect(html).toContain('German &lt;Guys&gt; is unavailable for now');
    expect(html).toContain('<a href="/admin">sign in to your admin</a>');
    expect(html).not.toMatch(/free trial|preview/i);
    expect(endedResponse('down', 'x', 'customer').headers.get('retry-after')).toBe('604800');
  });

  it('a trial still says its preview has ended', async () => {
    const html = await endedResponse('paused', 'Test Candle Co').text();
    expect(html).toContain('This preview has ended');
    expect(html).not.toContain('/admin');
  });
});

describe('a failed status check is not silent', () => {
  it('says so in the logs, without anything secret, and still leaves the site up', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await trialState({}, '4u3d', (async () => { throw Object.assign(new Error('boom https://secret.example'), { name: 'TimeoutError' }); }) as typeof fetch)).toBe('open');
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('[pause]'), 'TimeoutError');
    expect(await trialState({}, '4u3d', (async () => new Response('x', { status: 503 })) as typeof fetch)).toBe('open');
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('[pause]'), 503);
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret.example');
    // A good answer logs nothing.
    log.mockClear();
    expect(await trialState({}, '4u3d', (async () => Response.json({ state: 'paused' })) as typeof fetch)).toBe('paused');
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('the real Worker', () => {
  let status: () => Promise<Response>;
  let asked: string[];
  const env = { ...CUSTOMER, DB: {}, ASSETS: { fetch: async () => new Response(null, { status: 404 }) } };
  const go = async (path: string, e: Record<string, unknown> = env, init?: RequestInit) => {
    const { default: worker } = await import('../custom-worker.js');
    return worker.fetch(new Request(`https://4u3d.lefthanddev.com${path}`, init), e, { waitUntil: () => {} });
  };

  beforeEach(() => {
    asked = [];
    app.mockClear();
    status = async () => Response.json({ state: 'open' });
    vi.stubGlobal('fetch', vi.fn(async (u: RequestInfo | URL) => {
      asked.push(String(u));
      return status();
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('serves the site when publiSH says open, and asks about the right site', async () => {
    const res = await go('/menus');
    expect(await res.text()).toBe('app');
    // 4U3D asks with its stable key (lib/sites.ts stableKey), which a publiSH on older code still knows.
    expect(asked).toEqual(['https://publish.lefthanddev.com/api/publish/trial-status?site=3d4u']);
  });

  it('shows the notice instead of the public pages when paused or taken down, without calling the app', async () => {
    for (const state of ['paused', 'down']) {
      status = async () => Response.json({ state });
      for (const p of ['/', '/menus', '/piece/mug', '/terms']) {
        const res = await go(p);
        expect(res.status, `${state} ${p}`).toBe(503);
        expect(await res.text()).toContain('is unavailable for now');
      }
    }
    expect(app).not.toHaveBeenCalled();
  });

  it('keeps the admin, the sign-in, the payment webhook, the order links and the health check working while paused', async () => {
    status = async () => Response.json({ state: 'paused' });
    for (const [p, method] of [['/admin/orders', 'GET'], ['/login', 'GET'], ['/api/stripe/webhook', 'POST'], ['/api/auth/handoff', 'POST'], ['/orders/abc', 'GET'], ['/api/health', 'GET'], ['/_next/static/x.js', 'GET'], ['/privacy', 'GET']] as const) {
      app.mockClear();
      const res = await go(p, env, { method });
      expect(res.status, p).toBe(200);
      expect(app, p).toHaveBeenCalledTimes(1);
    }
    // ...and none of those asked publiSH anything.
    expect(asked).toEqual([]);
  });

  it('stays up when publiSH cannot be reached or answers anything odd (a slow answer is cut off by trialState’s own timeout, tested in trial-state.test.ts)', async () => {
    const odd: (() => Promise<Response>)[] = [
      async () => { throw new Error('offline'); },
      async () => new Response('nope', { status: 500 }),
      async () => new Response('not json', { status: 200 }),
      async () => Response.json({ state: 'exploded' }),
      async () => Response.json({}),
    ];
    for (const answer of odd) {
      status = answer;
      const res = await go('/menus');
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('app');
    }
  });

  it('never asks, and never pauses, a site without BILLING = "live" (4U3D today)', async () => {
    status = async () => Response.json({ state: 'down' });
    const res = await go('/menus', { ...env, BILLING: undefined });
    expect(await res.text()).toBe('app');
    expect(asked).toEqual([]);
  });

  it('a free trial is unchanged: the admin is paused with it', async () => {
    status = async () => Response.json({ state: 'paused' });
    const res = await go('/admin', { ...env, BILLING: undefined, SITE: 'testcandles', PREVIEW: 'open', TRIAL: 'live' });
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('This preview has ended');
  });
});
