// The ready-made policy picker, slice 1 (docs/policy-picker-design.md): a site owner picks a pack in
// Admin → Policies; the pick pins the wording against Home templates; the platform owner can lock it;
// an admin can read any pack on the public pages before choosing. publiSH's own policy is outside it.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_SITES } from './helpers/test-sites';

let sqlite: DatabaseSync;
const session = vi.hoisted(() => ({ value: { user: { role: 'admin' } } as { user: { role: string } } | null }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session.value }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); }, redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); }, useRouter: () => ({ refresh: () => {} }) }));

const { default: PrivacyPage } = await import('@/app/privacy/page');
const { default: TermsPage } = await import('@/app/terms/page');
const { default: PoliciesPage } = await import('@/app/(admin)/admin/policies/page');
const { POST: policiesApi } = await import('@/app/api/admin/policies/route');
const { POST: publish } = await import('@/app/api/admin/pages/[key]/route');
const { PUT: schedule } = await import('@/app/api/admin/pages/[key]/schedule/route');
const { getSitePolicy, setSitePolicyKind, pickPolicyKind, followTemplate } = await import('@/lib/privacy-policy');
const { POLICY_WORDING, BUSINESS_KINDS, TRY_PART_UPDATED, policyDate } = await import('@/lib/privacy-kinds');
const { POLICY_PACKS } = await import('@/lib/policy-packs');
const { setSiteKey } = await import('@/lib/site');
const { templateDoc } = await import('@/components/site-sections/templates');

const db = () => d1(sqlite);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session.value = { user: { role: 'admin' } };
  delete process.env.AUTH_GOOGLE_ID;
  delete process.env.AUTH_GOOGLE_SECRET;
  setSiteKey('testcandles');
});
afterEach(() => {
  delete (TEST_SITES.testcandles as { policyLock?: unknown }).policyLock;
  setSiteKey(undefined);
  vi.unstubAllEnvs();
});

const text = (el: ReactElement) =>
  renderToStaticMarkup(el)
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<\/(p|li|h1|h2|h3|dd)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&rsquo;|&#x27;/g, "'")
    .replace(/&amp;/g, '&');

// The page inside its Admin → Pages frame (BuiltPage is async, so read the policy it wraps, as the other tests do).
const inner = (el: unknown) => (el as ReactElement<{ children: ReactElement }>).props.children;
const privacy = async (pack?: string) => text(inner(await PrivacyPage({ searchParams: Promise.resolve({ pack }) })));
const terms = async (pack?: string) => text(inner(await TermsPage({ searchParams: Promise.resolve({ pack }) })));
const api = (body: unknown, headers: Record<string, string> = { origin: 'http://localhost' }) =>
  policiesApi(new Request('http://localhost/api/admin/policies', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
const ctx = (key: string) => ({ params: Promise.resolve({ key }) });
const publishHome = (policy: string) =>
  publish(new Request('http://localhost/api/admin/pages/home', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ doc: { ...templateDoc('shop', 'Candles'), policy }, revision: (sqlite.prepare("SELECT edit_revision FROM site_pages WHERE key = 'home'").all()[0] as { edit_revision?: string } | undefined)?.edit_revision ?? null }) }), ctx('home'));
const rows = () => sqlite.prepare('SELECT kind, pinned, template_kind AS t, changed_at AS at FROM site_policy').all();

describe('the packs', () => {
  it('are the four kinds, each with its wording and a date that matches', () => {
    expect(POLICY_PACKS.map((p) => p.kind)).toEqual([...BUSINESS_KINDS]);
    for (const p of POLICY_PACKS) {
      expect(p.title && p.suits && p.differs, p.kind).toBeTruthy();
      expect(new Date(p.updated).getFullYear(), p.kind).toBeGreaterThanOrEqual(2026);
      expect(POLICY_WORDING[p.kind].updated.length).toBe(10);
    }
  });
});

