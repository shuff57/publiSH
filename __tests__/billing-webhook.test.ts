// The hosting-billing webhook (app/api/publish/billing/webhook, lib/billing-events.ts): Stripe's events in,
// the owner's ledger changed, each event once. The events are written out by hand in the shapes Stripe's
// docs show (the older invoice.subscription field and the newer invoice.parent.subscription_details), not
// recorded from a live account: no Stripe account is connected to this yet.
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';

let sqlite: DatabaseSync;
let beforeBillingWrite: (() => void) | undefined;
vi.mock('@/lib/db', async (orig) => ({
  ...(await orig<typeof import('@/lib/db')>()),
  getD1: vi.fn(() => {
    const db = d1(sqlite);
    const prepare = db.prepare;
    db.prepare = (sql: string) => {
      if (sql.startsWith('INSERT OR IGNORE INTO hosted_sites')) beforeBillingWrite?.();
      return prepare(sql);
    };
    return db;
  }),
}));

const { setSiteKey } = await import('@/lib/site');
const { POST } = await import('@/app/api/publish/billing/webhook/route');
const { showcaseGate } = await import('@/lib/showcase');
const { toBillingEvent } = await import('@/lib/billing-events');
const { blankSite, readLedger, stageOf } = await import('@/lib/trials');
const { lapseChange } = await import('@/lib/billing');

const SECRET = 'whsec_test_publish_billing';
const URL_ = 'https://publish.lefthanddev.com/api/publish/billing/webhook';
let n = 0;
const T0 = Date.UTC(2027, 0, 3, 12) / 1000;

type Obj = Record<string, unknown>;
const event = (type: string, object: Obj, created = T0) => ({ id: `evt_${++n}`, object: 'event', type, created, data: { object } });
const sign = (body: string, secret = SECRET, ts = Math.floor(Date.now() / 1000)) => `t=${ts},v1=${createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')}`;
const send = (evt: unknown, opts: { secret?: string; header?: string | null } = {}) => {
  const body = typeof evt === 'string' ? evt : JSON.stringify(evt);
  const header = opts.header === undefined ? sign(body, opts.secret ?? SECRET) : opts.header;
  return POST(new Request(URL_, { method: 'POST', headers: header ? { 'stripe-signature': header } : {}, body }));
};
const d1Key = () => sqlite.prepare("SELECT name FROM sqlite_schema WHERE name = 'site_key_4u3d_migrated'").all().length ? '4u3d' : '3d4u';
const renameFile = path.join(process.cwd(), 'migrations', '0137_rename_4u3d_site_key.sql');
const row = (key: string) => sqlite.prepare('SELECT * FROM hosted_sites WHERE site_key = ?').all(key)[0] as Record<string, unknown>;
const seen = () => sqlite.prepare('SELECT event_id FROM billing_events').all().length;

