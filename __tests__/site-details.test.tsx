// The policy picker, slice 3b (docs/policy-picker-design.md): a site owner edits the business details the policies and
// every email footer print (Admin → Policies → Your details, lib/site-details.ts, migration 0086). The details are read
// through LEGAL, so each place that prints them is checked here: the policy pages, a saved copy, the email footers, the
// contact embed's address. Left Hand Dev's lock hides them; what the owner types is checked and escaped.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('@/lib/auth/guards', () => ({ requireAdmin: async () => ({ ok: true }) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); }, redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); }, useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

const sd = await import('@/lib/site-details');
const store = await import('@/lib/site-details-store');
const { LEGAL } = await import('@/lib/legal');
const { setSiteKey, publicSite } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
const detailsRoute = await import('@/app/api/admin/policies/details/route');
const { default: PoliciesPage } = await import('@/app/(admin)/admin/policies/page');
const { default: PrivacyPage } = await import('@/app/privacy/page');
const { default: TermsPage } = await import('@/app/terms/page');
const { default: ReturnsPage } = await import('@/app/returns/page');
const { default: ShippingPage } = await import('@/app/shipping/page');
const { default: AccountRequestPage } = await import('@/app/privacy/request/page');
const { default: PolicyDetails } = await import('@/components/admin-ui/PolicyDetails');
const { wrapHtml, textFooter } = await import('@/lib/email/templates/_layout');
const { passwordReset } = await import('@/lib/email/templates/password-reset');
const { editedPolicy } = await import('@/components/policies/EditedPolicy');
const { POST: copyApi } = await import('@/app/api/admin/policies/[page]/route');
const { setPolicyLock } = await import('@/lib/privacy-policy');
const { POST: confirmRoute } = await import('@/app/api/privacy/confirm/route');

const db = () => d1(sqlite);
const KEY = '4u3d';

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey(KEY);
  store.clearDetails();
});
afterEach(() => {
  delete (SITES['4u3d'] as { policyLock?: unknown }).policyLock;
  store.clearDetails();
  setSiteKey(undefined);
  vi.unstubAllEnvs();
});

const text = (el: unknown) =>
  renderToStaticMarkup(el as ReactElement)
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<\/(p|li|h1|h2|h3|dd)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&rsquo;|&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&');
const inner = (el: unknown) => (el as ReactElement<{ children: ReactElement }>).props.children;
const page = async (Page: (p: { searchParams: Promise<Record<string, string | undefined>> }) => unknown | Promise<unknown>) => text(inner(await Page({ searchParams: Promise.resolve({}) })));
const put = (body: unknown) =>
  detailsRoute.PUT(new Request('http://localhost/api/admin/policies/details', { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'http://localhost', host: 'localhost' }, body: JSON.stringify(body) }));
const standard = { businessName: SITES['4u3d'].legal.businessName, supportEmail: SITES['4u3d'].legal.supportEmail };
const OWN = { businessName: 'Corner Studio LLC', supportEmail: 'Hello@Corner.example', mailingAddress: '12 Main St, Chico, CA 95926', damageReportDays: '10', pickupHoldDays: '5', inStockShipDays: '3' };

describe('checking what the owner types', () => {
  it('cleans good input and treats an empty field as “use the standard one”', () => {
    const r = sd.checkDetails({ ...OWN, damageReportDays: ' 10 ', pickupHoldDays: '' });
    expect(r).toEqual({ ok: true, values: { businessName: 'Corner Studio LLC', supportEmail: 'hello@corner.example', mailingAddress: '12 Main St, Chico, CA 95926', damageReportDays: 10, inStockShipDays: 3 } });
    expect(sd.checkDetails({})).toEqual({ ok: true, values: {} });
  });

  it('refuses markup, {{tokens}}, control characters, long text, a bracketed address, bad email and day counts', () => {
    const bad = (input: Record<string, unknown>) => sd.checkDetails(input);
    for (const v of ['<b>Corner</b>', 'Corner {{supportEmail}}', 'Corner }} x', 'Corner\u0000', 'x'.repeat(sd.MAX_NAME + 1)]) {
      expect(bad({ businessName: v })).toMatchObject({ ok: false, field: 'businessName' });
    }
    expect(bad({ mailingAddress: '[Mailing address: city, CA ZIP]' })).toMatchObject({ ok: false, field: 'mailingAddress' });
    expect(bad({ mailingAddress: 'x'.repeat(sd.MAX_ADDRESS + 1) })).toMatchObject({ ok: false, field: 'mailingAddress' });
    expect(bad({ mailingAddress: '1 St <script>' })).toMatchObject({ ok: false, field: 'mailingAddress' });
    for (const v of ['not an email', 'a@b.c, d@e.f', 'a{{x}}@b.example']) expect(bad({ supportEmail: v })).toMatchObject({ ok: false, field: 'supportEmail' });
    for (const v of ['0', '61', '-1', '1.5', 'ten', '1e2', '1000']) expect(bad({ damageReportDays: v })).toMatchObject({ ok: false, field: 'damageReportDays' });
    // A newline inside a pasted address becomes one space.
    expect(bad({ mailingAddress: '12 Main St\nChico, CA' })).toMatchObject({ ok: true, values: { mailingAddress: '12 Main St Chico, CA' } });
  });
});