describe('picking', () => {
  it('starts following the template: nothing stored, the starting kind, not pinned', async () => {
    expect(await getSitePolicy(db())).toMatchObject({ kind: TEST_SITES.testcandles.businessKind, pinned: false, lock: null, by: 'template', templateKind: null });
    expect(rows()).toEqual([]);
  });

  it('a pick pins the wording and moves the date; picking the same kind only pins, with no new date', async () => {
    expect(await pickPolicyKind(db(), 'food', new Date('2027-01-05T10:00:00Z'))).toEqual({ ok: true, changed: true });
    expect(await getSitePolicy(db())).toMatchObject({ kind: 'food', pinned: true, by: 'pick', switchedAt: '2027-01-05T10:00:00.000Z' });
    // The same pack again: still that day, not today.
    expect(await pickPolicyKind(db(), 'food', new Date('2027-03-01T10:00:00Z'))).toEqual({ ok: true, changed: false });
    expect((await getSitePolicy(db())).switchedAt).toBe('2027-01-05T10:00:00.000Z');
  });

  it('picking the kind the site already has pins it and the policy keeps its words’ own date', async () => {
    const start = TEST_SITES.testcandles.businessKind as 'shops';
    expect(await pickPolicyKind(db(), start)).toEqual({ ok: true, changed: false });
    const p = await getSitePolicy(db());
    expect(p).toMatchObject({ kind: start, pinned: true, switchedAt: null });
    // The words' own date, or the later day a part every site has was added (the try-it tests part); never the pick.
    const own = [POLICY_WORDING[start].updated, TRY_PART_UPDATED].sort().at(-1)!;
    expect(await privacy()).toContain(`Last updated ${policyDate(own)}`);
  });

  it('refuses anything that is not a pack', async () => {
    for (const bad of ['platform', '', null, 7, 'shop']) expect((await pickPolicyKind(db(), bad)).ok, String(bad)).toBe(false);
    expect(rows()).toEqual([]);
  });
});

describe('Home templates and a pick', () => {
  it('a template publish while following switches the wording and remembers the kind', async () => {
    expect((await publishHome('food')).status).toBe(200);
    expect(rows()).toMatchObject([{ kind: 'food', pinned: 0, t: 'food' }]);
  });

  it('a template publish after a pick remembers the kind but leaves the wording and the date alone', async () => {
    await pickPolicyKind(db(), 'services', new Date('2027-01-05T10:00:00Z'));
    expect((await publishHome('events')).status).toBe(200);
    expect(rows()).toMatchObject([{ kind: 'services', pinned: 1, t: 'events', at: '2027-01-05T10:00:00.000Z' }]);
    expect(await setSitePolicyKind(db(), 'food')).toBe(false);
    expect((await getSitePolicy(db())).kind).toBe('services');
  });

  it('"Follow my template" goes back to the last published template’s kind, with a new date', async () => {
    await pickPolicyKind(db(), 'services');
    await publishHome('events');
    expect(await followTemplate(db(), new Date('2027-02-02T09:00:00Z'))).toEqual({ ok: true, changed: true });
    expect(await getSitePolicy(db())).toMatchObject({ kind: 'events', pinned: false, by: 'template', switchedAt: '2027-02-02T09:00:00.000Z' });
    // And a later template switches it again, as before.
    await publishHome('food');
    expect((await getSitePolicy(db())).kind).toBe('food');
  });

  it('"Follow my template" with no template published goes back to the site’s starting kind; unpinned does nothing', async () => {
    expect(await followTemplate(db())).toEqual({ ok: true, changed: false });
    await pickPolicyKind(db(), 'food');
    await followTemplate(db());
    expect(await getSitePolicy(db())).toMatchObject({ kind: TEST_SITES.testcandles.businessKind, pinned: false });
  });

  it('scheduling a Home template: allowed when it matches the last published template, refused otherwise, pinned or not', async () => {
    const at = new Date(Date.now() + 2 * 3600_000).toISOString();
    const sched = (policy: string) =>
      schedule(new Request('http://localhost/api/admin/pages/home/schedule', { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ doc: { ...templateDoc('shop', 'Candles'), policy }, at }) }), ctx('home'));
    await publishHome('events');
    await pickPolicyKind(db(), 'services');
    expect((await sched('events')).status).toBe(200);
    const other = await sched('food');
    expect(other.status).toBe(400);
    expect(JSON.stringify(await other.json())).toContain('another kind of business');
  });
});

describe('the lock', () => {
  it('shows the locked pack whatever is stored, and refuses a pick and a follow', async () => {
    (TEST_SITES.testcandles as { policyLock?: string }).policyLock = 'services';
    await db().prepare('INSERT INTO site_policy (id, kind, changed_at) VALUES (1, ?, ?)').bind('food', '2026-12-01T00:00:00Z').run();
    expect(await getSitePolicy(db())).toMatchObject({ kind: 'services', lock: 'services', by: 'lock' });
    expect((await pickPolicyKind(db(), 'events')).ok).toBe(false);
    expect((await followTemplate(db())).ok).toBe(false);
    expect(rows()).toMatchObject([{ kind: 'food', pinned: 0 }]);
    // A Home template cannot move it either.
    expect(await setSitePolicyKind(db(), 'events')).toBe(false);
    expect((await getSitePolicy(db())).kind).toBe('services');
  });

  it('the privacy page uses the locked wording', async () => {
    (TEST_SITES.testcandles as { policyLock?: string }).policyLock = 'events';
    expect(await privacy()).toContain(POLICY_WORDING.events.howWeUse);
  });
});