const subscription = (over: Obj = {}) => ({ id: 'sub_1', object: 'subscription', customer: 'cus_1', status: 'active', metadata: { site_key: 'testcandles', plan: 'shop' }, ...over });
// Invoices as the two Stripe API shapes carry the subscription.
const invoiceOld = (over: Obj = {}) => ({ id: 'in_1', object: 'invoice', customer: 'cus_1', subscription: 'sub_1', metadata: {}, ...over });
const invoiceNew = (over: Obj = {}) => ({ id: 'in_2', object: 'invoice', customer: 'cus_1', parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1', metadata: {} } }, metadata: {}, ...over });
const setupInvoice = (over: Obj = {}) => ({ id: 'in_setup', object: 'invoice', customer: 'cus_1', subscription: null, metadata: { site_key: 'testcandles', kind: 'setup' }, ...over });

function seedLedger({ migrated = true } = {}) {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    const file = path.join(dir, f);
    if (migrated || file !== renameFile) sqlite.exec(readFileSync(file, 'utf8'));
  }
  sqlite.exec(TEST_LEDGER_SQL);
}

beforeEach(() => {
  beforeBillingWrite = undefined;
  seedLedger();
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_STRIPE_WEBHOOK_SECRET', SECRET);
});
afterEach(() => {
  sqlite.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey('4u3d');
});

describe('who may call it', () => {
  it('is not found on a site that is not publiSH', async () => {
    setSiteKey('4u3d');
    expect((await send(event('invoice.paid', invoiceOld()))).status).toBe(404);
  });

  it('says it is not set up until the secret exists, and changes nothing', async () => {
    vi.stubEnv('PUBLISH_STRIPE_WEBHOOK_SECRET', '');
    const res = await send(event('customer.subscription.created', subscription()));
    expect(res.status).toBe(503);
    expect(row('testcandles').billing).toBe('');
  });

  it('believes only a request Stripe signed with the right secret', async () => {
    const evt = event('customer.subscription.created', subscription());
    expect((await send(evt, { secret: 'whsec_somebody_else' })).status).toBe(400);
    expect((await send(evt, { header: null })).status).toBe(400);
    expect((await send(evt, { header: 'garbage' })).status).toBe(400);
    // A real signature on a different body (a replayed header with an edited payload).
    const body = JSON.stringify(evt);
    const header = sign(body);
    expect((await send({ ...evt, id: 'evt_forged' }, { header })).status).toBe(400);
    // An old signature is a replay, however good.
    expect((await send(evt, { header: sign(body, SECRET, Math.floor(Date.now() / 1000) - 3600) })).status).toBe(400);
    expect(row('testcandles')).toMatchObject({ billing: '', plan: '', stripe_subscription_id: '' });
    expect(seen()).toBe(0);
  });

  it('refuses a body that is not a Stripe event, even when it is signed', async () => {
    expect((await send('not json')).status).toBe(400);
    expect((await send({ hello: 'world' })).status).toBe(400);
  });

  it('is let through publiSH’s gate as a POST, and no other new POST is', () => {
    const post = (p: string) => showcaseGate(new Request(`https://publish.lefthanddev.com${p}`, { method: 'POST' }));
    expect(post('/api/publish/billing/webhook')).toBeNull();
    expect(post('/api/publish/billing/other')?.status).toBe(405);
    expect(post('/api/stripe/webhook')?.status).toBe(405);
    // GET on it is not an answer either: the gate sends it to the gallery.
    expect(showcaseGate(new Request('https://publish.lefthanddev.com/api/publish/billing/webhook'))?.status).toBe(302);
  });
});

describe('the compatibility release', () => {
  it('records a test webhook without contacting Stripe when the test scope is on', async () => {
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', 'sk_test_fixture');
    const network = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', network);
    expect((await send(event('customer.subscription.created', subscription()))).status).toBe(200);
    expect(row('testcandles').billing).toBe('active');
    expect(seen()).toBe(1);
    expect(network).not.toHaveBeenCalled();
  });
  it('keeps webhook updates and the subscription on one row before, during and after the rename', async () => {
    sqlite.close();
    seedLedger({ migrated: false });
    sqlite.exec("UPDATE hosted_sites SET stripe_subscription_id = 'sub_keep', billing = 'active', notes = 'keep these notes' WHERE site_key = '3d4u'");
    const failure = (created: number) => event('invoice.payment_failed', invoiceOld({ subscription: 'sub_keep' }), created);
    const paid = (created: number) => event('invoice.paid', invoiceOld({ subscription: 'sub_keep' }), created);
    expect((await send(failure(T0))).status).toBe(200);
    expect(row('3d4u').billing).toBe('past_due');

    beforeBillingWrite = () => {
      beforeBillingWrite = undefined;
      // Apply the actual migration on B. The same A code and assertions can run
      // on A, where only the compatible ledger and schema marker are needed.
      sqlite.exec(existsSync(renameFile) ? readFileSync(renameFile, 'utf8') : `
        UPDATE hosted_sites SET site_key = '4u3d' WHERE site_key = '3d4u';
        CREATE TABLE site_key_4u3d_migrated (applied INTEGER PRIMARY KEY);
      `);
    };
    const evt = paid(T0 + 60);
    expect(await (await send(evt)).json()).toMatchObject({ site: '4u3d' });
    expect(row('3d4u')).toBeUndefined();
    expect(row('4u3d')).toMatchObject({ stripe_subscription_id: 'sub_keep', notes: 'keep these notes', billing: 'active' });
    expect(await (await send(evt)).json()).toMatchObject({ duplicate: true });
    expect((await send(failure(T0 + 120))).status).toBe(200);
    expect(row('4u3d').billing).toBe('past_due');
    expect(seen()).toBe(3);
  });

  it('makes a conflicting ledger retry the event without marking it seen', async () => {
    sqlite.close();
    seedLedger({ migrated: false });
    sqlite.exec("INSERT INTO hosted_sites (site_key, notes) VALUES ('4u3d', 'preserve')");
    expect((await send(event('invoice.payment_failed', invoiceOld()))).status).toBe(500);
    expect(seen()).toBe(0);
    expect(row('4u3d').notes).toBe('preserve');
  });
});

describe('a customer’s life, event by event', () => {
  it('subscribes, fails a payment, recovers, pays the setup invoice, and cancels', async () => {
    let res = await send(event('customer.subscription.created', subscription()));
    expect(await res.json()).toMatchObject({ received: true, site: 'testcandles', changed: expect.arrayContaining(['status', 'billing']) });
    expect(row('testcandles')).toMatchObject({ status: 'customer', plan: 'shop', billing: 'active', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' });

    // The failure carries no site_key: the ledger finds the site by its subscription (newer invoice shape).
    res = await send(event('invoice.payment_failed', invoiceNew(), T0 + 86_400));
    expect(await res.json()).toMatchObject({ site: 'testcandles' });
    expect(row('testcandles')).toMatchObject({ billing: 'past_due', past_due_since: new Date((T0 + 86_400) * 1000).toISOString(), status: 'customer' });

    // Stripe's retry fails too: the clock keeps its first date.
    await send(event('invoice.payment_failed', invoiceOld(), T0 + 5 * 86_400));
    expect(row('testcandles').past_due_since).toBe(new Date((T0 + 86_400) * 1000).toISOString());

    await send(event('invoice.paid', invoiceOld(), T0 + 6 * 86_400));
    expect(row('testcandles')).toMatchObject({ billing: 'active', past_due_since: null, status: 'customer' });

    await send(event('invoice.paid', setupInvoice()));
    expect(row('testcandles').setup_paid).toBe(1);

    const res2 = await send(event('customer.subscription.deleted', subscription({ status: 'canceled' }), T0 + 40 * 86_400));
    expect(await res2.json()).toMatchObject({ site: 'testcandles' });
    expect(row('testcandles')).toMatchObject({ billing: 'canceled', status: 'paused', paused_at: new Date((T0 + 40 * 86_400) * 1000).toISOString() });

    // A cancellation is its own state: the board says cancelled, and the daily check's clock never takes it down.
    const cancelled = (await readLedger(d1(sqlite))).get('testcandles')!;
    const later = new Date((T0 + 90 * 86_400) * 1000);
    expect(stageOf(cancelled, later)).toMatchObject({ label: 'Cancelled, nothing deleted', tone: 'quiet', message: null });
    expect(lapseChange(cancelled, later)).toEqual({});
  });

  it('a final invoice paid after the cancellation does not bring the site back', async () => {
    await send(event('customer.subscription.created', subscription()));
    await send(event('invoice.payment_failed', invoiceOld(), T0 + 86_400));
    await send(event('customer.subscription.deleted', subscription({ status: 'canceled' }), T0 + 3 * 86_400));
    expect(row('testcandles')).toMatchObject({ billing: 'canceled', status: 'paused' });

    // Stripe leaves the final invoice open and the customer pays it after the cancellation, so this event is newer than the
    // deletion: it applies, and changes nothing. Restoring here would mark a site paid up that Stripe will never bill again.
    const res = await send(event('invoice.paid', invoiceOld(), T0 + 3 * 86_400 + 3600));
    expect(await res.json()).toMatchObject({ site: 'testcandles', changed: ['billingEventAt'] });
    expect(row('testcandles')).toMatchObject({ billing: 'canceled', status: 'paused', paused_at: new Date((T0 + 3 * 86_400) * 1000).toISOString(), past_due_since: null });

    // So it still has no clock against it, and the board still says cancelled.
    const site = (await readLedger(d1(sqlite))).get('testcandles')!;
    const later = new Date((T0 + 400 * 86_400) * 1000);
    expect(stageOf(site, later).label).toBe('Cancelled, nothing deleted');
    expect(lapseChange(site, later)).toEqual({});
  });

  it('acts on an event once: Stripe sending it again changes nothing', async () => {
    const evt = event('customer.subscription.created', subscription());
    expect(await (await send(evt)).json()).toMatchObject({ received: true, site: 'testcandles' });
    // The owner pauses the site by hand; a repeat of the old event must not undo it.
    sqlite.exec("UPDATE hosted_sites SET status = 'paused' WHERE site_key = 'testcandles'");
    expect(await (await send(evt)).json()).toEqual({ received: true, duplicate: true });
    expect(row('testcandles').status).toBe('paused');
    expect(seen()).toBe(1);
  });

  it('a recovered payment brings back a site billing paused, never one the owner paused', async () => {
    await send(event('customer.subscription.created', subscription()));
    await send(event('invoice.payment_failed', invoiceOld()));
    // The daily check paused it for billing (step 3): pausedAt is set.
    sqlite.exec("UPDATE hosted_sites SET status = 'paused', paused_at = '2027-01-17T12:00:00.000Z' WHERE site_key = 'testcandles'");
    await send(event('invoice.paid', invoiceOld()));
    expect(row('testcandles')).toMatchObject({ status: 'customer', billing: 'active', paused_at: null });
  });

  it('Stripe’s many "updated" events never switch a paused site back on; a plan change moves only the plan', async () => {
    await send(event('customer.subscription.created', subscription({ metadata: { site_key: 'testcandles', plan: 'site' } })));
    sqlite.exec("UPDATE hosted_sites SET status = 'paused' WHERE site_key = 'testcandles'");
    await send(event('customer.subscription.updated', subscription({ metadata: { site_key: 'testcandles', plan: 'site' } })));
    expect(row('testcandles')).toMatchObject({ status: 'paused', plan: 'site' });
    const res = await send(event('customer.subscription.updated', subscription({ metadata: { site_key: 'testcandles', plan: 'shop' } })));
    expect(((await res.json()) as { changed: string[] }).changed.sort()).toEqual(['billingEventAt', 'plan']);
    expect(row('testcandles')).toMatchObject({ status: 'paused', plan: 'shop' });
  });

  it('a new subscription starts the customer again from a take-down', async () => {
    sqlite.exec("UPDATE hosted_sites SET status = 'taken_down', billing = 'canceled', paused_at = '2027-01-01T00:00:00Z', stripe_subscription_id = 'sub_old' WHERE site_key = 'testcandles'");
    await send(event('customer.subscription.created', subscription({ id: 'sub_new' })));
    expect(row('testcandles')).toMatchObject({ status: 'customer', billing: 'active', stripe_subscription_id: 'sub_new', paused_at: null });
  });

  it('Checkout: created arrives incomplete, then updated brings it active, and that starts the customer', async () => {
    await send(event('customer.subscription.created', subscription({ status: 'incomplete' })));
    expect(row('testcandles')).toMatchObject({ status: 'preview', billing: '' });
    await send(event('customer.subscription.updated', subscription()));
    expect(row('testcandles')).toMatchObject({ status: 'customer', billing: 'active', stripe_subscription_id: 'sub_1' });
  });

  it('a late "updated" from an older subscription cannot take the site back', async () => {
    await send(event('customer.subscription.created', subscription({ id: 'sub_new' })));
    const res = await send(event('customer.subscription.updated', subscription({ id: 'sub_old' })));
    expect(await res.json()).toMatchObject({ ignored: expect.stringMatching(/older/) });
    expect(row('testcandles')).toMatchObject({ stripe_subscription_id: 'sub_new', status: 'customer' });
  });

  it('works on a site that has no ledger row yet', async () => {
    expect(row('example')).toBeUndefined();
    await send(event('customer.subscription.created', subscription({ metadata: { site_key: 'example', plan: 'site' } })));
    expect(row('example')).toMatchObject({ status: 'customer', plan: 'site', billing: 'active' });
  });
});

describe('events that arrive out of order', () => {
  const day = (n: number) => T0 + n * 86_400;
  const ignoredOlder = async (evt: unknown) => ((await (await send(evt)).json()) as { ignored?: string }).ignored;

  it('a failure that happened before a payment, but arrives after it, does not start the clock', async () => {
    await send(event('customer.subscription.created', subscription(), day(0)));
    await send(event('invoice.paid', invoiceOld(), day(5)));
    // The paid event was a no-change (already paid up), but it still moved the watermark.
    expect(row('testcandles').billing_event_at).toBe(new Date(day(5) * 1000).toISOString());
    expect(await ignoredOlder(event('invoice.payment_failed', invoiceOld(), day(2)))).toMatch(/older than the last billing event/);
    expect(row('testcandles')).toMatchObject({ billing: 'active', past_due_since: null });
  });

  it('a retry that failed before the recovery cannot undo it', async () => {
    await send(event('customer.subscription.created', subscription(), day(0)));
    await send(event('invoice.payment_failed', invoiceOld(), day(1)));
    await send(event('invoice.paid', invoiceOld(), day(3)));
    expect(await ignoredOlder(event('invoice.payment_failed', invoiceOld(), day(2)))).toMatch(/older/);
    expect(row('testcandles')).toMatchObject({ billing: 'active', past_due_since: null });
  });

  it('an older cancellation cannot undo a later new subscription', async () => {
    await send(event('customer.subscription.created', subscription({ id: 'sub_a' }), day(0)));
    await send(event('customer.subscription.created', subscription({ id: 'sub_b' }), day(10)));
    // sub_a's cancellation, sent at day 8 but delivered last, is the older subscription's: ignored either way.
    expect(await ignoredOlder(event('customer.subscription.deleted', subscription({ id: 'sub_a', status: 'canceled' }), day(8)))).toMatch(/older/);
    expect(row('testcandles')).toMatchObject({ status: 'customer', billing: 'active', stripe_subscription_id: 'sub_b' });
  });

  it('events in the right order, and two in the same second, are both applied', async () => {
    await send(event('customer.subscription.created', subscription(), day(0)));
    await send(event('invoice.payment_failed', invoiceOld(), day(1)));
    expect(row('testcandles').billing).toBe('past_due');
    await send(event('invoice.paid', invoiceOld(), day(1)));
    expect(row('testcandles').billing).toBe('active');
  });

  it('the setup invoice is a one-off: it counts whenever it arrives, and does not move the watermark', async () => {
    await send(event('customer.subscription.created', subscription(), day(10)));
    const mark = row('testcandles').billing_event_at;
    await send(event('invoice.paid', setupInvoice(), day(2)));
    expect(row('testcandles')).toMatchObject({ setup_paid: 1, billing_event_at: mark });
  });

  it('a customer billed by hand gets no watermark from a stray event', async () => {
    await send(event('invoice.paid', invoiceOld({ subscription: 'sub_stray', metadata: { site_key: '4u3d' } }), day(1)));
    expect(row(d1Key()).billing_event_at).toBeNull();
  });
});

describe('what it ignores, and says so', () => {
  const ignored = async (evt: unknown) => (await (await send(evt)).json()) as { ignored?: string; changed?: string[] };

  it('a site that is not one of ours', async () => {
    expect((await ignored(event('customer.subscription.created', subscription({ metadata: { site_key: 'nope', plan: 'shop' } })))).ignored).toMatch(/not in the ledger/);
    expect(sqlite.prepare("SELECT 1 FROM hosted_sites WHERE site_key = 'nope'").all()).toHaveLength(0);
  });

  it('an event with no site, an event it does not use, a subscription with no plan or not yet active', async () => {
    expect((await ignored(event('invoice.paid', invoiceOld({ subscription: 'sub_unknown', customer: 'cus_unknown' })))).ignored).toMatch(/no site/);
    expect((await ignored(event('charge.refunded', { id: 'ch_1', metadata: { site_key: 'testcandles' } }))).ignored).toMatch(/does not use/);
    expect((await ignored(event('customer.subscription.created', subscription({ metadata: { site_key: 'testcandles' } })))).ignored).toMatch(/no plan/);
    expect((await ignored(event('customer.subscription.updated', subscription({ status: 'past_due' })))).ignored).toMatch(/past_due/);
    expect(row('testcandles').billing).toBe('');
  });

  it('a stray cancellation or failed payment never touches a customer billed by hand (4U3D)', async () => {
    const before = row(d1Key());
    expect(before).toMatchObject({ status: 'customer', billing: '', stripe_subscription_id: '', plan: 'shop' });
    const stray = { id: 'sub_stray', customer: 'cus_stray', status: 'canceled', metadata: { site_key: '4u3d', plan: 'shop' } };
    expect((await ignored(event('customer.subscription.deleted', stray))).ignored).toMatch(/no subscription on record/);
    await send(event('invoice.payment_failed', invoiceOld({ subscription: 'sub_stray', metadata: { site_key: '4u3d' } })));
    await send(event('invoice.paid', invoiceOld({ subscription: 'sub_stray', metadata: { site_key: '4u3d' } })));
    const after = row(d1Key());
    expect({ ...after, updated_at: null }).toEqual({ ...before, updated_at: null });
    expect(after.paused_at).toBeNull();
  });

  it('a failed setup invoice, and an older subscription’s invoices and cancellation', async () => {
    await send(event('customer.subscription.created', subscription({ id: 'sub_new' })));
    expect((await ignored(event('invoice.payment_failed', setupInvoice()))).ignored).toMatch(/not a subscription/);
    expect((await ignored(event('invoice.payment_failed', invoiceOld({ subscription: 'sub_old', metadata: { site_key: 'testcandles' } })))).ignored).toMatch(/older/);
    expect((await ignored(event('customer.subscription.deleted', subscription({ id: 'sub_old' })))).ignored).toMatch(/older/);
    expect(row('testcandles')).toMatchObject({ billing: 'active', status: 'customer', stripe_subscription_id: 'sub_new' });
  });

  it('an event it ignored is not looked at again', async () => {
    const evt = event('charge.refunded', { id: 'ch_1' });
    await send(evt);
    expect(await (await send(evt)).json()).toEqual({ received: true, duplicate: true });
  });
});

describe('when the ledger cannot be written', () => {
  it('answers 500 without remembering the event, so Stripe’s retry is applied', async () => {
    sqlite.exec("CREATE TRIGGER boom BEFORE UPDATE ON hosted_sites BEGIN SELECT RAISE(ABORT, 'boom'); END");
    const evt = event('customer.subscription.created', subscription());
    expect((await send(evt)).status).toBe(500);
    expect(seen()).toBe(0);
    sqlite.exec('DROP TRIGGER boom');
    expect(await (await send(evt)).json()).toMatchObject({ received: true, site: 'testcandles' });
    expect(row('testcandles').billing).toBe('active');
    expect(seen()).toBe(1);
  });

  it('answers 500 when the ledger cannot be READ, rather than treating it as empty and forgetting the event', async () => {
    await send(event('customer.subscription.created', subscription()));
    await send(event('invoice.payment_failed', invoiceOld()));
    const real = d1(sqlite);
    let fail = true;
    const flaky = {
      prepare(sql: string) {
        if (fail && /FROM hosted_sites$/.test(sql.trim())) throw new Error('D1 is down');
        return real.prepare(sql);
      },
    };
    // Swap the database the route sees for one whose ledger read fails once.
    const { getD1 } = await import('@/lib/db');
    vi.mocked(getD1).mockReturnValueOnce(flaky as never);
    const recovery = event('invoice.paid', invoiceOld());
    expect((await send(recovery)).status).toBe(500);
    expect(row('testcandles').billing).toBe('past_due');
    expect(sqlite.prepare("SELECT 1 FROM billing_events WHERE event_id = ?").all(recovery.id)).toHaveLength(0);
    fail = false;
    // Stripe retries: now it lands.
    expect(await (await send(recovery)).json()).toMatchObject({ site: 'testcandles' });
    expect(row('testcandles')).toMatchObject({ billing: 'active', past_due_since: null });
  });

  it('answers 500 when migration 0065 has not been applied, and leaves the ledger alone', async () => {
    beforeBillingWrite = undefined;
  sqlite = openMemoryDb();
    sqlite.exec(readFileSync(path.join(process.cwd(), 'migrations', '0063_hosted_sites.sql'), 'utf8'));
    sqlite.exec(TEST_LEDGER_SQL);
    expect((await send(event('customer.subscription.created', subscription()))).status).toBe(500);
    expect(row('testcandles')).toMatchObject({ status: 'preview', plan: '' });
  });
});

describe('the mapping on its own', () => {
  it('finds a site by its customer when an event carries nothing else', () => {
    const ledger = new Map([['testcandles', { ...blankSite('testcandles'), stripeCustomerId: 'cus_9', stripeSubscriptionId: 'sub_9' }]]);
    const evt = { id: 'evt_x', type: 'invoice.payment_failed', created: T0, data: { object: { id: 'in_x', customer: 'cus_9', subscription: 'sub_9' } } };
    const at = new Date(T0 * 1000).toISOString();
    expect(toBillingEvent(evt, ledger)).toEqual({ kind: 'apply', key: 'testcandles', event: { type: 'payment_failed', at }, at, ordered: true });
  });
});
