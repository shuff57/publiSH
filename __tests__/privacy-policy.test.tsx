// Privacy policies by kind of business (lib/privacy-kinds.ts): the platform owner writes them, every
// hosted site gets the one for the kind of its Home template, with the parts it really has. publiSH's
// own site has its own policy.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const { default: PrivacyPage } = await import('@/app/privacy/page');
const { POST: publish } = await import('@/app/api/admin/pages/[key]/route');
const { PUT: schedule } = await import('@/app/api/admin/pages/[key]/schedule/route');
const { getSitePolicy, setSitePolicyKind } = await import('@/lib/privacy-policy');
const { POLICY_WORDING, MAKER_WORDING, BUSINESS_KINDS, policyUpdated } = await import('@/lib/privacy-kinds');
const { setSiteKey } = await import('@/lib/site');
const { validateDoc } = await import('@/lib/builder/validate');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { TEMPLATES, templateDoc } = await import('@/components/site-sections/templates');
const { DESIGNED } = await import('@/components/site-sections/templates-designed');
const { showcaseAllows } = await import('@/lib/showcase');
const { OWNER_SESSION_SEC } = await import('@/lib/publish-owner');
const { SITES } = await import('@/lib/sites');

const db = () => d1(sqlite);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  delete process.env.AUTH_GOOGLE_ID;
  delete process.env.AUTH_GOOGLE_SECRET;
  delete process.env.AUTH_LHD_ID;
  delete process.env.AUTH_LHD_SECRET;
  setSiteKey('4u3d');
});
afterEach(() => {
  setSiteKey(undefined);
  vi.unstubAllEnvs();
});