describe('the API', () => {
  it('uses a pack, follows the template, and tells the page what is now in use', async () => {
    const res = await api({ action: 'use', kind: 'food' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, data: { kind: 'food', pinned: true, changed: true } });
    const back = await api({ action: 'follow' });
    expect(await back.json()).toMatchObject({ success: true, data: { pinned: false } });
  });

  it('refuses a bad request, a locked site, another site’s origin, and anyone who is not an admin', async () => {
    expect((await api({ action: 'use', kind: 'platform' })).status).toBe(400);
    expect((await api({ action: 'nope' })).status).toBe(400);
    expect((await api({ action: 'use', kind: 'food' }, { origin: 'https://evil.example' })).status).toBe(403);
    (TEST_SITES.testcandles as { policyLock?: string }).policyLock = 'shops';
    expect((await api({ action: 'use', kind: 'food' })).status).toBe(403);
    delete (TEST_SITES.testcandles as { policyLock?: unknown }).policyLock;
    session.value = null;
    expect((await api({ action: 'use', kind: 'food' })).status).toBeGreaterThanOrEqual(401);
    expect(rows()).toEqual([]);
  });

  it('does not exist on publiSH’s own site', async () => {
    setSiteKey('showcase');
    expect((await api({ action: 'use', kind: 'food' })).status).toBe(404);
  });
});

describe('reading a pack before choosing it', () => {
  it('an admin sees the pack’s wording and a note; the real policy is unchanged', async () => {
    const real = await privacy();
    const food = await privacy('food');
    expect(food).toContain('Preview of the food and drink wording. Only you can see this.');
    expect(food).toContain(POLICY_WORDING.food.howWeUse);
    expect(await privacy()).toBe(real);
    expect(real).not.toContain('Preview of');
  });

  it('anyone who is not a signed-in admin gets the page as it really is', async () => {
    const real = await privacy();
    session.value = null;
    expect(await privacy('food')).toBe(real);
    session.value = { user: { role: 'customer' } };
    expect(await privacy('food')).toBe(real);
  });

  it('the terms differ by pack in the food section, and say what the preview is', async () => {
    expect(await terms()).not.toContain('Allergies and food safety');
    const food = await terms('food');
    expect(food).toContain('Allergies and food safety');
    expect(food).toContain('Preview of the food and drink wording');
    // The pick itself changes the terms for everyone.
    await pickPolicyKind(db(), 'food');
    expect(await terms()).toContain('Allergies and food safety');
    expect(await terms()).not.toContain('Preview of');
  });

  it('an unknown pack is ignored', async () => {
    const real = await privacy();
    expect(await privacy('platform')).toBe(real);
    expect(await privacy('<script>')).toBe(real);
  });
});

describe('Admin → Policies', () => {
  const page = async () => text((await PoliciesPage({ searchParams: Promise.resolve({}) })) as ReactElement);

  it('shows who chose, the four packs with their notes, and the site’s details', async () => {
    const t = await page();
    for (const p of POLICY_PACKS) expect(t, p.kind).toContain(p.title);
    expect(t).toContain('not legal advice');
    expect(t).toContain('Following your Home template');
    expect(t).toContain('Business name');
    expect(t).toContain('Support email');
    expect(t).toContain('still being written by Left Hand Dev');
  });

  it('says so after a pick, and when Left Hand Dev locked it', async () => {
    await pickPolicyKind(db(), 'events');
    expect(await page()).toContain('Chosen by you.');
    (TEST_SITES.testcandles as { policyLock?: string }).policyLock = 'shops';
    const t = await page();
    expect(t).toContain('Chosen by Left Hand Dev.');
    expect(t).toContain('cannot be changed here');
  });

  it('shows an unset address as not set, never the bracketed placeholder', async () => {
    const t = await page();
    expect(t).not.toMatch(/\[Mailing address/);
  });

  it('on publiSH’s own site it is the owner board’s tab, not a site’s picker: signed out goes to the sign-in', async () => {
    setSiteKey('showcase');
    await expect(PoliciesPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('REDIRECT /admin');
  });
});

describe('what stays as it was', () => {
  it('4U3D’s terms are its own words whatever is picked', async () => {
    setSiteKey('4u3d');
    const before = await terms();
    await pickPolicyKind(db(), 'food');
    expect(await terms()).toBe(before);
  });
});
