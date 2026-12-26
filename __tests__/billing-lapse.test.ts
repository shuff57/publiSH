// The daily lapse check (lib/billing-lapse.ts): a customer whose payment failed is paused once the grace
// has run out and taken down once the hold has run out, and nothing else is ever touched.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAPSE_HOLD_DAYS, billingChange } from '@/lib/billing';
import { runLapseCheck } from '@/lib/billing-lapse';
import { applyAction, readLedger } from '@/lib/trials';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';

const at = (iso: string) => new Date(`${iso}T12:00:00Z`);
const iso = (day: string) => `${day}T12:00:00.000Z`;
let sqlite: DatabaseSync;

const migrate = (db: DatabaseSync, only?: string[]) => {
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) if (!only || only.includes(f)) db.exec(readFileSync(path.join(dir, f), 'utf8'));
  if (!only || only.includes('0063_hosted_sites.sql')) db.exec(TEST_LEDGER_SQL);
};
/** A customer with a Stripe subscription whose payment first failed on `since`. */
const lapsing = (key: string, since: string, extra = '') =>
  sqlite.exec(`INSERT INTO hosted_sites (site_key, status, plan, billing, past_due_since, stripe_subscription_id, stripe_customer_id ${extra ? ', ' + extra.split('=')[0] : ''}) VALUES ('${key}', 'customer', 'site', 'past_due', '${iso(since)}', 'sub_${key}', 'cus_${key}' ${extra ? ', ' + extra.split('=')[1] : ''})`);
const row = (key: string) => sqlite.prepare('SELECT * FROM hosted_sites WHERE site_key = ?').all(key)[0] as Record<string, unknown>;

beforeEach(() => {
  sqlite = openMemoryDb();
  migrate(sqlite);
});
afterEach(() => vi.restoreAllMocks());

describe('the clock', () => {
  it('leaves a customer alone through the grace, pauses on day 14, then takes the site down after the hold', async () => {
    lapsing('a', '2027-01-03');
    expect(await runLapseCheck(d1(sqlite), at('2027-01-16'))).toEqual({ paused: [], takenDown: [] });
    expect(row('a')).toMatchObject({ status: 'customer', paused_at: null });

    expect(await runLapseCheck(d1(sqlite), at('2027-01-17'))).toEqual({ paused: ['a'], takenDown: [] });
    expect(row('a')).toMatchObject({ status: 'paused', paused_at: at('2027-01-17').toISOString(), billing: 'past_due' });

    // Held for LAPSE_HOLD_DAYS (14): still paused the day before, taken down on the day. The date the pause began is kept.
    const pausedOn = at('2027-01-17').getTime();
    const dayAfterPause = (n: number) => new Date(pausedOn + n * 86_400_000);
    expect(await runLapseCheck(d1(sqlite), dayAfterPause(LAPSE_HOLD_DAYS - 1))).toEqual({ paused: [], takenDown: [] });
    expect(await runLapseCheck(d1(sqlite), dayAfterPause(LAPSE_HOLD_DAYS))).toEqual({ paused: [], takenDown: ['a'] });
    expect(row('a')).toMatchObject({ status: 'taken_down', paused_at: at('2027-01-17').toISOString() });
  });

  it('is safe to run twice: the second run finds nothing left to do', async () => {
    lapsing('a', '2027-01-03');
    await runLapseCheck(d1(sqlite), at('2027-01-20'));
    const after = row('a');
    expect(await runLapseCheck(d1(sqlite), at('2027-01-20'))).toEqual({ paused: [], takenDown: [] });
    expect(row('a')).toEqual(after);
    // Taken down is the end of the clock.
    await runLapseCheck(d1(sqlite), at('2027-03-01'));
    expect(await runLapseCheck(d1(sqlite), at('2028-01-01'))).toEqual({ paused: [], takenDown: [] });
    expect(row('a').status).toBe('taken_down');
  });

  it('does nothing to a cancelled subscription, however long it has been paused, and keeps everything the row had', async () => {
    sqlite.exec(`INSERT INTO hosted_sites (site_key, client, status, plan, setup_paid, billing, paused_at, stripe_subscription_id, stripe_customer_id, notes) VALUES ('c', 'Cafe', 'paused', 'shop', 1, 'canceled', '${iso('2027-02-01')}', 'sub_c', 'cus_c', 'regular')`);
    expect(await runLapseCheck(d1(sqlite), at('2027-03-03'))).toEqual({ paused: [], takenDown: [] });
    expect(await runLapseCheck(d1(sqlite), at('2035-01-01'))).toEqual({ paused: [], takenDown: [] });
    expect(row('c')).toMatchObject({ status: 'paused', client: 'Cafe', plan: 'shop', setup_paid: 1, billing: 'canceled', paused_at: iso('2027-02-01'), stripe_customer_id: 'cus_c', notes: 'regular' });
  });

  it('leaves a site alone when it was cancelled while its payment was failing', async () => {
    sqlite.exec(`INSERT INTO hosted_sites (site_key, status, billing, past_due_since, paused_at, stripe_subscription_id) VALUES ('pc', 'paused', 'canceled', '${iso('2027-01-01')}', '${iso('2027-02-01')}', 'sub_pc')`);
    expect(await runLapseCheck(d1(sqlite), at('2035-01-01'))).toEqual({ paused: [], takenDown: [] });
    expect(row('pc')).toMatchObject({ status: 'paused', billing: 'canceled', paused_at: iso('2027-02-01') });
  });

  it('handles several sites at once, each on its own clock', async () => {
    lapsing('early', '2027-01-03');
    lapsing('late', '2027-01-15');
    const run = await runLapseCheck(d1(sqlite), at('2027-01-20'));
    expect(run).toEqual({ paused: ['early'], takenDown: [] });
    expect(row('late').status).toBe('customer');
  });
});

