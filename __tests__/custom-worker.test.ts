import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import openNext from './helpers/open-next-worker-stub.js';

// custom-worker.js is the deployed Worker entry (wrangler.toml `main`). The privacy page promises the
// retention cleanup "runs automatically once a day", so the scheduled() handler and the cron must exist.
// The real thing was also run under `wrangler dev --test-scheduled` against a local D1 (REMEDIATION_PLAN M8).
const { purge, digest } = vi.hoisted(() => ({
  purge: vi.fn(async () => ({ emailLog: 1 })),
  digest: vi.fn(async () => ({ sent: false, reason: 'nothing due', items: 0 })),
}));

vi.mock('../lib/retention.ts', () => ({ purgeExpiredData: purge }));
vi.mock('../lib/owner-digest.ts', () => ({ sendOwnerDigest: digest }));
vi.mock('../lib/review-requests.ts', () => ({ sendReviewRequests: vi.fn(async () => ({ sent: 0, failed: 0 })) }));
vi.mock('../lib/review-links.ts', () => ({ sendClassReviewRequests: vi.fn(async () => ({ sent: 0, failed: 0 })) }));
vi.mock('../lib/class-reminders.ts', () => ({ sendClassReminders: vi.fn(async () => ({ sent: 0, failed: 0 })) }));
const photoPurge = vi.hoisted(() => vi.fn(async () => ({ rows: 0, files: 0 })));
vi.mock('../lib/review-photo-purge.ts', () => ({ purgeReviewPhotos: photoPurge }));
const quoteSweep = vi.hoisted(() => vi.fn(async () => ({ quotes: 0, left: 0 })));
vi.mock('../lib/quote-stop.ts', () => ({ sweepQuotePayments: quoteSweep }));
const giftDaily = vi.hoisted(() => vi.fn(async () => ({ paid: 0, sent: 0, failed: 0, issued: 0, stopped: 0 })));
vi.mock('../lib/gift-cards.ts', () => ({ giftCardsDaily: giftDaily }));
const connectRetry = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../lib/stripe-connect-events.ts', async (original) => ({ ...await original<typeof import('../lib/stripe-connect-events')>(), retryConnectEvents: connectRetry }));
const staleCheckouts = vi.hoisted(() => vi.fn(async () => ({ orders: 0, purchases: 0 })));
const shareRefunds = vi.hoisted(() => vi.fn(async () => ({ tried: 0 })));
vi.mock('../lib/shop-fee-return.ts', () => ({ endStaleCheckouts: staleCheckouts, settleShares: shareRefunds }));
// Restock alerts (lib/stock-notifications.ts; the sending itself is tested in restock-alerts.test.tsx): drop shops only.
const restock = vi.hoisted(() => ({ drop: false, daily: vi.fn(async () => 0) }));
vi.mock('../lib/stock-notifications.ts', () => ({ sendRestockAlertsDaily: restock.daily, sendRestockAlerts: vi.fn(async () => 0) }));
vi.mock('../lib/storefront.ts', async (orig) => ({ ...(await orig<typeof import('../lib/storefront')>()), isDropStore: () => restock.drop }));
const holdSweep = vi.hoisted(() => vi.fn(async () => ({ orders: 0, freed: 0 })));
vi.mock('../lib/gift-hold-sweep.ts', () => ({ sweepGiftHolds: holdSweep }));
const firstSweep = vi.hoisted(() => vi.fn(async () => ({ tried: 0 })));
vi.mock('../lib/first-order.ts', () => ({ settleFirstOrders: firstSweep }));
vi.mock('../lib/newsletter-policy.ts', () => ({ listPolicy: vi.fn(async () => ({ on: false, changedAt: null })) }));
vi.mock('../lib/classes-policy.ts', () => ({ classesPolicy: vi.fn(async () => ({ on: false, changedAt: null })) }));
const { due } = vi.hoisted(() => ({ due: vi.fn(async () => 0) }));
vi.mock('../lib/builder/store.ts', () => ({ publishDueSchedules: due }));
const creditCopy = vi.fn(async () => {});
vi.mock('../lib/credits-site-purge.ts', () => ({ clearOldCreditCopy: creditCopy, SHOW_MAX_AGE_SEC: 3 * 86_400 }));
const { views } = vi.hoisted(() => ({ views: vi.fn(async () => {}) }));
const { campaigns } = vi.hoisted(() => ({ campaigns: vi.fn(async (env: unknown, deps?: unknown) => (void env, void deps, { ran: false, locks: [] as unknown[] })) }));
vi.mock('../lib/campaign-run.ts', () => ({ runCampaigns: campaigns }));
const mailer = vi.hoisted(() => ({ on: true, forSale: true }));
vi.mock('../lib/hosting-plans.ts', async (orig) => {
  const real = await orig<typeof import('../lib/hosting-plans')>();
  return { ...real, get ADD_ON_READY() { return { ...real.ADD_ON_READY, newsletters: mailer.forSale }; } };
});
vi.mock('../lib/campaign-sender.ts', async (orig) => ({ ...(await orig<typeof import('../lib/campaign-sender')>()), campaignSender: () => (mailer.on ? { send: async () => ({ ok: true }) } : null), senderConfigured: () => mailer.on }));
const cart = vi.hoisted(() => ({ on: false, send: vi.fn(async () => ({ sent: 0, failed: 0, skipped: 0 })) }));
vi.mock('../lib/cart-reminders.ts', () => ({ remindersOn: vi.fn(async () => cart.on), sendCartReminders: cart.send }));
vi.mock('../lib/page-views.ts', async (orig) => ({ ...(await orig<typeof import('../lib/page-views.ts')>()), purgeViews: views }));
// publiSH's daily billing jobs: the lapse check, then the add-on items of every subscription (review #114).
const billingOrder = vi.hoisted(() => [] as string[]);
vi.mock('../lib/billing-lapse.ts', () => ({ runLapseCheck: vi.fn(async () => (billingOrder.push('lapse'), { paused: [], takenDown: [] })) }));
vi.mock('../lib/billing-addons.ts', () => ({
  ownerStripe: (env: { PUBLISH_STRIPE_SECRET_KEY?: string }) => (env.PUBLISH_STRIPE_SECRET_KEY ? { key: env.PUBLISH_STRIPE_SECRET_KEY } : null),
  syncAllAddonItems: vi.fn(async (db: unknown, o: unknown) => (billingOrder.push(`addons:${JSON.stringify(o)}`), { synced: 0, failed: 0 })),
}));

