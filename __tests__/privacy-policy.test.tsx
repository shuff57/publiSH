// Privacy policies by kind of business (lib/privacy-kinds.ts): the platform owner writes them, every
// hosted site gets the one for the kind of its Home template, with the parts it really has. publiSH's
// own site has its own policy.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const { default: PrivacyPage } = await import('@/app/privacy/page');
const { POST: publish } = await import('@/app/api/admin/pages/[key]/route');
const { PUT: schedule } = await import('@/app/api/admin/pages/[key]/schedule/route');
const { getSitePolicy, setSitePolicyKind } = await import('@/lib/privacy-policy');
const { POLICY_WORDING, BUSINESS_KINDS, policyUpdated } = await import('@/lib/privacy-kinds');
const { setSiteKey } = await import('@/lib/site');
const { validateDoc } = await import('@/lib/builder/validate');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { TEMPLATES, templateDoc } = await import('@/components/site-sections/templates');
const { DESIGNED } = await import('@/components/site-sections/templates-designed');
const { showcaseAllows } = await import('@/lib/showcase');
const { SITES } = await import('@/lib/sites');

const db = () => d1(sqlite);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  delete process.env.AUTH_GOOGLE_ID;
  delete process.env.AUTH_GOOGLE_SECRET;
  setSiteKey('3d4u');
});
afterEach(() => setSiteKey(undefined));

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
  const el = (await PrivacyPage()) as ReactElement<{ children: ReactElement }>;
  return text(el.props.children);
}

describe("4U3D's policy", () => {
  it('reads as it did before the policies by kind, apart from the host line and Google sign-in it does not have', async () => {
    const before = readFileSync(path.join(process.cwd(), '__tests__/fixtures/privacy-4u3d.txt'), 'utf8');
    const expected = before
      .replace('run by our web developer’s shared contact service', 'run by our host’s shared contact service')
      .replace('Left Hand Dev, our web developer: runs the site and the contact form service for us.', 'Left Hand Dev, our host: runs this site and the contact form service for us.')
      // Google sign-in is not set up on 4U3D (no AUTH_GOOGLE_ID), so the policy no longer mentions it...
      .replace('a securely hashed password, or your Google account email if you sign in with Google.', 'a securely hashed password.')
      .replace('Google: optional sign-in only. Our fonts are hosted on our own servers, so loading them does not send your IP address to Google.\n', '')
      // ...but still says the fonts never reach Google.
      .replace('Authorities, where the law requires it.\n', 'Authorities, where the law requires it.\nOur fonts are hosted on our own servers, so loading them does not send your IP address to Google.\n')
      .replace('your password, Google sign-in link, phone number', 'your password, phone number');
    expect(await sitePolicy()).toBe(expected);
  });

  it('names Google sign-in when the site has it', async () => {
    process.env.AUTH_GOOGLE_ID = 'id';
    process.env.AUTH_GOOGLE_SECRET = 'secret';
    const t = await sitePolicy();
    expect(t).toContain('or your Google account email if you sign in with Google.');
    expect(t).toContain('Google: optional sign-in only.');
    expect(t).toContain('your password, Google sign-in link, phone number');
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
    expect(t).toContain('through the contact form is deleted after');
    expect(t).not.toMatch(/maker|bespoke/i);
    // It switched after the words were written, so it shows the day it switched.
    expect(t).toContain('Last updated December 20, 2026');
  });

  it('every kind keeps the parts every site has', async () => {
    for (const k of BUSINESS_KINDS) {
      sqlite.exec('DELETE FROM site_policy');
      if (k !== 'shops') await setSitePolicyKind(db(), k);
      const t = await sitePolicy();
      for (const part of ['Orders:', 'Payments:', 'Accounts (optional):', 'Reviews (the Guest Book):', 'Data requests:', 'Security records:', 'Stripe:', 'Left Hand Dev, our host', 'Deleting your account.']) {
        expect(t, `${k}: ${part}`).toContain(part);
      }
    }
  });

  it('a site without a contact form or message copies leaves those parts out', async () => {
    setSiteKey('example');
    const t = await sitePolicy();
    expect(t).toContain('Left Hand Dev, our host: runs this site for us.');
    expect(t).not.toMatch(/contact form service|copies of your messages|form on|site’s copy of a message/);
    expect(t).toContain('email log entries for your address, and our private notes about you');
    expect(t).toContain('we do not promise exact dates. We may keep short private notes');
  });

  it('dates: the words’ own date, or the later day the site switched', () => {
    expect(policyUpdated('shops', null)).toBe('December 7, 2026');
    expect(policyUpdated('shops', '2026-01-01T00:00:00Z')).toBe('December 7, 2026');
    expect(policyUpdated('events', '2027-02-03T09:00:00Z')).toBe('February 3, 2027');
  });
});

describe('templates switch the kind when Home is published', () => {
  const req = (doc: unknown) =>
    new Request('http://localhost/api/admin/pages/x', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ doc }) });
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
    expect(await getSitePolicy(db())).toEqual({ kind: 'shops', switchedAt: null });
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
    expect(JSON.stringify(await food.json())).toContain('privacy page');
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
    const t = text((await PrivacyPage()) as ReactElement);
    for (const part of ['publiSH is made and run by Left Hand Dev', 'Website requests:', 'Signing in:', 'Trying the editor:', 'Cloudflare Web Analytics', 'Sites we host', 'service provider', 'support@lefthanddev.com', '45 days']) {
      expect(t, part).toContain(part);
    }
    // None of a shop's parts: publiSH sells nothing on this site.
    expect(t).not.toMatch(/Stripe|Guest Book|Orders:|Deleted customer/);
    expect(t).toContain('checked by each site we host that uses this page');
    process.env.PASSWORD_LOGIN = 'off';
    try {
      expect(text((await PrivacyPage()) as ReactElement)).not.toContain('password');
    } finally {
      delete process.env.PASSWORD_LOGIN;
    }
  });
});