describe('what it never touches', () => {
  it('a customer billed by hand (4U3D), a trial, a preview, a paid-up customer', async () => {
    sqlite.exec("INSERT INTO hosted_sites (site_key, status, billing, stripe_subscription_id, stripe_customer_id) VALUES ('paid', 'customer', 'active', 'sub_p', 'cus_p')");
    sqlite.exec("INSERT INTO hosted_sites (site_key, status, trial_ends_at) VALUES ('trial', 'trial', '2020-01-01T00:00:00Z')");
    const before = ['4u3d', 'testcandles', 'testdiner', 'paid', 'trial'].map(row);
    expect(await runLapseCheck(d1(sqlite), at('2035-01-01'))).toEqual({ paused: [], takenDown: [] });
    expect(['4u3d', 'testcandles', 'testdiner', 'paid', 'trial'].map(row)).toEqual(before);
  });

  it('a row that says past due but has no Stripe subscription behind it', async () => {
    sqlite.exec(`INSERT INTO hosted_sites (site_key, status, billing, past_due_since, stripe_subscription_id) VALUES ('odd', 'customer', 'past_due', '${iso('2020-01-01')}', '')`);
    expect(await runLapseCheck(d1(sqlite), at('2030-01-01'))).toEqual({ paused: [], takenDown: [] });
    expect(row('odd').status).toBe('customer');
  });

  it('a site the owner paused by hand for some other reason (no billing pause on record)', async () => {
    sqlite.exec(`INSERT INTO hosted_sites (site_key, status, billing, past_due_since, stripe_subscription_id) VALUES ('hand', 'paused', 'past_due', '${iso('2020-01-01')}', 'sub_h')`);
    expect(await runLapseCheck(d1(sqlite), at('2030-01-01'))).toEqual({ paused: [], takenDown: [] });
    expect(row('hand').status).toBe('paused');
  });
});