describe('custom-worker.js', () => {
  it.each(['', '{}', { '4u3d': 'https://test.example' }, null])('a scoped board skips every scheduled job for %j', async (scope) => {
    const { default: worker } = await import('../custom-worker.js');
    const { DAILY_CRON } = await import('../lib/crons');
    const prepare = vi.fn(() => { throw new Error('database was touched'); });
    const waits: Promise<unknown>[] = [];
    connectRetry.mockClear();
    await worker.scheduled({ cron: DAILY_CRON }, { SITE: 'showcase', DB: { prepare }, PUBLISH_LOGIN_SITES: scope, STRIPE_CONNECT_SECRET_KEY: 'sk_test_fixture' }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    expect(prepare).not.toHaveBeenCalled();
    expect(waits).toEqual([]);
    expect(connectRetry).not.toHaveBeenCalled();
  });
  it('hides the copied public makers directory and its APIs on a scoped board', async () => {
    const { default: worker } = await import('../custom-worker.js');
    for (const path of ['/makers', '/makers/m/example', '/makers/shop', '/api/publish/card/link', '/api/publish/card/credit', '/api/publish/join']) {
      const response = await worker.fetch(new Request(`https://staging.example${path}`), { SITE: 'showcase', PUBLISH_LOGIN_SITES: '{}' }, {});
      expect(response.status).toBe(404);
    }
  });
  it('honors a process-only scope at the Worker boundary', async () => {
    const { default: worker } = await import('../custom-worker.js');
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    try {
      const response = await worker.fetch(new Request('https://staging.example/api/publish/join'), { SITE: 'showcase' }, {});
      expect(response.status).toBe(404);
    } finally { vi.unstubAllEnvs(); }
  });
  it('uses the same scope precedence for owner form redirects as for site contacts', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const staging = 'https://4u3d-staging.your-account.workers.dev';
    vi.stubEnv('PUBLISH_LOGIN_SITES', JSON.stringify({ '4u3d': staging }));
    const next = vi.spyOn(openNext, 'fetch').mockImplementation(async () => new Response('owner', {
      headers: { 'content-type': 'text/html', 'content-security-policy': "default-src 'self'; form-action 'self'" },
    }));
    try {
      const request = () => new Request('https://staging.example/admin');
      const fromProcess = await worker.fetch(request(), { SITE: 'showcase', DB: {} }, {});
      expect(fromProcess.headers.get('content-security-policy')).toContain(`form-action 'self' ${staging}`);
      const invalidBinding = await worker.fetch(request(), { SITE: 'showcase', DB: {}, PUBLISH_LOGIN_SITES: '' }, {});
      expect(invalidBinding.headers.get('content-security-policy')).not.toContain(staging);
      expect(invalidBinding.headers.get('content-security-policy')).not.toContain('https://4u3d.lefthanddev.com');
    } finally { next.mockRestore(); vi.unstubAllEnvs(); }
  });
  it('skips jobs on the isolated shop even if a trigger fires', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const waits: Promise<unknown>[] = [];
    connectRetry.mockClear();
    await worker.scheduled({ cron: '*/10 * * * *' }, { SITE: '4u3d', PUBLISH_LOGIN_SITES: '{}', DB: {}, STRIPE_CONNECT_SECRET_KEY: 'sk_test_fixture' }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    expect(waits).toEqual([]);
    expect(connectRetry).not.toHaveBeenCalled();
  });
  it.each(['showcase', '4u3d'])('blocks the live contact service in scoped HTML for %s, including stale HTML', async (site) => {
    const { default: worker } = await import('../custom-worker.js');
    const { buildCsp } = await import('../lib/security-headers');
    const html = '<script src="https://contact.lefthanddev.com/embed.js"></script>';
    const next = vi.spyOn(openNext, 'fetch').mockResolvedValue(new Response(html, { headers: { 'content-type': 'text/html', 'content-security-policy': buildCsp(false) } }));
    try {
      const path = site === 'showcase' ? '/start' : '/custom';
      const res = await worker.fetch(new Request(`https://staging.example${path}`), { SITE: site, PUBLISH_LOGIN_SITES: '{}', DB: {}, ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, { waitUntil: () => {} });
      expect(res.headers.get('content-security-policy')).not.toContain('https://contact.lefthanddev.com');
      expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
      expect(res.headers.get('cache-control')).toContain('no-store');
    } finally { next.mockRestore(); }
  });
  it('adds a restricted contact policy if scoped HTML has no policy', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const next = vi.spyOn(openNext, 'fetch').mockResolvedValueOnce(new Response('stale', { headers: { 'content-type': 'text/html' } }));
    try {
      const res = await worker.fetch(new Request('https://staging.example/start'), { SITE: 'showcase', PUBLISH_LOGIN_SITES: '{}', DB: {} }, { waitUntil: () => {} });
      expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
      expect(res.headers.get('content-security-policy')).not.toContain('https://contact.lefthanddev.com');
    } finally { next.mockRestore(); }
  });
  it('the hourly trigger runs the email-campaign run and none of the daily jobs; the daily one the reverse', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { CAMPAIGN_CRON, DAILY_CRON } = await import('../lib/crons');
    for (const f of [purge, digest, due, views, campaigns, creditCopy, photoPurge, quoteSweep, giftDaily, holdSweep, firstSweep]) f.mockClear();
    let waits: Promise<unknown>[] = [];
    const env = { DB: {} };
    await worker.scheduled({ cron: CAMPAIGN_CRON }, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect(campaigns).toHaveBeenCalledTimes(1);
    expect(campaigns.mock.calls[0][0]).toMatchObject({ DB: env.DB });
    for (const f of [purge, digest, due, views, photoPurge, quoteSweep, giftDaily, holdSweep, firstSweep]) expect(f).not.toHaveBeenCalled();
    expect(waits).toHaveLength(1);

    waits = [];
    await worker.scheduled({ cron: DAILY_CRON }, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect(campaigns).toHaveBeenCalledTimes(1);
    for (const f of [purge, digest, due, views, creditCopy, photoPurge, quoteSweep, holdSweep, firstSweep]) expect(f).toHaveBeenCalledTimes(1);
    expect(waits).toHaveLength(14);
  }, 20_000);

  it('while Email newsletters isn’t for sale, the campaign trigger does nothing at all, whatever is set up (review #80)', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { CAMPAIGN_CRON } = await import('../lib/crons');
    campaigns.mockClear();
    mailer.forSale = false;
    try {
      const waits: Promise<unknown>[] = [];
      await worker.scheduled({ cron: CAMPAIGN_CRON }, { DB: {} }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
      expect(waits).toEqual([]);
      expect(campaigns).not.toHaveBeenCalled();
    } finally {
      mailer.forSale = true;
    }
  });

  it('the hourly run is timed by the trigger’s own scheduled time', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { CAMPAIGN_CRON } = await import('../lib/crons');
    campaigns.mockClear();
    const waits: Promise<unknown>[] = [];
    await worker.scheduled({ cron: CAMPAIGN_CRON, scheduledTime: Date.UTC(2027, 0, 2, 5) }, { DB: {} }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect((campaigns.mock.calls[0] as unknown[])[1]).toEqual({ now: new Date(Date.UTC(2027, 0, 2, 5)) });
  });

  it('without a sender (all of step 3) the hourly trigger does nothing at all: no stage lookup, no database', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { CAMPAIGN_CRON } = await import('../lib/crons');
    campaigns.mockClear();
    mailer.on = false;
    const waits: Promise<unknown>[] = [];
    const db = { prepare: vi.fn(() => { throw new Error('the database was touched'); }) };
    try {
      await worker.scheduled({ cron: CAMPAIGN_CRON }, { DB: db }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    } finally {
      mailer.on = true;
    }
    expect(campaigns).not.toHaveBeenCalled();
    expect(db.prepare).not.toHaveBeenCalled();
    expect(waits).toHaveLength(0);
  });

  it('publiSH’s own Worker never runs campaigns, even on the hourly trigger', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { CAMPAIGN_CRON } = await import('../lib/crons');
    campaigns.mockClear();
    const waits: Promise<unknown>[] = [];
    await worker.scheduled({ cron: CAMPAIGN_CRON }, { SITE: 'showcase', DB: {} }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    expect(campaigns).not.toHaveBeenCalled();
    expect(waits).toHaveLength(0);
  });

  it('publiSH’s daily job runs the lapse check, then syncs every subscription’s add-on items with the owner’s key (review #114)', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { DAILY_CRON } = await import('../lib/crons');
    billingOrder.length = 0;
    // A database that answers nothing: every other daily job fails quietly, as each catches its own error.
    const stmt = { bind: () => stmt, run: async () => Promise.reject(new Error('no db')), all: async () => Promise.reject(new Error('no db')), first: async () => Promise.reject(new Error('no db')) };
    const DB = { prepare: () => stmt, batch: async () => Promise.reject(new Error('no db')) };
    const waits: Promise<unknown>[] = [];
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await worker.scheduled({ cron: DAILY_CRON }, { SITE: 'showcase', DB, PUBLISH_STRIPE_SECRET_KEY: 'sk_test_x' }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.allSettled(waits);
    quiet.mockRestore();
    expect(billingOrder).toEqual(['lapse', 'addons:{"key":"sk_test_x"}']);
  }, 20_000);

  it('wrangler.toml schedules Connect retries on each shop Worker and keeps the existing jobs', () => {
    const toml = readFileSync(join(process.cwd(), 'wrangler.toml'), 'utf8');
    const all = [...toml.matchAll(/^\[(env\.[a-z0-9-]+\.)?triggers\]\n(?:#.*\n)*crons = (\[[^\]]*\])/gm)].map((m) => [m[1] ?? 'top', JSON.parse(m[2])]);
    expect(all.find(([w]) => w === 'top')![1]).toEqual(['17 3 * * *', '*/5 * * * *', '23 * * * *', '*/10 * * * *']);
    // A client's own production Worker (an [env.<key>] beside its test copy) has the daily jobs and the hourly cart reminder.
    const production = [...toml.matchAll(/^\[env\.([a-z0-9-]+)-staging\]$/gm)].map((m) => m[1]).filter((k) => toml.includes(`\n[env.${k}]\n`)).map((k) => `env.${k}.`);
    for (const [where, crons] of all) {
      if (!String(where).startsWith('env.showcase')) expect(crons, where).toContain('*/10 * * * *');
      if (production.includes(where)) expect(crons, where).toEqual(['17 3 * * *', '23 * * * *', '*/10 * * * *']);
      else if (where === 'env.showcase.') expect(crons, where).toEqual(['41 4 * * *', '*/10 * * * *', '*/5 * * * *']);
      else if (where !== 'top') for (const c of ['0 * * * *', '*/5 * * * *', '23 * * * *']) expect(crons, where).not.toContain(c);
    }
    expect(all.find(([w]) => w === 'env.staging.')![1]).toEqual(['*/10 * * * *']);
    // An env without its own [env.X.triggers] inherits the top level's, hourly run included: every env must have one.
    for (const [, name] of toml.matchAll(/^\[env\.([a-z0-9-]+)\]$/gm)) expect(all.some(([w]) => w === `env.${name}.`), name).toBe(true);
  });

  it('the Connect retry trigger runs payment jobs without daily jobs', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { CONNECT_RETRY_CRON } = await import('../lib/crons');
    const env = { DB: {}, SHOP_ENV: 'staging', STRIPE_CONNECT_SECRET_KEY: 'sk_test_connect_test' };
    const waits: Promise<unknown>[] = [];
    connectRetry.mockClear();
    staleCheckouts.mockClear();
    purge.mockClear();
    digest.mockClear();
    vi.stubEnv('SHOP_ENV', process.env.SHOP_ENV);
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', process.env.STRIPE_CONNECT_SECRET_KEY);
    try {
      await worker.scheduled({ cron: CONNECT_RETRY_CRON }, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
      await Promise.all(waits);
      expect(connectRetry).toHaveBeenCalledExactlyOnceWith(env.DB, env.STRIPE_CONNECT_SECRET_KEY);
      expect(staleCheckouts).toHaveBeenCalledExactlyOnceWith(env.DB, { limit: 20, secretKey: env.STRIPE_CONNECT_SECRET_KEY });
      expect(purge).not.toHaveBeenCalled();
      expect(digest).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('resolves a managed shop stage for scheduled payments and skips them after a failed lookup', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { CONNECT_RETRY_CRON, DAILY_CRON } = await import('../lib/crons');
    const { resetStageMemo } = await import('../lib/site-stage');
    const run = async (cron: string, key: string, answer: Response) => {
      resetStageMemo();
      vi.stubGlobal('fetch', vi.fn(async () => answer));
      connectRetry.mockClear();
      staleCheckouts.mockClear();
      shareRefunds.mockClear();
      holdSweep.mockClear();
      firstSweep.mockClear();
      quoteSweep.mockClear();
      const env = { SITE: 'example', STAGE_FROM: 'publish', DB: { prepare: vi.fn(() => { throw new Error('fixture has no tables'); }) }, SHOP_ENV: 'staging',
        STRIPE_CONNECT_SECRET_KEY: key, STRIPE_CONNECT_WEBHOOK_RELAY: 'publish',
        STRIPE_CONNECT_PUBLISHABLE_KEY: 'pk_live_fixture', STRIPE_CONNECT_BROKER_KEY: 'b'.repeat(64) };
      const waits: Promise<unknown>[] = [];
      await worker.scheduled({ cron }, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
      await Promise.allSettled(waits);
      return env;
    };
    try {
      const env = await run(CONNECT_RETRY_CRON, 'rk_live_FAKE', Response.json({ stage: 'live' }));
      expect(connectRetry).toHaveBeenCalledExactlyOnceWith(env.DB, 'publiSH-live-broker');
      expect(staleCheckouts).toHaveBeenCalledExactlyOnceWith(env.DB, { limit: 20, secretKey: 'publiSH-live-broker' });
      expect(shareRefunds).toHaveBeenCalledExactlyOnceWith(env.DB, 'publiSH-live-broker');
      // A test key would be accepted if cron fell back to the Worker’s staging default.
      await run(DAILY_CRON, 'rk_test_FAKE', new Response(null, { status: 502 }));
      for (const job of [connectRetry, staleCheckouts, shareRefunds, holdSweep, firstSweep, quoteSweep]) expect(job).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      resetStageMemo();
    }
  });

  it('returns a retryable response for a payment webhook when the board stage is unknown', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { resetStageMemo } = await import('../lib/site-stage');
    const next = vi.spyOn(openNext, 'fetch');
    resetStageMemo();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 502 })));
    try {
      const res = await worker.fetch(
        new Request('https://example.lefthanddev.com/api/stripe/webhook', {
          method: 'POST', body: JSON.stringify({ id: 'evt_live', type: 'payment_intent.succeeded', livemode: true }),
        }),
        { SITE: 'example', STAGE_FROM: 'publish', SHOP_ENV: 'staging', DB: {} },
        { waitUntil: () => {} },
      );
      expect(res.status).toBe(503);
      expect(next).not.toHaveBeenCalled();
    } finally {
      next.mockRestore();
      vi.unstubAllGlobals();
      resetStageMemo();
    }
  });

  it('the cart-reminder trigger reads its switch first: off, it does nothing else at all', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { CART_CRON } = await import('../lib/crons');
    for (const f of [purge, digest, due, views, campaigns, cart.send]) f.mockClear();
    const { remindersOn } = await import('../lib/cart-reminders');
    const waits: Promise<unknown>[] = [];
    // Anything beyond the switch (a stage lookup, the site details) would touch this database: it must not.
    const db = { prepare: vi.fn(() => { throw new Error('the database was touched'); }) };
    cart.on = false;
    await worker.scheduled({ cron: CART_CRON }, { DB: db }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    expect(remindersOn).toHaveBeenCalledWith(db);
    expect(db.prepare).not.toHaveBeenCalled();
    expect(waits).toEqual([]);
    for (const f of [purge, digest, due, views, campaigns, cart.send]) expect(f).not.toHaveBeenCalled();
  });

  it('switched on, the cart-reminder trigger sends what is due and runs none of the other jobs', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { CART_CRON } = await import('../lib/crons');
    for (const f of [purge, digest, due, views, campaigns, cart.send]) f.mockClear();
    cart.on = true;
    try {
      const waits: Promise<unknown>[] = [];
      const env = { DB: {} };
      await worker.scheduled({ cron: CART_CRON, scheduledTime: Date.UTC(2027, 0, 2, 5, 23) }, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
      await Promise.all(waits);
      expect(cart.send).toHaveBeenCalledTimes(1);
      expect((cart.send.mock.calls[0] as unknown[])[2]).toEqual(new Date(Date.UTC(2027, 0, 2, 5, 23)));
      for (const f of [purge, digest, due, views, campaigns]) expect(f).not.toHaveBeenCalled();
      // publiSH's own Worker never does.
      cart.send.mockClear();
      await worker.scheduled({ cron: CART_CRON }, { SITE: 'showcase', DB: {} }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
      expect(cart.send).not.toHaveBeenCalled();
    } finally {
      cart.on = false;
    }
  });

  it('a drop shop’s restock alerts go last, once the jobs that give stock back are done; no other site runs them', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const { CART_CRON, DAILY_CRON } = await import('../lib/crons');
    for (const name of ['SITE', 'STAGE_FROM', 'SHOP_ENV', 'STRIPE_CONNECT_SECRET_KEY']) vi.stubEnv(name, undefined);
    const env = { SITE: '4u3d', DB: {}, SHOP_ENV: 'production', STRIPE_CONNECT_WEBHOOK_RELAY: 'publish',
      STRIPE_CONNECT_PUBLISHABLE_KEY: 'pk_live_fixture', STRIPE_CONNECT_BROKER_KEY: 'b'.repeat(64) };
    try {
      for (const cron of [CART_CRON, DAILY_CRON]) {
        restock.daily.mockClear();
        cart.send.mockClear();
        let finish = () => {};
        const start = async () => {
          connectRetry.mockImplementationOnce(() => new Promise<void>((done) => { finish = done; }));
          const waits: Promise<unknown>[] = [];
          await worker.scheduled({ cron }, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
          await new Promise((done) => setTimeout(done, 20));
          return waits;
        };
        restock.drop = true;
        const waits = await start();
        expect(restock.daily).not.toHaveBeenCalled();
        finish();
        await Promise.all(waits);
        expect(restock.daily).toHaveBeenCalledExactlyOnceWith(env.DB, env);
        // The cart reminders' own switch is still off.
        expect(cart.send).not.toHaveBeenCalled();

        restock.drop = false;
        const others = await start();
        finish();
        await Promise.all(others);
        expect(restock.daily).toHaveBeenCalledTimes(1);
      }
    } finally {
      restock.drop = false;
      vi.unstubAllEnvs();
    }
  });

  it('scheduled() runs the retention purge and the owner digest with the DB binding', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const waits: Promise<unknown>[] = [];
    const env = { DB: {} };
    await worker.scheduled({}, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect(purge).toHaveBeenCalledWith(env.DB, { secret: undefined });
    expect(digest).toHaveBeenCalledWith(env.DB, env);
    expect(due).toHaveBeenCalledWith(env.DB);
    // Visit counts are purged on every site now, not only free trials (lib/page-views.ts).
    expect(views).toHaveBeenCalledWith(env.DB);
    // The shop's "Made together" copy is emptied once too old to show (lib/credits-site-purge.ts).
    expect(creditCopy).toHaveBeenCalledWith(env.DB);
    // Review photos whose review is gone, and stray files (lib/review-photo-purge.ts); no bucket here, so rows only.
    expect(photoPurge).toHaveBeenCalledWith(env.DB, null);
    // Quotes that can no longer be paid: their waiting payments stopped, with the Worker's own key (lib/quote-stop.ts).
    expect(quoteSweep).toHaveBeenCalledWith(env.DB, null);
    // Gift cards (lib/gift-cards.ts): with no https address or EMAIL binding here, the step does nothing.
    expect(giftDaily).not.toHaveBeenCalled();
    // Gift card holds on orders left unpaid (lib/gift-hold-sweep.ts): with the Worker's own key.
    expect(holdSweep).toHaveBeenCalledWith(env.DB, expect.objectContaining({ lookup: expect.any(Function), cancel: expect.any(Function), account: expect.any(Function) }));
    // First-order discounts not given back yet (lib/first-order.ts): with the Worker's own key.
    expect(firstSweep).toHaveBeenCalledWith(env.DB, { secretKey: null, authSecret: undefined });
    expect(waits).toHaveLength(14); // scheduled pages, visit counts, made-together copy, retention, gift cards, gift card holds, first orders, quote payments, review photos, class passes, class reminders, review requests, class review requests, owner digest
  });

  it('the daily job sends due gift cards through the EMAIL binding, with the Worker’s own Stripe key and address', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const waits: Promise<unknown>[] = [];
    const sent: unknown[] = [];
    const env = { DB: { prepare: () => ({ bind: () => ({ run: async () => ({}) }) }) }, NEXT_PUBLIC_SITE_URL: 'https://shop.example', EMAIL: { send: async (m: unknown) => void sent.push(m) }, STRIPE_SECRET_KEY: 'sk_test_w', AUTH_SECRET: 's'.repeat(40) };
    await worker.scheduled({}, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.allSettled(waits);
    expect(giftDaily).toHaveBeenCalledTimes(1);
    const [db, send, opts] = giftDaily.mock.calls[0] as unknown as [unknown, (to: string, mail: { subject: string; text: string; html: string }, kind: string) => Promise<boolean>, { base: string; secret?: string }];
    expect(db).toBe(env.DB);
    expect(opts).toMatchObject({ base: 'https://shop.example', secret: 's'.repeat(40) });
    expect(await send('lee@example.com', { subject: 'S', text: 'T', html: 'H' }, 'gift_card')).toBe(true);
    expect(sent).toEqual([expect.objectContaining({ to: 'lee@example.com', subject: 'S' })]);
  });

  it('a failing purge does not stop the digest and is logged, not thrown', async () => {
    purge.mockRejectedValueOnce(new Error('d1 down'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { default: worker } = await import('../custom-worker.js');
    const waits: Promise<unknown>[] = [];
    await worker.scheduled({}, { DB: {} }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await expect(Promise.all(waits)).resolves.toBeDefined();
    expect(digest).toHaveBeenCalled();
    expect(err).toHaveBeenCalledWith('[retention] purge failed', expect.any(Error));
    err.mockRestore();
  });

  it('wrangler.toml points main at it and schedules a daily cron', () => {
    const toml = readFileSync(join(process.cwd(), 'wrangler.toml'), 'utf8');
    expect(toml).toMatch(/^main = "custom-worker\.js"/m);
    expect(toml).toMatch(/^crons = \["\d+ \d+ \* \* \*"\]/m);
  });
});

describe('a renamed site', () => {
  it('its old address sends every page to the same page on the new one', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const res = await worker.fetch(new Request('https://3d4u.lefthanddev.com/menus/winter?x=1'), { SITE: '4u3d', DB: {}, ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, { waitUntil: () => {} });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://4u3d.lefthanddev.com/menus/winter?x=1');
  });

  it('serves the configured 4U3D version-preview host without a board stage lookup', async () => {
    const { default: worker } = await import('../custom-worker.js');
    const toml = readFileSync(join(process.cwd(), 'wrangler.toml'), 'utf8');
    const name = toml.split('\n[env.staging]\n')[1].match(/^name = "([^"]+)"$/m)?.[1];
    const vars = toml.split('\n[env.staging.vars]\n')[1].split('\n[')[0];
    const env = Object.fromEntries([...vars.matchAll(/^(\w+) = "([^"]*)"$/gm)].map(([, key, value]) => [key, value]));
    expect(name).toBe('4u3d-staging');
    expect(env).not.toHaveProperty('STAGE_FROM');
    const next = vi.spyOn(openNext, 'fetch').mockResolvedValueOnce(new Response('Staging preview'));
    try {
      const req = new Request(`https://89abcdef-${name}.your-account.workers.dev/login`);
      const res = await worker.fetch(req, { ...env, DB: {}, ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, { waitUntil: () => {} });
      expect(next).toHaveBeenCalledOnce();
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('Staging preview');
    } finally {
      next.mockRestore();
    }
  });
});

describe('sign-in responses', () => {
  it.each([
    { site: '4u3d', host: '4u3d.lefthanddev.com', type: 'text/html; charset=utf-8', noTransform: true },
    { site: '4u3d', host: '4u3d.lefthanddev.com', type: 'text/x-component', noTransform: false },
    { site: 'showcase', host: 'publish.lefthanddev.com', type: 'text/html; charset=utf-8', noTransform: false },
  ])('sets no-transform to $noTransform for $host sign-in ($type)', async ({ site, host, type, noTransform }) => {
    const { default: worker } = await import('../custom-worker.js');
    const cacheControl = 'private, no-cache, no-store, max-age=0, must-revalidate';
    const csp = "default-src 'self'; script-src 'self'";
    const fetch = vi.spyOn(openNext, 'fetch').mockResolvedValueOnce(new Response('Sign in', {
      headers: { 'Content-Type': type, 'Cache-Control': cacheControl, 'Content-Security-Policy': csp },
    }));
    try {
      const res = await worker.fetch(new Request(`https://${host}/login?callbackUrl=/admin/pieces`), {
        SITE: site, DB: {}, ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
      }, { waitUntil: () => {} });
      expect(res.headers.get('cache-control')).toBe(noTransform ? `${cacheControl}, no-transform` : cacheControl);
      if (site === '4u3d') expect(res.headers.get('content-security-policy')).toBe(csp);
      await expect(res.text()).resolves.toBe('Sign in');
    } finally {
      fetch.mockRestore();
    }
  });
});