/** The page as a reader sees it: one line per heading, paragraph and list item. */
function text(el: ReactElement): string {
  return renderToStaticMarkup(el)
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<\/(p|li|h1|h2)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&rsquo;|&#x27;/g, (m) => (m === '&rsquo;' ? '’' : "'"))
    .replace(/&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

async function sitePolicy(): Promise<string> {
  const el = (await PrivacyPage({})) as ReactElement<{ children: ReactElement }>;
  return text(el.props.children);
}

/** LeftHandDev sign-in is on where its two secrets are set (the login page's own check); 4U3D's production Worker has them. */
const lhdOn = () => {
  vi.stubEnv('AUTH_LHD_ID', 'id');
  vi.stubEnv('AUTH_LHD_SECRET', 'secret');
};
const googleOn = () => {
  vi.stubEnv('AUTH_GOOGLE_ID', 'id');
  vi.stubEnv('AUTH_GOOGLE_SECRET', 'secret');
};

describe("4U3D's policy", () => {
  // The saved copy is the page as the owner approved it (2026-12-09: both sign-ins, no end date), as 4U3D
  // runs: LeftHandDev on, no Google. A change to the page is a change to this file, reviewed as a diff.
  it('reads exactly as its saved copy (LeftHandDev sign-in on, no Google)', async () => {
    lhdOn();
    expect(await sitePolicy()).toBe(readFileSync(path.join(process.cwd(), '__tests__/fixtures/privacy-4u3d.txt'), 'utf8'));
  });

  it('names Google sign-in when the site has it', async () => {
    lhdOn();
    googleOn();
    const t = await sitePolicy();
    expect(t).toContain('and if you sign in with Google, your Google account email and the link to that Google account.');
    expect(t).toContain('Google: Google tells us your email address');
    expect(t).toContain('Google: optional sign-in only.');
    expect(t).toContain('password you set here, Google sign-in link, phone number');
    expect(t).toContain('LeftHandDev, __Secure-authjs.pkce.code_verifier, __Secure-authjs.state and __Secure-authjs.nonce; for Google, __Secure-authjs.pkce.code_verifier.');
    expect(t).toContain('While you are being sent to LeftHandDev or Google and back');
    expect(t).toContain('If you sign in again later with LeftHandDev or Google, we make a new, empty account.');
  });
});

// Both sign-ins stay, with no end date (owner, 2026-12-09): LeftHandDev first, and the old email and password,
// and Google where the site has it. The page says what each leaves with the site, and only for what the site
// really has (the login page's own checks).
describe('signing in', () => {
  it('LeftHandDev and email + password, no Google: says what each keeps, and that guests need no account', async () => {
    lhdOn();
    const t = await sitePolicy();
    expect(t).toContain('Signing in\n');
    expect(t).toContain('You never need an account to buy');
    expect(t).toContain('LeftHandDev: a separate service run by Left Hand Dev, our host');
    expect(t).toContain('We do not save the account id or the groups in our database.');
    expect(t).toContain('We never see your LeftHandDev password.');
    expect(t).toContain('Email and password: for accounts made the older way');
    expect(t).toContain('We keep a securely hashed password, never the password itself');
    expect(t).not.toMatch(/Google: Google tells us|Google sign-in link|if you sign in with Google/);
    // No end date and no grace date anywhere.
    expect(t).not.toMatch(/for now|for a little longer|until further notice|stop working|will end/i);
  });

  it('a site without LeftHandDev sign-in never says LeftHandDev, and still reads right', async () => {
    const t = await sitePolicy();
    expect(t).not.toMatch(/LeftHandDev/);
    expect(t).toContain('Signing in\n');
    expect(t).toContain('Email and password: for accounts made the older way');
    expect(t).toContain('name and email, kept in this site’s own database. If you set a password on this site, we also keep it as a securely hashed password.');
    expect(t).toContain('Left Hand Dev, our host: runs this site and the contact form service for us. Its staff can open');
    expect(t).not.toMatch(/sent to .* and back/);
    // The two sign-in cookies are set for every visitor, signed in or not, so this part never depends on a provider.
    expect(t).toContain('whether or not you ever sign in: __Host-authjs.csrf-token');
  });

  it('the cookie line is the one seen in a real browser: two session cookies for a visitor who never signs in', async () => {
    lhdOn();
    const t = await sitePolicy();
    expect(t).not.toContain('They are not set if you never sign in');
    expect(t).toContain('sets two small cookies when you first open any page, whether or not you ever sign in: __Host-authjs.csrf-token (protects the sign-in forms) and __Secure-authjs.callback-url');
    expect(t).toContain('end when you close your browser');
    expect(t).toContain('__Secure-authjs.session-token keeps you signed in for up to 30 days after you last visit.');
  });

  it('every kind has the Signing in part, the staff line and deletion by hand', async () => {
    lhdOn();
    for (const k of BUSINESS_KINDS) {
      sqlite.exec('DELETE FROM site_policy');
      if (k !== 'shops') await setSitePolicyKind(db(), k);
      const t = await sitePolicy();
      expect(t, k).toContain('Signing in\n');
      expect(t, k).toContain('Its staff can open this site’s admin, and the data behind it, to build, run and support the site, so they can see its orders and customer records.');
      expect(t, k).toContain('we delete the record by hand in the same way, within the 45 days above.');
      expect(t, k).toContain('We keep your account until you delete it; we do not delete accounts that have not been used.');
      expect(t, k).toContain('If we learn that a record belongs to a child under 13, we will delete it.');
    }
  });

  it('the deletion-by-hand sentence names the site’s own support address', async () => {
    lhdOn();
    expect(await sitePolicy()).toContain('email 4u3d@lefthanddev.com: once we have checked the request comes from that address');
  });

  // Shared parts that changed: the sign-in wording (2026-12-09), and how long the abuse counters are kept (2026-12-12:
  // 25 hours, the longest rate-limit window plus an hour; lib/retention.ts RATE_LIMIT_PURGE_SECONDS).
  it('every kind’s wording is dated on or after the last change to a part every kind shares', () => {
    for (const k of BUSINESS_KINDS) expect(POLICY_WORDING[k].updated >= '2026-12-12', k).toBe(true);
    expect(MAKER_WORDING.updated >= '2026-12-12').toBe(true);
  });
});

describe('the wording follows the kind of business', () => {
  it('has wording for every kind, all dated', () => {
    for (const k of BUSINESS_KINDS) {
      expect(POLICY_WORDING[k].updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(POLICY_WORDING[k].howWeUse).toMatch(/prevent fraud, and meet tax and legal obligations\.$/);
    }
  });

  it('a food site reads as food and drink, with no maker or bespoke pieces', async () => {
    await setSitePolicyKind(db(), 'food', new Date('2026-12-20T10:00:00Z'));
    const t = await sitePolicy();
    expect(t).toContain('Questions and special orders: the form on our contact page');
    expect(t).toContain(POLICY_WORDING.food.howWeUse);
    // 4U3D keeps no copy of contact messages (owner, 2026-12-10), whatever its kind of business.
    expect(t).toContain('It does not keep a copy itself.');
    expect(t).not.toContain('is deleted after 90 days; the emailed copy');
    expect(t).not.toMatch(/maker|bespoke|piece/i);
    // It switched after the words were written, so it shows the day it switched.
    expect(t).toContain('Last updated December 20, 2026');
  });

  it('a shop on plain words (a candle shop) reads as a shop, with no maker, pieces or bespoke', async () => {
    setSiteKey('testcandles');
    const t = await sitePolicy();
    expect(t).toContain('what you ordered (the options and any personalized text you typed), your note with the order');
    expect(t).toContain(POLICY_WORDING.shops.howWeUse);
    expect(t).toContain('We keep order records (items, options, totals');
    expect(t).toContain('Orders and their items, totals');
    expect(t).not.toMatch(/maker|bespoke|piece/i);
    // December 12: the part on trying two versions of part of a page (lib/try-tests.ts) is on every site's policy.
    expect(t).toContain('Last updated December 12, 2026');
  });

  it('every kind keeps the parts every site has', async () => {
    for (const k of BUSINESS_KINDS) {
      sqlite.exec('DELETE FROM site_policy');
      if (k !== 'shops') await setSitePolicyKind(db(), k);
      const t = await sitePolicy();
      for (const part of ['Orders:', 'Payments:', 'Accounts (optional):', 'Reviews (the Guest Book):', 'Data requests:', 'Security records:', 'Stripe:', 'Left Hand Dev, our host', 'Deleting your account.', 'Signing in']) {
        expect(t, `${k}: ${part}`).toContain(part);
      }
    }
  });

  it('a site without a contact form or message copies leaves those parts out', async () => {
    setSiteKey('testclub');
    const t = await sitePolicy();
    expect(t).toContain('Left Hand Dev, our host: runs this site for us.');
    expect(t).not.toMatch(/contact form service|copies of your messages|form on|site’s copy of a message/);
    expect(t).toContain('email log entries for your address, and our private notes and labels about you');
    expect(t).toContain('we do not promise exact dates. We may keep short private notes and labels');
  });

  it('dates: the words’ own date, or the later day the site switched', () => {
    expect(policyUpdated(MAKER_WORDING, null)).toBe('December 12, 2026');
    expect(policyUpdated(POLICY_WORDING.shops, '2026-01-01T00:00:00Z')).toBe('December 12, 2026');
    expect(policyUpdated(POLICY_WORDING.events, '2027-02-03T09:00:00Z')).toBe('February 3, 2027');
  });
});

describe('templates switch the kind when Home is published', () => {
  const req = (doc: unknown) =>
    new Request('http://localhost/api/admin/pages/x', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ doc, revision: null }) });
  const ctx = (key: string) => ({ params: Promise.resolve({ key }) });

  it('every designed template carries its category; simple ones only where the kind is clear', () => {
    for (const t of DESIGNED) expect(templateDoc(t.key, 'Sample').policy, t.key).toBe(t.category);
    expect(templateDoc('shop', 'S').policy).toBe('shops');
    expect(templateDoc('studio', 'S').policy).toBe('services');
    expect(templateDoc('local', 'S').policy).toBeUndefined();
    expect(templateDoc('soon', 'S').policy).toBeUndefined();
    expect(TEMPLATES.length).toBeGreaterThan(0);
  });

  it('the validator keeps a kind only when the site checks it', () => {
    const doc = templateDoc('bakery', 'Sample');
    const opts = { strict: false, isImageUrl: () => true, kind: 'page' } as const;
    const kept = validateDoc(doc, SECTION_DEFS, { ...opts, policy: (p) => p === 'food' });
    expect(kept.ok && kept.value.policy).toBe('food');
    const dropped = validateDoc(doc, SECTION_DEFS, opts);
    expect(dropped.ok && dropped.value.policy).toBeUndefined();
    const bogus = validateDoc({ ...doc, policy: 'casino' }, SECTION_DEFS, { ...opts, policy: (p) => p === 'food' });
    expect(bogus.ok && bogus.value.policy).toBeUndefined();
  });

  it('publishing Home from a food template switches the policy; the published page keeps no kind', async () => {
    const res = await publish(req(templateDoc('bakery', '4U3D')), ctx('home'));
    expect(res.status).toBe(200);
    expect((await getSitePolicy(db())).kind).toBe('food');
    const row = sqlite.prepare("SELECT published FROM site_pages WHERE key = 'home'").all()[0] as { published: string };
    expect(JSON.parse(row.published).sections.length).toBeGreaterThan(0);
    expect(JSON.parse(row.published).policy).toBeUndefined();
  });

  it('the same template on another page changes nothing', async () => {
    const res = await publish(req(templateDoc('bakery', '4U3D')), ctx('maker'));
    expect(res.status).toBe(200);
    expect(await getSitePolicy(db())).toMatchObject({ kind: 'shops', switchedAt: null, pinned: false, lock: null });
  });

  it('publishing the kind the site already has keeps its date', async () => {
    expect(await setSitePolicyKind(db(), 'shops')).toBe(false);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM site_policy').all()[0]).toEqual({ n: 0 });
  });

  it('scheduling a Home template of another kind is refused; the same kind may be scheduled', async () => {
    const at = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const sched = (doc: unknown) =>
      schedule(new Request('http://localhost/api/admin/pages/home/schedule', { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ doc, at }) }), ctx('home'));
    const food = await sched({ ...templateDoc('shop', '4U3D'), policy: 'food' });
    expect(food.status).toBe(400);
    expect(JSON.stringify(await food.json())).toContain('policy pages');
    expect((await sched(templateDoc('shop', '4U3D'))).status).toBe(200);
    expect((await getSitePolicy(db())).kind).toBe('shops');
  });

  it("publiSH's own site never switches", async () => {
    setSiteKey('showcase');
    expect(await setSitePolicyKind(db(), 'food')).toBe(false);
  });
});

