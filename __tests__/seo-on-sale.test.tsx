// The SEO tracking add-on goes on sale (owner, 2026-12-13): what the real flag (lib/hosting-plans.ts ADD_ON_READY, NOT
// mocked or switched here) unlocks, on made-up sites. The other SEO tests switch the flag both ways; these read it as
// shipped. Every site, domain and key here is made up.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

const plans = await import('@/lib/hosting-plans');
const ab = await import('@/lib/billing-addons');
const mk = await import('@/lib/marketing');
const boxes = await import('@/lib/seo-phrase-boxes');
const sp = await import('@/lib/site-profile');
const owner = await import('@/lib/publish-owner');
const { setSiteKey } = await import('@/lib/site');
const ownerRoute = await import('@/app/api/publish/owner/marketing/route');
const { default: MarketingBoard } = await import('@/components/owner/MarketingBoard');

const KEY = 'tryout-s1';
const OTHER = 'tryout-s2';
const BOARD = 'https://publish.lefthanddev.com';
const SESSION = 's'.repeat(48);
const db = () => d1(sqlite);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  for (const k of [KEY, OTHER]) sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES (?, 'Tryout Studio', 'preview')").run(k);
});
afterEach(() => {
  vi.unstubAllEnvs();
  setSiteKey(undefined);
});

describe('SEO tracking is for sale', () => {
  it('the flag is on; haSHtag and the own mail server stay off', () => {
    expect(plans.ADD_ON_READY).toEqual({ google: true, hashtag: false, newsletters: true, mail: false, seo: true });
  });

  it('billing: a paying client with it ticked is billed for it, at $5 a month (yearly: the year’s price); a trial is not', () => {
    expect(ab.BILLED_ADDONS).toContain('seo');
    const paying = { status: 'customer', billing: 'active', stripeSubscriptionId: 'sub_madeup' } as never;
    expect(ab.wantedAddons(paying, ['seo'])).toEqual(['seo']);
    expect(ab.wantedAddons(paying, ['seo', 'newsletters', 'mail', 'hashtag'])).toEqual(['newsletters', 'seo']);
    expect(ab.wantedAddons({ status: 'trial', billing: null, stripeSubscriptionId: null } as never, ['seo'])).toEqual([]);
    expect(ab.wantedAddons({ status: 'paused', billing: 'past_due', stripeSubscriptionId: 'sub_madeup' } as never, ['seo'])).toEqual([]);
    expect(plans.addOnPrice('seo', 'month')).toBe(5);
    expect(plans.addOnPrice('seo', 'year')).toBe(5 * plans.YEARLY_MONTHS);
    expect(mk.ADDON_MONTHLY.seo).toBe(500);
  });

  it('the owner board: the tick can be switched on, with its price', () => {
    const base = { url: 'https://c.example', reportEmail: '', editorEmail: '', notes: '', hashtag: false, newsletters: false, ownMail: false, seoCompetitor: '', seoLatest: null, sentAt: null, error: null, reportOn: true, stage: 'preview' as const, live: false, report: null, minutes: [], mailCap: null, mailShare: null };
    const html = renderToStaticMarkup(
      <MarketingBoard
        owner={{ email: 'o@example.com', name: 'O' } as never}
        lastMonth="2026-11"
        today="2026-12-13"
        rateCents={3500}
        reportsOff
        cards={[
          { ...base, key: 'testcandles', name: 'Candles', seo: true },
          { ...base, key: 'testdiner', name: 'Diner', seo: false },
        ]}
      />
    );
    expect(html).toMatch(/<input type="checkbox" name="seo" checked=""\/> SEO tracking <span[^>]*>· \$5 a month/);
    expect(html).toMatch(/<input type="checkbox" name="seo"\/> SEO tracking <span[^>]*>· \$5 a month/);
    expect(html).not.toMatch(/SEO tracking <span[^>]*>· coming soon/);
  });

  it('the board saves the tick, and it reaches that site’s signed flags only', async () => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    const cookie = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
    const post = (body: Record<string, string>) =>
      ownerRoute.POST(new Request(`${BOARD}/api/publish/owner/marketing`, { method: 'POST', headers: { origin: BOARD, 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams(body) }));
    expect((await post({ action: 'addons', site: KEY, seo: 'on' })).headers.get('location')).toContain('did=addons');
    expect((await mk.clientOf(db(), KEY)).seo).toBe(true);
    expect((await mk.marketingFlagsFor(db(), KEY)).addons).toContain('seo');
    expect((await mk.marketingFlagsFor(db(), OTHER)).addons).not.toContain('seo');
    await post({ action: 'addons', site: KEY });
    expect((await mk.clientOf(db(), KEY)).seo).toBe(false);
  });

  it('the client’s site: 10 phrase boxes and the Report’s SEO month with the add-on on; 3 and none without', async () => {
    const on = async () => ({ addons: ['seo'] });
    const off = async () => ({ addons: [] as string[] });
    expect(await boxes.phraseBoxes(on)).toBe(sp.PHRASES_MAX_SEO);
    expect(await boxes.phraseBoxes(off)).toBe(sp.PHRASES_MAX);
    expect(await boxes.seoTrackingOn(on)).toBe(true);
    expect(await boxes.seoTrackingOn(off)).toBe(false);
    // publiSH not answering: never more boxes, never the SEO part.
    const down = async () => {
      throw new Error('publiSH did not answer');
    };
    expect(await boxes.phraseBoxes(down)).toBe(sp.PHRASES_MAX);
    expect(await boxes.seoTrackingOn(down)).toBe(false);
  });
});
