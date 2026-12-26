// The site key 3d4u became 4u3d (stage 1: code, data key and scripts). These pin what must NOT change with it, and that
// a Worker on either version still works with the other during the rollout:
// - the old key resolves (Worker var SITE, signed `?site=`, Stripe metadata, PUBLISH_LOGIN_SITES, ledger rows);
// - every hash, derived secret and signed message is made with the stable key 3d4u, so REPORT_KEY, the handoff and
//   preview-password values, code hashes and opt-out hashes already stored or set on a Worker still match;
// - the Rauthy admin group stays 3d4u-admin;
// - migration 0137 moves every row that names the site, safely, and only once.
import { createHash, createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { DEFAULT_SITE, isSiteKey, resolveSiteKey, SITES, stableSiteKey } from '@/lib/sites';
import { setSiteKey, site, siteKey } from '@/lib/site';
import { checkReportRequest, REPORT_PATH, signReportRequest, siteReportKey } from '@/lib/signed-report';
import { checkFlagsSignature, FLAGS_PATH, readFlagsRequest, signFlagsRequest } from '@/lib/signed-flags';
import { siteHandoffSecret } from '@/lib/handoff-secret';
import { sitePasswordKey } from '@/lib/preview-password';
import { checkMailRecords, claimMailNonce, H as MAIL_HEADERS, PER_HOUR, siteMailKey } from '@/lib/signed-mail-records';
import { siteSeoKey } from '@/lib/signed-seo-results';
import { labelledKey, suppressionKey } from '@/lib/email-suppression';
import { codeHash as giftCodeHash, sealCode, unsealCode } from '@/lib/gift-cards';
import { codeHash as passCodeHash } from '@/lib/class-passes';
import { indexNowKey } from '@/lib/indexnow';
import { tryKeyFrom } from '@/lib/try-tests';
import { lhdAdminGroup } from '@/lib/auth/lefthanddev';
import { connectModeAllowed } from '@/lib/stripe-mode';
import { stagingEnv, stagingUrl } from '@/lib/hosted-stage';
import { isSafeSiteKey } from '@/lib/site-config';
import { loginSiteBases, readProvisioned } from '@/lib/publish-login-sites';
import { loginSites } from '@/lib/publish-login';
import { toBillingEvent } from '@/lib/billing-events';
import { blankSite, readLedger, readLedgerStrict } from '@/lib/trials';
import { fingerprint, run as reportKeyRun } from '@/scripts/report-key';
import { siteTarget, D1_PROD_NAME, D1_STAGING_NAME } from '@/scripts/site-target';
import { databaseProblem, queryArgs } from '@/scripts/check-migrations.mjs';
import { STORAGE_KEY } from '@/lib/cart';
import { SEEN_KEY } from '@/lib/whats-new';
import { recoveryKey, productRecovery } from '@/lib/product-recovery';
import { addSubscriptionItem, createSetupInvoice, createSubscriptionLink, ensureCustomer } from '@/lib/billing-stripe';
import { run as sendMailRecords } from '@/scripts/send-mail-records';
import { readMail, saveMailDomain, setMoveOk } from '@/lib/site-mail';
import { claimReport, finishReport, reportRecord } from '@/lib/marketing';
import { storeCard } from '@/lib/market';
import { publishLink, refreshCredits } from '@/lib/credits-site';
import { askRefresh, marketConnection } from '@/lib/market-listing';
import { checkCreditSignature, readCreditRequest } from '@/lib/signed-credits';
import { checkRefreshSignature, readRefreshRequest } from '@/lib/signed-market';

const MASTER = 'm'.repeat(48);
const SECRET = 's'.repeat(48);
const hex = (key: string, msg: string) => createHmac('sha256', key).update(msg).digest('hex');
/** The key every derivation used before the rename. */
const OLD = '3d4u';
/** A derivation's message: its label, a colon, the site key. */
const labelled = (label: string, key: string) => [label, key].join(':');

afterEach(() => {
  setSiteKey(undefined);
  delete process.env.SITE;
  vi.unstubAllEnvs();
});

it('sends credits and market refresh requests under the pre-rename board lookup key', async () => {
  vi.stubEnv('SITE', OLD);
  const key = await siteReportKey(MASTER, OLD);
  vi.stubEnv('REPORT_KEY', key);
  expect(site().key).toBe('4u3d');

  const requests: Request[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    // The old board compares the raw query key to its list of sites.
    return new Response(null, { status: new URL(request.url).searchParams.get('site') === OLD ? 202 : 401 });
  };
  const cache = openMemoryDb();
  try {
    expect(await refreshCredits(d1(cache), publishLink(), fetcher)).toBe(false);
  } finally {
    cache.close();
  }
  expect(await askRefresh({ ...marketConnection(), why: 'optout' }, fetcher)).toEqual({ ok: true });
  expect(requests.map((r) => new URL(r.url).searchParams.get('site'))).toEqual([OLD, OLD]);
  const [credits, refresh] = requests;
  const creditRequest = readCreditRequest(credits);
  const refreshRequest = readRefreshRequest(refresh);
  expect(creditRequest.ok && await checkCreditSignature(credits, key, { ...creditRequest, site: OLD }, '')).toBe(true);
  expect(refreshRequest.ok && await checkRefreshSignature(refresh, key, { ...refreshRequest, site: OLD })).toBe(true);
});

describe('the key and its old name', () => {
  it('4u3d is the site; 3d4u is only an old name for it', () => {
    expect(DEFAULT_SITE).toBe('4u3d');
    expect(isSiteKey('4u3d')).toBe(true);
    expect(isSiteKey('3d4u')).toBe(false);
    expect(resolveSiteKey('3d4u')).toBe('4u3d');
    expect(resolveSiteKey('4u3d')).toBe('4u3d');
    expect(resolveSiteKey('example')).toBe('example');
    expect(resolveSiteKey('tryout-x1')).toBe('tryout-x1');
    expect(stableSiteKey('4u3d')).toBe('3d4u');
    expect(stableSiteKey('3d4u')).toBe('3d4u');
    expect(stableSiteKey('showcase')).toBe('showcase');
    expect(stableSiteKey('tryout-x1')).toBe('tryout-x1');
  });

  it('a Worker still on SITE = "3d4u" is 4U3D under its new key', () => {
    setSiteKey('3d4u');
    expect(siteKey()).toBe('4u3d');
    expect(site().name).toBe('4U3D');
    setSiteKey(undefined);
    process.env.SITE = '3d4u';
    expect(siteKey()).toBe('4u3d');
    process.env.SITE = '4u3d';
    expect(siteKey()).toBe('4u3d');
  });

  it('no new site may take the old key', () => {
    expect(isSafeSiteKey('3d4u')).toBe(false);
    const ns = readFileSync(path.join(process.cwd(), 'scripts/new-site.mjs'), 'utf8');
    expect(ns).toMatch(/RESERVED_SITE_KEYS = \[[^\]]*'3d4u'/);
  });

  it('keeps the external names: lhd-contact form, Rauthy group', () => {
    expect(SITES['4u3d'].contactForm).toBe('3d4u');
    expect(SITES['4u3d'].adminGroup).toBe('3d4u-admin');
  });
});

describe('derived secrets and hashes do not move', () => {
  it('REPORT_KEY: the same value for 4u3d and 3d4u, the one made before the rename', async () => {
    const before = hex(MASTER, labelled('report', OLD));
    expect(await siteReportKey(MASTER, '4u3d')).toBe(before);
    expect(await siteReportKey(MASTER, '3d4u')).toBe(before);
    expect(await siteReportKey(MASTER, 'example')).toBe(hex(MASTER, labelled('report', 'example')));
  });

  it('the handoff, preview-password, mail-records and SEO keys', async () => {
    expect(await siteHandoffSecret(MASTER, '4u3d')).toBe(hex(MASTER, '3d4u'));
    expect(await siteHandoffSecret(MASTER, '4u3d', 'https://copy.example')).toBe(hex(MASTER, `${OLD}@https://copy.example`));
    expect(await sitePasswordKey(MASTER, '4u3d')).toBe(hex(MASTER, labelled('preview-password', OLD)));
    expect(await siteMailKey(MASTER, '4u3d')).toBe(hex(MASTER, labelled('mail-records', OLD)));
    expect(await siteSeoKey(MASTER, '4u3d')).toBe(hex(MASTER, labelled('seo-results', OLD)));
  });

  it('opt-out fingerprints, gift card and class pass code hashes, sealed codes, try-test and IndexNow keys', async () => {
    expect(await suppressionKey(SECRET, '4u3d')).toBe(await suppressionKey(SECRET, '3d4u'));
    expect(await labelledKey('cart-optout:', SECRET, '4u3d')).toBe(await labelledKey('cart-optout:', SECRET, '3d4u'));
    const code = 'ABCDEFGHJKMNPQRSTVWX';
    expect(await giftCodeHash(code, '4u3d')).toBe(createHash('sha256').update(`gift-card:v1:3d4u:${code}`).digest('hex'));
    expect(await passCodeHash(code, '4u3d')).toBe(await passCodeHash(code, '3d4u'));
    // A code sealed before the rename still opens after it.
    const sealed = await sealCode(code, 7, SECRET, '3d4u');
    expect(sealed).not.toBeNull();
    expect(await unsealCode(sealed, 7, SECRET, '4u3d')).toBe(code);
    expect(await tryKeyFrom(SECRET, '4u3d')).toBe(hex(SECRET, labelled('try-tests:v1', OLD)));
    expect(indexNowKey('4u3d')).toBe(indexNowKey('3d4u'));
  });

  it('scripts/handoff-secret.mjs prints the same value for 4u3d and 3d4u', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'handoff-'));
    try {
      const file = path.join(dir, 'master');
      writeFileSync(file, MASTER);
      const run = (key: string) => execFileSync(process.execPath, ['scripts/handoff-secret.mjs', key, '--master-file', file], { encoding: 'utf8' });
      expect(run('4u3d')).toBe(hex(MASTER, '3d4u'));
      expect(run('3d4u')).toBe(hex(MASTER, '3d4u'));
      expect(run('example')).toBe(hex(MASTER, 'example'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // Its own copy of the stable keys matches lib/sites.ts.
    const text = readFileSync(path.join(process.cwd(), 'scripts/handoff-secret.mjs'), 'utf8');
    const stable = Object.fromEntries(Object.entries(SITES).flatMap(([k, s]) => ('stableKey' in s && s.stableKey ? [[k, s.stableKey]] : [])));
    const copy = /const STABLE_KEYS = (\{[^}]*\});/.exec(text)?.[1] ?? '';
    expect(JSON.parse(copy.replace(/'/g, '"').replace(/([{,]\s*)"?([a-z0-9-]+)"?\s*:/g, '$1"$2":'))).toEqual(stable);
  });

  it('scripts/report-key.ts gives 4U3D the REPORT_KEY it already has, by either key', async () => {
    const read = () => MASTER;
    const want = fingerprint(hex(MASTER, labelled('report', OLD)));
    for (const key of ['4u3d', '3d4u']) {
      const r = await reportKeyRun([key, '--env', 'production', '--master-file', 'x'], () => undefined, read);
      expect(r.code, key).toBe(0);
      expect(r.out, key).toContain(`fingerprint ${want}`);
    }
    let put = '';
    await reportKeyRun(['4u3d', '--env', 'production', '--master-file', 'x', '--apply'], (_env, k) => (put = k), read);
    expect(put).toBe(hex(MASTER, labelled('report', OLD)));
  });
});

describe('signed requests across versions', () => {
  const now = 1_800_000_000;

  it('publiSH on either version asks 4U3D on either version for its report', async () => {
    const key = await siteReportKey(MASTER, '4u3d');
    for (const [sender, checker] of [['3d4u', '4u3d'], ['4u3d', '3d4u'], ['4u3d', '4u3d']]) {
      const headers = await signReportRequest(key, sender, '2026-12', now);
      const req = new Request(`https://4u3d.lefthanddev.com${REPORT_PATH}?month=2026-12`, { headers });
      expect((await checkReportRequest(req, key, checker, now)).ok, `${sender} → ${checker}`).toBe(true);
    }
    const other = await signReportRequest(key, 'example', '2026-12', now);
    expect((await checkReportRequest(new Request(`https://x${REPORT_PATH}?month=2026-12`, { headers: other }), key, '4u3d', now)).ok).toBe(false);
  });

  it('4U3D asks with its stable key on the wire, and publiSH reads it as 4u3d', async () => {
    const key = await siteReportKey(MASTER, '4u3d');
    for (const sent of ['3d4u', '4u3d']) {
      const headers = await signFlagsRequest(key, sent, now);
      const req = new Request(`https://publish.lefthanddev.com${FLAGS_PATH}?site=${sent}`, { headers });
      const r = readFlagsRequest(req, now);
      expect(r.ok && r.site).toBe('4u3d');
      if (!r.ok) throw new Error('unreadable');
      expect(await checkFlagsSignature(req, await siteReportKey(MASTER, r.site), r.site, r.ts!, r.nonce, r.sig!)).toBe(true);
    }
  });
});

describe('who may sign in to the admin', () => {
  it('4U3D keeps the Rauthy group 3d4u-admin, by either key and with no SITE', () => {
    expect(lhdAdminGroup({ SITE: '4u3d' })).toBe('3d4u-admin');
    expect(lhdAdminGroup({ SITE: '3d4u' })).toBe('3d4u-admin');
    expect(lhdAdminGroup({})).toBe('3d4u-admin');
    expect(lhdAdminGroup({ SITE: '4u3d', AUTH_LHD_ADMIN_GROUP: 'other-admin' })).toBe('other-admin');
    expect(lhdAdminGroup({ SITE: 'example' })).toBe('example-admin');
    expect(lhdAdminGroup({ SITE: 'tryout-x1' })).toBe('tryout-x1-admin');
  });
});

describe('old keys arriving from outside', () => {
  it('live Connect accepts 4U3D production by either key and other live sites', () => {
    expect(connectModeAllowed({ SHOP_ENV: 'production', SITE: '4u3d' })).toBe(true);
    expect(connectModeAllowed({ SHOP_ENV: 'production', SITE: '3d4u' })).toBe(true);
    expect(connectModeAllowed({ SHOP_ENV: 'production', SITE: 'example', STAGE_FROM: 'publish' })).toBe(true);
    expect(connectModeAllowed({ SHOP_ENV: 'production', SITE: 'showcase' })).toBe(false);
  });

  it('staging names and the admin scripts', () => {
    for (const k of ['4u3d', '3d4u']) {
      expect(stagingEnv(k)).toBe('staging');
      expect(stagingUrl(k)).toBe('https://4u3d-staging.your-account.workers.dev');
      expect(siteTarget(['--site', k])).toEqual([D1_STAGING_NAME, '--remote', '--env', 'staging']);
    }
    expect(stagingEnv('tryout-x1')).toBe('tryout-x1-staging');
    expect([D1_PROD_NAME, D1_STAGING_NAME]).toEqual(['3d4u', '3d4u-staging']);
  });

  it('a Stripe event that still says site_key 3d4u reaches 4U3D’s ledger row', () => {
    const ledger = new Map([['4u3d', { ...blankSite('4u3d'), stripeSubscriptionId: 'sub_1' }]]);
    const at = new Date(1_800_000_000 * 1000).toISOString();
    const evt = { id: 'evt_1', type: 'invoice.payment_failed', created: 1_800_000_000, data: { object: { id: 'in_1', subscription: 'sub_1', metadata: { site_key: '3d4u' } } } };
    expect(toBillingEvent(evt, ledger)).toEqual({ kind: 'apply', key: '4u3d', event: { type: 'payment_failed', at }, at, ordered: true });
  });

  it('PUBLISH_LOGIN_SITES under the old key, and a service binding under the old name', () => {
    const env = { PUBLISH_LOGIN_SITES: '{"3d4u":"https://4u3d-staging.your-account.workers.dev"}' };
    const s = loginSiteBases(env).find((x) => x.key === '4u3d')!;
    expect(s).toMatchObject({ base: 'https://4u3d-staging.your-account.workers.dev', overridden: true });
    // The current key wins when both are given.
    const both = { PUBLISH_LOGIN_SITES: '{"3d4u":"https://old.example","4u3d":"https://4u3d-staging.your-account.workers.dev"}' };
    expect(loginSiteBases(both).find((x) => x.key === '4u3d')!.base).toBe('https://4u3d-staging.your-account.workers.dev');
    const binding = { fetch: async () => new Response('') } as unknown as typeof fetch & { fetch: typeof fetch };
    expect(loginSites({ SITE_3D4U: binding }).find((x) => x.key === '4u3d')!.binding).toBe(binding);
  });
});

// ---- Migration 0137 ------------------------------------------------------------------------------------------------

const MIGRATIONS = path.join(process.cwd(), 'migrations');
const RENAME = '0137_rename_4u3d_site_key.sql';
const files = readdirSync(MIGRATIONS).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
const apply = (db: DatabaseSync, f: string) => db.exec(readFileSync(path.join(MIGRATIONS, f), 'utf8'));
const before = () => {
  const db = openMemoryDb();
  // As on D1, which enforces foreign keys.
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of files) if (f < RENAME) apply(db, f);
  return db;
};

type Col = { name: string; type: string; notnull: number; dflt_value: unknown; pk: number };
/** Every table with a column naming a site by key (`site_key` or `site`), and that column. */
function keyTables(db: DatabaseSync): { table: string; col: string; cols: Col[] }[] {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[];
  return tables.flatMap(({ name }) => {
    const cols = db.prepare(`PRAGMA table_info("${name}")`).all() as Col[];
    const col = cols.find((c) => c.name === 'site_key' || c.name === 'site');
    return col ? [{ table: name, col: col.name, cols }] : [];
  });
}

/** Values allowed by each table's CHECK constraints. */
const FIXED: Record<string, Record<string, unknown>> = {
  makers: { kind: 'hosted', status: 'listed' },
  hosted_sites: { status: 'customer' },
  site_requests: { status: 'new' },
  billing_addons: { state: 'on' },
  marketing_minutes: { part: 'site' },
};

/** One row naming `key`, every other required column filled; `tag` makes unique columns unique. */
function insert(db: DatabaseSync, t: { table: string; col: string; cols: Col[] }, key: string, tag: string) {
  const vals: Record<string, unknown> = { [t.col]: key };
  for (const c of t.cols) {
    if (c.name in vals || (c.pk && /INT/i.test(c.type) && t.cols.filter((x) => x.pk).length === 1)) continue;
    const fixed = FIXED[t.table]?.[c.name];
    if (fixed !== undefined) vals[c.name] = fixed;
    else if (c.notnull && c.dflt_value === null) vals[c.name] = /INT|REAL|NUM/i.test(c.type) ? 1 : `${c.name}-${tag}`;
    else if (c.pk || /^(nonce|slug|hostname|mail_domain|property|month|period|addon|task|day|owner_email)$/.test(c.name)) vals[c.name] = `${c.name}-${tag}`;
  }
  const names = Object.keys(vals);
  db.prepare(`INSERT INTO "${t.table}" (${names.map((n) => `"${n}"`).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...names.map((n) => vals[n]));
}

const count = (db: DatabaseSync, t: { table: string; col: string }, key: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM "${t.table}" WHERE "${t.col}" = ?`).all(key)[0] as { n: number }).n;

describe.skipIf(!files.includes(RENAME))('migration 0137: rows that name the site move to 4u3d', () => {
  it('applies after editor migration 0138, as on the current staging database', () => {
    const db = before();
    apply(db, '0138_editor_revisions.sql');
    apply(db, RENAME);
    expect(db.prepare("SELECT site_key FROM hosted_sites WHERE site_key IN ('3d4u', '4u3d')").all()).toEqual([{ site_key: '4u3d' }]);
    expect(db.prepare("SELECT name FROM pragma_table_info('site_pages') WHERE name = 'edit_revision'").all()).toEqual([{ name: 'edit_revision' }]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'site_pages_edit_revision_update'").all()).toEqual([{ name: 'site_pages_edit_revision_update' }]);
  });

  it('covers every table that names a site by key', () => {
    const sql = readFileSync(path.join(MIGRATIONS, RENAME), 'utf8');
    const tables = keyTables(before());
    expect(tables.length).toBeGreaterThan(15);
    for (const t of tables) expect(sql, t.table).toMatch(new RegExp(`UPDATE (OR IGNORE )?${t.table} SET ${t.col} = '4u3d' WHERE ${t.col} = '3d4u';`));
    // No foreign key points at a column it renames.
    const db = before();
    expect(db.prepare('PRAGMA foreign_keys').all()).toEqual([{ foreign_keys: 1 }]);
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]) {
      for (const fk of db.prepare(`PRAGMA foreign_key_list("${name}")`).all() as { table: string; to: string }[]) {
        expect(tables.some((t) => t.table === fk.table && t.col === fk.to), `${name} → ${fk.table}.${fk.to}`).toBe(false);
      }
    }
  });

  it('moves a 3d4u row in every table, keeping what it holds, and leaves other sites alone', () => {
    const db = before();
    const tables = keyTables(db);
    // 0063's seed row for 4U3D is already there; every other table gets one now, plus another site's row.
    for (const t of tables) {
      if (t.table !== 'hosted_sites') insert(db, t, '3d4u', 'old');
      insert(db, t, 'example', 'other');
    }
    apply(db, RENAME);
    for (const t of tables) {
      expect(count(db, t, '3d4u'), t.table).toBe(0);
      expect(count(db, t, '4u3d'), t.table).toBe(1);
      expect(count(db, t, 'example'), t.table).toBe(1);
    }
    expect(db.prepare("SELECT client, status, plan, setup_paid FROM hosted_sites WHERE site_key = '4u3d'").all()).toEqual([
      { client: '4U3D (the owner)', status: 'customer', plan: 'shop', setup_paid: 1 },
    ]);
    expect(db.prepare("SELECT status FROM makers WHERE site_key = '4u3d'").all()).toEqual([{ status: 'listed' }]);
  });

  it('rejects legacy inserts and key updates in all 21 keyed tables', () => {
    const db = before();
    const tables = keyTables(db);
    expect(tables).toHaveLength(21);
    apply(db, RENAME);
    for (const t of tables) {
      const error = `0137: legacy 3d4u key rejected in ${t.table}`;
      expect(() => insert(db, t, '3d4u', 'late'), t.table).toThrow(error);
      insert(db, t, 'example', 'other');
      expect(() => db.exec(`UPDATE OR IGNORE "${t.table}" SET "${t.col}" = '3d4u' WHERE "${t.col}" = 'example'`), t.table).toThrow(error);
      expect(count(db, t, '3d4u'), t.table).toBe(0);
      expect(count(db, t, 'example'), t.table).toBe(1);
    }
  });

  it('preserves recorded events and rejects a late pre-A acknowledgement after a zero-row update', () => {
    const db = before();
    db.exec(`
      INSERT INTO billing_events (event_id, received_at) VALUES ('evt_prior', '2026-12-21 10:00:00');
      INSERT OR IGNORE INTO hosted_sites (site_key) VALUES ('3d4u');
    `);
    apply(db, RENAME);
    expect(db.prepare("UPDATE hosted_sites SET billing = 'past_due' WHERE site_key = '3d4u'").run().changes).toBe(0);
    expect(() => db.exec("INSERT OR IGNORE INTO billing_events (event_id) VALUES ('evt_late')"))
      .toThrow('0137: billing event requires compatibility release');
    expect(db.prepare('SELECT * FROM billing_events').all()).toEqual([
      { event_id: 'evt_prior', received_at: '2026-12-21 10:00:00' },
    ]);
    expect(db.prepare("SELECT site_key, billing FROM hosted_sites WHERE site_key IN ('3d4u', '4u3d')").all()).toEqual([
      { site_key: '4u3d', billing: '' },
    ]);
  });

  it('does not roll back a new-key billing update when a late legacy acknowledgement fails', () => {
    const db = before();
    apply(db, RENAME);
    // These are the pre-A webhook's separate autocommitted insert, update and acknowledgement statements.
    db.prepare('INSERT OR IGNORE INTO hosted_sites (site_key) VALUES (?)').run('4u3d');
    db.prepare('UPDATE hosted_sites SET billing = ? WHERE site_key = ?').run('past_due', '4u3d');
    expect(() => db.prepare('INSERT OR IGNORE INTO billing_events (event_id) VALUES (?)').run('evt_late_new_key'))
      .toThrow('0137: billing event requires compatibility release');
    expect(db.prepare("SELECT billing FROM hosted_sites WHERE site_key = '4u3d'").all()).toEqual([{ billing: 'past_due' }]);
    expect(db.prepare("SELECT event_id FROM billing_events WHERE event_id = 'evt_late_new_key'").all()).toEqual([]);
  });

  it('a legacy owner update already past its insert can succeed without changing a row', () => {
    const db = before();
    db.prepare('INSERT OR IGNORE INTO hosted_sites (site_key) VALUES (?)').run('3d4u');
    apply(db, RENAME);
    const result = db.prepare('UPDATE hosted_sites SET client = ? WHERE site_key = ?').run('Unsaved change', '3d4u');
    expect(result.changes).toBe(0);
    expect(db.prepare("SELECT client FROM hosted_sites WHERE site_key = '4u3d'").all()).toEqual([{ client: '4U3D (the owner)' }]);
  });

  it.each([true, false])('checks the real migration marker and ledger when a 4U3D row existed: %s', (hadRow) => {
    const db = before();
    if (!hadRow) db.exec("DELETE FROM hosted_sites WHERE site_key = '3d4u'");
    for (const name of files.filter((name) => name >= RENAME)) apply(db, name);
    const check = () => databaseProblem(queryArgs('local', 'production'), {
      local: files,
      run: (args: string[]) => JSON.stringify([{ success: true, results: args[args.indexOf('--command') + 1].includes('d1_migrations')
        ? files.map((name) => ({ name }))
        : db.prepare(args[args.indexOf('--command') + 1]).all() }]),
    });
    expect(db.prepare('SELECT * FROM site_key_4u3d_migrated').all()).toEqual([{ applied: 1, had_row: Number(hadRow) }]);
    expect(check()).toBeNull();
    db.exec("DELETE FROM hosted_sites WHERE site_key = '4u3d'");
    expect(check()).toBe(hadRow ? `${RENAME}: missing 4u3d row in hosted_sites` : null);
  });

  it.each(['hosted_sites', 'market_refreshes'])('rolls back a conflicting %s migration with both rows intact', (table) => {
    const db = before();
    db.exec("UPDATE hosted_sites SET notes = 'keep these notes', stripe_subscription_id = 'sub_keep' WHERE site_key = '3d4u'");
    const keys = keyTables(db).find((t) => t.table === table)!;
    if (table !== 'hosted_sites') insert(db, keys, '3d4u', 'old');
    insert(db, keys, '4u3d', 'new');
    const snapshot = keyTables(db).map(({table}) => db.prepare(`SELECT * FROM "${table}"`).all());
    // D1 applies a migration as one transaction.
    db.exec('BEGIN');
    try {
      expect(() => apply(db, RENAME)).toThrow(`UNIQUE constraint failed: ${table}.site_key`);
    } finally {
      db.exec('ROLLBACK');
    }
    expect(keyTables(db).map(({table}) => db.prepare(`SELECT * FROM "${table}"`).all())).toEqual(snapshot);
    expect(db.prepare("SELECT notes, stripe_subscription_id FROM hosted_sites WHERE site_key = '3d4u'").all()).toEqual([
      { notes: 'keep these notes', stripe_subscription_id: 'sub_keep' },
    ]);
    expect(count(db, keys, '4u3d')).toBe(1);
    expect(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'site_key_4u3d_migrated'").all()).toEqual([]);
  });

  it('preserves non-conflicting rows under both aliases', () => {
    const db = before();
    const minutes = keyTables(db).find((t) => t.table === 'marketing_minutes')!;
    insert(db, minutes, '3d4u', 'old');
    insert(db, minutes, '4u3d', 'new');
    apply(db, RENAME);
    expect(count(db, minutes, '4u3d')).toBe(2);
    expect(count(db, minutes, '3d4u')).toBe(0);
  });

  it('keeps the same site mail, nonce quota, report claim and maker slug across the move', async () => {
    const db = before();
    const conn = d1(db);
    const domain = 'maker.example.com';
    const month = '2026-12';
    const now = new Date('2026-12-21T12:00:00Z');
    const seconds = now.getTime() / 1000;
    const card = { name: '4U3D', craft: 'other' as const, town: 'Town', blurb: '', portrait: '', toolsNote: '', shopUrl: `https://${domain}`, pieces: [] };

    expect(await saveMailDomain(conn, '4u3d', domain, domain)).toBeNull();
    for (let i = 0; i < PER_HOUR; i++) expect(await claimMailNonce(conn, '4u3d', `nonce-${i}`, seconds)).toBe('ok');
    expect(await claimReport(conn, '4u3d', month)).toBe(true);
    await storeCard(conn, '4u3d', card, now);

    apply(db, RENAME);

    expect(await setMoveOk(conn, OLD, true, now)).toBeNull();
    expect((await readMail(conn)).get('4u3d')).toMatchObject({ mailDomain: domain, moveOkAt: now.toISOString() });
    expect(await claimMailNonce(conn, OLD, 'nonce-0', seconds)).toBe('replay');
    expect(await claimMailNonce(conn, OLD, 'one-too-many', seconds)).toBe('limited');
    expect(await claimReport(conn, OLD, month)).toBe(false);
    await finishReport(conn, OLD, month, null);
    expect((await reportRecord(conn, '4u3d', month)).sentAt).toBeTruthy();
    await storeCard(conn, OLD, { ...card, name: '4U3D Studio' }, now);
    expect(db.prepare("SELECT slug, site_key, name FROM makers WHERE site_key IN ('3d4u', '4u3d')").all()).toEqual([
      { slug: OLD, site_key: '4u3d', name: '4U3D Studio' },
    ]);
  });

  it('runs twice without harm, and a fresh database has 4U3D under its new key', () => {
    const db = openMemoryDb();
    for (const f of files) apply(db, f);
    const snapshot = JSON.stringify(db.prepare('SELECT * FROM hosted_sites ORDER BY site_key').all());
    apply(db, RENAME);
    expect(JSON.stringify(db.prepare('SELECT * FROM hosted_sites ORDER BY site_key').all())).toBe(snapshot);
    expect(db.prepare("SELECT site_key, status FROM hosted_sites WHERE site_key IN ('3d4u', '4u3d')").all()).toEqual([{ site_key: '4u3d', status: 'customer' }]);
  });
});

describe('a ledger not yet migrated', () => {
  it('reads a 3d4u row as 4U3D, and never offers it as a provisioned site', async () => {
    const db = openMemoryDb();
    for (const f of files) if (f < RENAME) apply(db, f);
    const ledger = await readLedger(d1(db));
    expect(ledger.get('4u3d')).toMatchObject({ key: '4u3d', status: 'customer' });
    expect(ledger.has('3d4u')).toBe(false);
    expect((await readProvisioned(d1(db))).map((p) => p.key)).not.toContain('3d4u');
    // A mixed ledger must make the webhook retry rather than mark an event seen.
    db.exec("INSERT INTO hosted_sites (site_key, client, status) VALUES ('4u3d', 'new row', 'preview')");
    await expect(readLedgerStrict(d1(db))).rejects.toThrow('Conflicting hosted_sites keys');
  });
});

it('shares carts and What’s New with already-open tabs and rollback', () => {
  expect(STORAGE_KEY).toBe('3d4u_cart_v1');
  expect(SEEN_KEY).toBe('3d4u.admin.whatsNew.seen');
  expect(readFileSync('lib/cart.tsx', 'utf8')).toContain('localStorage.setItem(STORAGE_KEY,');
  expect(readFileSync('components/WhatsNewDot.tsx', 'utf8')).toContain('localStorage.setItem(SEEN_KEY,');
});

it.each([undefined, 'home'])('recovers pre-rename editor drafts for %s', async (page) => {
  const disk = new Map<string, string>();
  const storage = {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => void disk.set(key, value),
    removeItem: (key: string) => void disk.delete(key),
  };
  const before = Buffer.from(hex(SECRET, JSON.stringify(['product-recovery:v1', OLD, '7', 'maker@example.com'])), 'hex').toString('base64');
  await (await productRecovery(before, storage, page)).write('unsynced edits');
  const after = await recoveryKey(SECRET, '4u3d', '7', 'maker@example.com');
  expect(after).toBe(before);
  expect(await (await productRecovery(after!, storage, page)).read()).toBe('unsynced edits');
  expect(disk.size).toBe(1);
});

it('sends byte-equivalent Stripe forms and idempotency keys across the rename', async () => {
  const now = new Date('2026-12-21T12:00:00Z');
  async function calls(siteKey: string) {
    const sent: { url: string; idempotency: string | null; body: string }[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      sent.push({ url: String(url), idempotency: new Headers(init?.headers).get('idempotency-key'), body: String(init?.body) });
      return Response.json({ id: 'test_id', url: 'https://checkout.stripe.com/test', hosted_invoice_url: 'https://invoice.stripe.com/test' });
    };
    const opts = { key: 'sk_test_fixture', now, fetchImpl };
    const common = { siteKey, customerId: 'cus_test', siteName: '4U3D' };
    await ensureCustomer(opts, { siteKey, name: common.siteName, email: 'maker@example.com', existingId: '' });
    await createSetupInvoice(opts, { ...common, amountCents: 5000 });
    await createSubscriptionLink(opts, { ...common, plan: 'shop', interval: 'month', returnUrl: 'https://publish.example/pricing' });
    await addSubscriptionItem(opts, { siteKey, subscriptionId: 'sub_test', addOn: 'seo', interval: 'month', attempt: 'retry' });
    return sent;
  }
  const old = await calls(OLD);
  expect(old).toHaveLength(6);
  expect(old[0].idempotency).toBe('customer:3d4u:maker@example.com');
  expect(old[4].idempotency).toMatch(/^checkout:3d4u:/);
  expect(new URLSearchParams(old[4].body).get('client_reference_id')).toBe(OLD);
  expect(await calls('4u3d')).toEqual(old);
});

it('sends mail records in the format both versions of the board accept', async () => {
  const domain = 'maker.example.com';
  const result = await sendMailRecords(['4u3d', '--domain', domain, '--master-file', 'unused', '--sign-only'],
    JSON.stringify([{ type: 'MX', name: domain, value: '10 smtp.example.com' }]), undefined, () => MASTER);
  expect(result.code).toBe(0);
  const { url, headers, body } = JSON.parse(result.out);
  expect(JSON.parse(body).site).toBe(OLD);
  // The older board used the literal wire site in both the key and signature message.
  const mailKey = hex(MASTER, labelled('mail-records', OLD));
  const message = ['publiSH mail-records request', 'POST', new URL(url).pathname, OLD, domain,
    headers[MAIL_HEADERS.ts], headers[MAIL_HEADERS.nonce], createHash('sha256').update(body).digest('hex')].join('\n');
  expect(headers[MAIL_HEADERS.sig]).toBe(hex(mailKey, message));
  const req = new Request(url, { method: 'POST', headers, body });
  expect((await checkMailRecords(req, MASTER, '4u3d', domain, body)).ok).toBe(true);
});

it('normalizes site fields at every owner form ingress', () => {
  const root = 'app/api/publish/owner';
  for (const route of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    const lines = readFileSync(`${root}/${route.name}/route.ts`, 'utf8').split('\n');
    for (const line of lines.filter((line) => line.includes(".get('site')"))) {
      expect(line, route.name).toContain('resolveSiteKey(');
    }
  }
});