describe("publiSH's own policy", () => {
  it('has its own page, linked and reachable on the showcase Worker', async () => {
    expect(SITES.showcase.businessKind).toBe('platform');
    expect(showcaseAllows('/privacy')).toBe(true);
    expect(readFileSync(path.join(process.cwd(), 'components/showcase/PublishChrome.tsx'), 'utf8')).toContain('href="/privacy"');
    setSiteKey('showcase');
    const t = text((await PrivacyPage({})) as ReactElement);
    for (const part of ['publiSH is made and run by Left Hand Dev', 'Website requests:', 'Signing in:', 'Trying the editor:', 'Cloudflare Web Analytics', 'Sites we host', 'service provider', 'support@lefthanddev.com', '45 days']) {
      expect(t, part).toContain(part);
    }
    // None of a shop's parts: publiSH sells nothing on this site.
    expect(t).not.toMatch(/Stripe|Guest Book|Orders:|Deleted customer/);
    expect(t).toContain('checked by each site we host that uses this page');
    process.env.PASSWORD_LOGIN = 'off';
    try {
      expect(text((await PrivacyPage({})) as ReactElement)).not.toContain('password');
    } finally {
      delete process.env.PASSWORD_LOGIN;
    }
  });

  it('says no AI training, that AI crawlers are asked to stay away (not that they can’t), and that Ask AI keeps nothing', async () => {
    setSiteKey('showcase');
    const t = text((await PrivacyPage({})) as ReactElement);
    expect(t).toContain('We don’t train AI on the work of the businesses we host, and we don’t sell or license it to anyone for that.');
    // A per-site switch, on by default (2026-12-13); publiSH's makers pages always.
    expect(t).toContain('Every site we host asks known AI training crawlers to stay away in its robots.txt file, and turns away the ones that say who they are, unless the site’s owner switches that off.');
    expect(t).toContain('This site always does the same on its makers pages.');
    expect(t).not.toContain('Every site we host, and this one');
    expect(t).toContain('a scraper that hides what it is can still copy a public page');
    expect(t).toContain('Since December 11, 2026 we send it with a zero-data-retention setting: the provider uses it only for that answer, doesn’t keep what you sent and doesn’t train on it.');
    expect(t).toContain('Since December 11, 2026 it doesn’t keep what is sent or train on it.');
    expect(t).toContain('Our AI provider: only what is sent with Ask AI, in the sample editor or a site’s admin, to do that task.');
    expect(t).toContain('Last updated December 13, 2026');
  });

  it('lists DataForSEO under who we share it with: SEO tracking’s business details only (owner, 2026-12-13)', async () => {
    setSiteKey('showcase');
    const t = text((await PrivacyPage({})) as ReactElement);
    const share = t.slice(t.indexOf('Who we share it with'), t.indexOf('Retention'));
    expect(share).toContain('DataForSEO: for sites with SEO tracking, the site’s address, its search phrases and a competitor’s address, to check where they rank on Google. These are business details only: nothing about the site’s visitors or customers.');
    expect(t).toContain('Last updated December 13, 2026');
  });

  // Staff access is disclosed by role, with the cookie it uses and how long it lasts, all three together
  // (the page must not say "the sign-in cookie after 10 minutes" and then set another for 8 hours).
  it('says staff can open any hosted site’s admin, how they sign in and the 8-hour cookie, in all three places', async () => {
    setSiteKey('showcase');
    const t = text((await PrivacyPage({})) as ReactElement);
    expect(t).toContain('Our own staff can open the admin of any site we host, and the data behind it, to build, run and support it');
    expect(t).toContain('orders and customer records');
    expect(t).toContain('and a cookie holds that sign-in for up to 8 hours.');
    expect(t).toContain('Staff sign-in: a cookie holds our staff’s sign-in on the staff page for up to 8 hours. Visitors never get it.');
    expect(t).toContain('the sign-in cookie after 10 minutes, and our staff’s sign-in cookie after 8 hours.');
    // The hours match the owner session (lib/publish-owner.ts).
    expect(OWNER_SESSION_SEC).toBe(8 * 60 * 60);
    // The link goes to the staff page and names no person.
    expect(renderToStaticMarkup((await PrivacyPage({})) as ReactElement)).toContain('href="/admin"');
  });

  // The sweep (lib/card-purge.ts) keeps an unsaved folder a day after its last photo and runs once a day, so up to
  // about two; a public card photo is served with max-age=3600 (app/makers/photo).
  it('says unsaved card photos go within about two days, and a removed photo may show from a cache for an hour', async () => {
    setSiteKey('showcase');
    const t = text((await PrivacyPage({})) as ReactElement).replace(/\s+/g, ' ');
    expect(t).toContain('If you add photos but never save a card, they and your email are deleted within about two days.');
    expect(t).toContain('may still show from a browser’s cache for up to an hour after it is removed');
    expect(t).not.toContain('about a day later');
  });
});