describe('what a saved detail changes', () => {
  async function save(extra: Record<string, unknown> = {}) {
    return put({ ...OWN, confirm: true, ...extra });
  }

  it('nothing changes until something is saved: LEGAL reads the site’s own files', async () => {
    await sd.loadSiteDetails(db(), true);
    expect(LEGAL.businessName).toBe(standard.businessName);
    expect(LEGAL.supportEmail).toBe(standard.supportEmail);
    expect(publicSite().supportEmail).toBe(standard.supportEmail);
    expect(Object.keys(LEGAL)).toEqual(Object.keys(SITES['4u3d'].legal));
  });

  it('a save shows at once, and the policy pages, terms and request page print it', async () => {
    expect((await save()).status).toBe(200);
    expect(LEGAL).toMatchObject({ businessName: 'Corner Studio LLC', supportEmail: 'hello@corner.example', mailingAddress: '12 Main St, Chico, CA 95926', damageReportDays: 10, pickupHoldDays: 5, inStockShipDays: 3 });
    expect(Object.getOwnPropertyDescriptor(LEGAL, 'businessName')?.value).toBe('Corner Studio LLC');
    expect(publicSite().supportEmail).toBe('hello@corner.example');
    const privacy = await page(PrivacyPage as never);
    expect(privacy).toContain('hello@corner.example');
    expect(privacy).not.toContain(standard.supportEmail);
    const terms = await page(TermsPage as never);
    expect(terms).toContain('12 Main St, Chico, CA 95926');
    expect(await page(ReturnsPage as never)).toContain('10 days');
    expect(await page(ShippingPage as never)).toContain('3 business days');
    expect(text(await AccountRequestPage())).toContain('hello@corner.example');
  });

  it('the email footers (HTML and plain text) and the emails built on them print it, escaped', async () => {
    await save({ businessName: 'Tom & Jerry’s "Studio"' });
    const html = wrapHtml('<p>hi</p>', 'x');
    expect(html).toContain('Tom &amp; Jerry’s &quot;Studio&quot;');
    expect(html).toContain('mailto:hello@corner.example');
    expect(html).toContain('12 Main St, Chico, CA 95926');
    expect(textFooter()).toContain('hello@corner.example');
    expect(textFooter()).toContain('12 Main St, Chico, CA 95926');
    const reset = passwordReset({ name: 'A', resetUrl: 'https://x.example/r' } as never);
    expect(JSON.stringify(reset)).toContain('hello@corner.example');
  });

  it('a saved copy of a policy picks the new details up through its tokens', async () => {
    expect((await copyApi(new Request('http://localhost/api/admin/policies/terms', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost', host: 'localhost' }, body: JSON.stringify({ action: 'copy' }) }), { params: Promise.resolve({ page: 'terms' }) })).status).toBe(200);
    const before = text(inner(await editedPolicy(db(), 'terms')));
    expect(before).toContain(standard.supportEmail);
    await save();
    const after = text(inner(await editedPolicy(db(), 'terms')));
    expect(after).toContain('hello@corner.example');
    expect(after).toContain('Corner Studio LLC');
    expect(after).not.toContain(standard.supportEmail);
  });

  it('a request’s HTML pages escape the support email', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    store.setDetails(KEY, { supportEmail: 'a<b>@x.example' } as any);
    const res = await confirmRoute(new Request('http://localhost/api/privacy/confirm', { method: 'POST', body: new URLSearchParams({ token: 'nope' }) }));
    const body = await res.text();
    expect(body).not.toContain('<b>');
  });
});

describe('the save route', () => {
  it('asks for a confirm when the name or email changes, and takes the other fields without one', async () => {
    const asked = await put(OWN);
    expect(asked.status).toBe(409);
    expect(await asked.json()).toMatchObject({ confirm: true });
    expect(sqlite.prepare('SELECT * FROM site_details').all()).toEqual([]);
    expect((await put({ mailingAddress: '1 Main St', damageReportDays: '9' })).status).toBe(200);
    expect(sqlite.prepare('SELECT mailing_address AS a, damage_report_days AS d, business_name AS n FROM site_details').all()).toEqual([{ a: '1 Main St', d: 9, n: null }]);
    // Changing the name later asks again; a confirm lets it through; saving it unchanged does not ask.
    expect((await put({ mailingAddress: '1 Main St', damageReportDays: '9', businessName: 'New Name' })).status).toBe(409);
    expect((await put({ mailingAddress: '1 Main St', damageReportDays: '9', businessName: 'New Name', confirm: true })).status).toBe(200);
    expect((await put({ mailingAddress: '2 Main St', damageReportDays: '9', businessName: 'New Name' })).status).toBe(200);
  });

  it('clearing a field goes back to the standard value, and a bad field names itself', async () => {
    await put({ ...OWN, confirm: true });
    expect((await put({ confirm: true })).status).toBe(200);
    expect(LEGAL.businessName).toBe(standard.businessName);
    expect(LEGAL.damageReportDays).toBe(SITES['4u3d'].legal.damageReportDays);
    const bad = await put({ supportEmail: 'nope' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: 'supportEmail' });
  });

  it('is not on publiSH’s own site, and says so before migration 0086', async () => {
    sqlite.exec('DROP TABLE site_details');
    expect((await put({ mailingAddress: '1 Main St' })).status).toBe(503);
    setSiteKey('showcase');
    expect((await put({})).status).toBe(404);
  });
});

describe('Left Hand Dev’s lock covers the details', () => {
  const lockedByBoard = () => setPolicyLock(db(), 'services');

  it('a lock from the board hides the saved values everywhere, refuses a save, and lifting it brings them back', async () => {
    await put({ ...OWN, confirm: true });
    expect(LEGAL.supportEmail).toBe('hello@corner.example');
    await lockedByBoard();
    await sd.loadSiteDetails(db(), true);
    expect(LEGAL.supportEmail).toBe(standard.supportEmail);
    expect(LEGAL.businessName).toBe(standard.businessName);
    expect(publicSite().supportEmail).toBe(standard.supportEmail);
    expect((await put({ ...OWN, confirm: true })).status).toBe(403);
    expect(sqlite.prepare('SELECT support_email AS e FROM site_details').all()).toEqual([{ e: 'hello@corner.example' }]);
    expect(await page(PrivacyPage as never)).toContain(standard.supportEmail);
    await setPolicyLock(db(), null);
    await sd.loadSiteDetails(db(), true);
    expect(LEGAL.supportEmail).toBe('hello@corner.example');
  });

  it('a lock in lib/sites.ts does the same, and the form is read-only with the standard values', async () => {
    await put({ ...OWN, confirm: true });
    (SITES['4u3d'] as { policyLock?: string }).policyLock = 'shops';
    await sd.loadSiteDetails(db(), true);
    expect(LEGAL.supportEmail).toBe(standard.supportEmail);
    expect((await put({ ...OWN, confirm: true })).status).toBe(403);
    const html = renderToStaticMarkup((await PoliciesPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain('Left Hand Dev chose your policy wording and details');
    expect(html).not.toContain('Save details');
    expect(html).not.toContain('hello@corner.example');
  });
});

describe('loading it into the Worker', () => {
  it('reads at most once a minute, keeps the last values when the database fails, and never on publiSH’s own site', async () => {
    await put({ ...OWN, confirm: true });
    store.clearDetails();
    await sd.loadSiteDetails(db(), false, 1_000);
    expect(LEGAL.businessName).toBe('Corner Studio LLC');
    sqlite.prepare("UPDATE site_details SET business_name = 'Changed elsewhere'").run();
    await sd.loadSiteDetails(db(), false, 1_000 + 30_000);
    expect(LEGAL.businessName).toBe('Corner Studio LLC');
    await sd.loadSiteDetails(db(), false, 1_000 + store.TTL_MS + 1);
    expect(LEGAL.businessName).toBe('Changed elsewhere');
    const broken = { prepare: () => { throw new Error('D1 down'); } } as unknown as D1Database;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await sd.loadSiteDetails(broken, true);
    expect(LEGAL.businessName).toBe('Changed elsewhere');
    // Before migration 0086 the site reads its own files.
    store.clearDetails();
    sqlite.exec('DROP TABLE site_details');
    await sd.loadSiteDetails(db(), true);
    expect(LEGAL.businessName).toBe(standard.businessName);
    setSiteKey('showcase');
    store.clearDetails();
    await sd.loadSiteDetails(db(), true);
    expect(store.cachedDetails('showcase')).toBeNull();
  });

  it('another site’s cached details are never used', () => {
    store.setDetails('testcandles', { businessName: 'Not Mine' });
    expect(LEGAL.businessName).toBe(standard.businessName);
  });

  it('both Worker handlers load the details before anything prints them', () => {
    const worker = readFileSync(path.join(process.cwd(), 'custom-worker.js'), 'utf8');
    const fetchBody = worker.slice(worker.indexOf('async fetch('), worker.indexOf('async scheduled('));
    const cronBody = worker.slice(worker.indexOf('async scheduled('));
    expect(fetchBody).toContain('loadSiteDetails(env.DB)');
    expect(fetchBody.indexOf('loadSiteDetails(env.DB)')).toBeLessThan(fetchBody.indexOf('assetWithRange(request'));
    expect(cronBody).toContain('loadSiteDetails(env.DB, true)');
    expect(cronBody.indexOf('loadSiteDetails(env.DB, true)')).toBeLessThan(cronBody.indexOf('sendClassReminders'));
  });

  it('nothing outside LEGAL prints the editable details from the site’s files', () => {
    // Every reader of these keys goes through LEGAL (or publicSite for the contact embed); a new direct read would skip the owner's saved values.
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (['node_modules', '.next', '.open-next', '__tests__', 'e2e', 'docs', 'scripts', 'public'].includes(e.name) || e.name.startsWith('.')) continue;
          walk(p);
        } else if (/\.(ts|tsx)$/.test(e.name)) {
          const src = readFileSync(p, 'utf8');
          const rel = path.relative(process.cwd(), p);
          if (/(site\(\)|SITES\[[^\]]+\]|SITES\.\w+|\bs|\bcfg|\bd)\.legal\.(businessName|supportEmail|mailingAddress|damageReportDays|pickupHoldDays|inStockShipDays)/.test(src)) hits.push(rel);
        }
      }
    };
    for (const d of ['app', 'lib', 'components']) walk(path.join(process.cwd(), d));
    // site.ts reads the support email only after checking the owner's value; the fallback in SiteProvider is the file's own and is replaced by the real one; the showcase's own address is publiSH's; site-config.ts builds the config.
    expect(hits.sort()).toEqual(['components/SiteProvider.tsx', 'lib/email/send.ts', 'lib/site.ts']);
  });
});

describe('the form', () => {
  const fields = [
    { key: 'businessName', label: 'Business name', standard: 'Standard Co', value: '', kind: 'text', identity: true },
    { key: 'supportEmail', label: 'Support email', standard: 'help@standard.example', value: '', kind: 'email', identity: true },
    { key: 'mailingAddress', label: 'Mailing address', standard: '[Mailing address: city, CA ZIP]', value: '', kind: 'text' },
    { key: 'damageReportDays', label: 'Report a damaged item within (days)', standard: '14', value: '', kind: 'days' },
  ] as never;

  it('labels every field, shows the standard value as the hint, and never prints the bracketed placeholder', () => {
    const html = renderToStaticMarkup(<PolicyDetails fields={fields} locked={false} />);
    for (const l of ['Business name', 'Support email', 'Mailing address', 'Report a damaged item within (days)']) expect(html).toContain(l);
    expect((html.match(/<label /g) ?? []).length).toBe(4);
    expect(html).toContain('placeholder="Standard Co"');
    expect(html).toContain('Leave it empty to use the standard one (help@standard.example)');
    expect(html).not.toContain('[Mailing address');
    expect(html).toContain('does not change where your contact form delivers messages');
    expect(html).toContain('A whole number from 1 to 60');
    const locked = renderToStaticMarkup(<PolicyDetails fields={fields} locked />);
    expect(locked).toContain('Not set');
    expect(locked).not.toContain('<input');
  });

  it('is on the Policies page with the owner’s saved values', async () => {
    await put({ ...OWN, confirm: true });
    const html = renderToStaticMarkup((await PoliciesPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain('value="Corner Studio LLC"');
    expect(html).toContain('value="hello@corner.example"');
    expect(html).toContain('Save details');
  });
});