describe('against the webhook', () => {
  it('a payment that lands between the read and the write is never overwritten by the pause', async () => {
    lapsing('a', '2027-01-03');
    const real = d1(sqlite);
    // Stripe's "paid" arrives just after the check has read the row and decided to pause it.
    const racing = {
      prepare(sql: string) {
        if (sql.startsWith('UPDATE hosted_sites SET status')) sqlite.exec("UPDATE hosted_sites SET billing = 'active', past_due_since = NULL WHERE site_key = 'a'");
        return real.prepare(sql);
      },
    };
    expect(await runLapseCheck(racing, at('2027-01-20'))).toEqual({ paused: [], takenDown: [] });
    expect(row('a')).toMatchObject({ status: 'customer', billing: 'active', past_due_since: null, paused_at: null });
  });

  it('a payment that came in and failed AGAIN since the read has restarted the clock: the old pause is not written', async () => {
    lapsing('a', '2027-01-03');
    const real = d1(sqlite);
    const racing = {
      prepare(sql: string) {
        if (sql.startsWith('UPDATE hosted_sites SET status')) {
          sqlite.exec("UPDATE hosted_sites SET billing = 'active', past_due_since = NULL WHERE site_key = 'a'");
          sqlite.exec(`UPDATE hosted_sites SET billing = 'past_due', past_due_since = '${iso('2027-01-19')}' WHERE site_key = 'a'`);
        }
        return real.prepare(sql);
      },
    };
    expect(await runLapseCheck(racing, at('2027-01-20'))).toEqual({ paused: [], takenDown: [] });
    expect(row('a')).toMatchObject({ status: 'customer', past_due_since: iso('2027-01-19') });
  });

  it('the owner switching a lapsed site back on gives it a fresh 14 days, and the check does not undo it overnight', async () => {
    lapsing('a', '2027-01-03');
    await runLapseCheck(d1(sqlite), at('2027-01-20'));
    expect(row('a').status).toBe('paused');

    // The board's "Switch back on, 14 more days" (the customer action).
    await applyAction(d1(sqlite), 'a', 'customer', null, at('2027-01-21'));
    expect(row('a')).toMatchObject({ status: 'customer', billing: 'past_due', past_due_since: at('2027-01-21').toISOString(), paused_at: null });
    // The next night's check leaves it alone, right up to the end of the new grace...
    expect(await runLapseCheck(d1(sqlite), at('2027-01-22'))).toEqual({ paused: [], takenDown: [] });
    expect(await runLapseCheck(d1(sqlite), at('2027-02-03'))).toEqual({ paused: [], takenDown: [] });
    // ...then, if they still have not paid, pauses again.
    expect(await runLapseCheck(d1(sqlite), at('2027-02-04'))).toEqual({ paused: ['a'], takenDown: [] });
  });

  it('the same for a site that was taken down', async () => {
    lapsing('a', '2027-01-03');
    await runLapseCheck(d1(sqlite), at('2027-01-20'));
    await runLapseCheck(d1(sqlite), at('2027-03-01'));
    expect(row('a').status).toBe('taken_down');
    await applyAction(d1(sqlite), 'a', 'customer', null, at('2027-03-02'));
    expect(await runLapseCheck(d1(sqlite), at('2027-03-03'))).toEqual({ paused: [], takenDown: [] });
    expect(row('a')).toMatchObject({ status: 'customer', paused_at: null });
  });

  it('marking an ordinary customer, or a trial that is moving forward, is unchanged, and still works before migration 0065', async () => {
    await applyAction(d1(sqlite), 'testcandles', 'customer', null, at('2027-01-21'));
    expect(row('testcandles')).toMatchObject({ status: 'customer', billing: '', past_due_since: null });
    const old = openMemoryDb();
    migrate(old, ['0063_hosted_sites.sql']);
    await applyAction(d1(old), 'testcandles', 'customer', null, at('2027-01-21'));
    expect(old.prepare("SELECT status FROM hosted_sites WHERE site_key = 'testcandles'").all()[0]).toEqual({ status: 'customer' });
  });

  it('paying after the pause brings the site back, and the next check leaves it alone', async () => {
    lapsing('a', '2027-01-03');
    await runLapseCheck(d1(sqlite), at('2027-01-20'));
    const paused = (await readLedger(d1(sqlite))).get('a')!;
    expect(paused.status).toBe('paused');
    const back = { ...paused, ...billingChange(paused, { type: 'payment_recovered' }) };
    expect(back).toMatchObject({ status: 'customer', billing: 'active', pausedAt: null, pastDueSince: null });
    sqlite.exec("UPDATE hosted_sites SET status = 'customer', billing = 'active', paused_at = NULL, past_due_since = NULL WHERE site_key = 'a'");
    expect(await runLapseCheck(d1(sqlite), at('2028-01-01'))).toEqual({ paused: [], takenDown: [] });
  });
});

describe('when it cannot run', () => {
  it('a database from before migration 0065 reads as nothing to do, and says so in the logs', async () => {
    sqlite = openMemoryDb();
    migrate(sqlite, ['0063_hosted_sites.sql']);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await runLapseCheck(d1(sqlite), at('2035-01-01'))).toEqual({ paused: [], takenDown: [] });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('[lapse]'), expect.anything());
  });

  it('a write that fails leaves that site as it was, is logged, and does not stop the others', async () => {
    lapsing('a', '2027-01-03');
    lapsing('b', '2027-01-03');
    const real = d1(sqlite);
    const flaky = {
      prepare(sql: string) {
        const stmt = real.prepare(sql);
        if (!sql.startsWith('UPDATE hosted_sites SET status')) return stmt;
        return { bind: (...v: unknown[]) => ({ ...stmt.bind(...v), run: async () => { if (v[3] === 'a') throw Object.assign(new Error('D1 down'), { name: 'D1Error' }); return stmt.run(); } }) };
      },
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await runLapseCheck(flaky, at('2027-01-20'))).toEqual({ paused: ['b'], takenDown: [] });
    expect(row('a').status).toBe('customer');
    expect(row('b').status).toBe('paused');
    expect(log).toHaveBeenCalledWith('[lapse] could not change', 'a', 'D1Error');
  });
});

describe('on publiSH’s Worker', () => {
  it('the daily cron runs it, on publiSH only, and its failure is logged rather than thrown', async () => {
    lapsing('a', '2020-01-03');
    const { default: worker } = await import('../custom-worker.js');
    const waits: Promise<unknown>[] = [];
    await worker.scheduled({}, { SITE: 'showcase', DB: d1(sqlite) }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect(row('a').status).toBe('paused');

    // A hosted site's own cron never runs it: it has no ledger.
    const src = readFileSync('custom-worker.js', 'utf8');
    const showcaseStart = src.indexOf('if (site().showcase) {', src.indexOf('async scheduled'));
    const showcaseBranch = src.slice(showcaseStart, src.indexOf('return;', showcaseStart));
    expect(showcaseBranch).toContain('runLapseCheck(env.DB)');
    expect(src.slice(src.indexOf('return;', showcaseStart))).not.toContain('runLapseCheck');
  });
});
