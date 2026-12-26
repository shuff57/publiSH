// The Email newsletters add-on goes on sale (owner, 2026-12-13): what the real flag (lib/hosting-plans.ts ADD_ON_READY,
// NOT mocked here) unlocks, on made-up sites. The other tests switch the flag both ways; these read it as shipped.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
// Registers the made-up sites (testclub, …).
import './helpers/test-sites';

let sqlite: DatabaseSync;
const sending = vi.hoisted(() => ({ sender: null as null | object }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
// Only the sender is faked (a real one needs the client's domain); the for-sale flag is the real one.
vi.mock('@/lib/campaign-sender', async (orig) => ({ ...(await orig<typeof import('@/lib/campaign-sender')>()), campaignSender: () => sending.sender }));

const plans = await import('@/lib/hosting-plans');
const ab = await import('@/lib/billing-addons');
const kinds = await import('@/lib/privacy-kinds');
const sd = await import('@/lib/site-details');
const { PrivacyBody, loadPrivacyData } = await import('@/components/policies/PrivacyBody');
const { getSitePolicy } = await import('@/lib/privacy-policy');
const { default: MarketingBoard } = await import('@/components/owner/MarketingBoard');
const { setSiteKey } = await import('@/lib/site');

const db = () => d1(sqlite);

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testclub');
  process.env.AUTH_SECRET = 'test-auth-secret-'.padEnd(48, 'x');
  sending.sender = null;
  await sd.saveSiteDetails(db(), { mailingAddress: '12 Main St, Chico, CA 95926' });
  await sd.loadSiteDetails(db(), true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  setSiteKey(undefined);
  delete process.env.AUTH_SECRET;
});

describe('Email newsletters is for sale', () => {
  it('the flag is on; the own mail server and haSHtag stay off (SEO tracking: __tests__/seo-on-sale.test.tsx)', () => {
    expect(plans.ADD_ON_READY).toEqual({ google: true, hashtag: false, newsletters: true, mail: false, seo: true });
  });

  it('billing: a paying client with it ticked is billed for it, at its monthly price', () => {
    expect(ab.BILLED_ADDONS).toContain('newsletters');
    const paying = { status: 'customer', billing: 'active', stripeSubscriptionId: 'sub_madeup' } as never;
    // Ticked with add-ons not for sale yet: only newsletters is wanted.
    expect(ab.wantedAddons(paying, ['newsletters', 'mail', 'hashtag'])).toEqual(['newsletters']);
    // A trial: nothing billed yet.
    expect(ab.wantedAddons({ status: 'trial', billing: null, stripeSubscriptionId: null } as never, ['newsletters'])).toEqual([]);
    expect(plans.addOnPrice('newsletters', 'month')).toBe(plans.ADD_ONS.newsletters.monthly);
  });

  it('the owner board: the tick can be switched on, with its price; the budget and the cap card show', () => {
    const base = { url: 'https://c.example', reportEmail: '', editorEmail: '', notes: '', hashtag: false, ownMail: false, seo: false, seoCompetitor: '', seoLatest: null, sentAt: null, error: null, reportOn: true, stage: 'preview' as const, live: false, report: null, minutes: [] };
    const html = renderToStaticMarkup(
      <MarketingBoard
        owner={{ email: 'o@example.com', name: 'O' } as never}
        lastMonth="2026-11"
        today="2026-12-13"
        rateCents={3500}
        reportsOff
        cards={[
          { ...base, key: 'testcandles', name: 'Candles', newsletters: true, mailCap: null, mailShare: { cap: 200, hour: 25, day: 100 } },
          { ...base, key: 'testdiner', name: 'Diner', newsletters: false, mailCap: null, mailShare: null },
        ]}
      />
    );
    expect(html).toMatch(/<input type="checkbox" name="newsletters" checked=""\/> Email newsletters <span[^>]*>· \$3 a month/);
    expect(html).toMatch(/<input type="checkbox" name="newsletters"\/> Email newsletters <span[^>]*>· \$3 a month/);
    expect(html).not.toMatch(/Email newsletters <span[^>]*>· coming soon/);
    // The shared budget, week 1 until the owner sets another, with the warm-up.
    expect(html).toContain('id="mk-budget"');
    expect(html).toMatch(/name="budget"[^>]*value="25"/);
    expect(html).toMatch(/name="day"[^>]*value="100"/);
    // The cap card only for the client with it on.
    expect(html).toContain('id="mk-cap-testcandles"');
    expect(html).not.toContain('id="mk-cap-testdiner"');
  });

  it('the privacy policy names our mail server and says there is no tracking once a sender is set up; not before', async () => {
    sqlite.prepare(`INSERT INTO newsletter_subscribers (email, confirmed_at) VALUES (?, datetime('now', '-200 days'))`).run('a@x.example');
    const page = async () => renderToStaticMarkup(PrivacyBody(await loadPrivacyData(db(), await getSitePolicy(db()), null)));
    // No sender yet: the generic line.
    expect(await page()).toContain('<strong>An email service</strong>');
    sending.sender = { send: async () => ({ ok: true }) };
    vi.stubEnv('MAIL_JMAP_URL', 'https://smtp.lefthanddev.com/jmap/');
    vi.stubEnv('MAIL_SEND_TOKEN', 't'.repeat(24));
    vi.stubEnv('MAIL_FROM', 'news@news.testclub.example');
    const html = await page();
    expect(html).toContain(`<strong>${kinds.OWN_MAIL_SERVER}</strong>: only if you join our email list, and only to send you those emails.`);
    expect(html).toContain('no tracking');
    expect(html).not.toContain('<strong>An email service</strong>');
  });
});
