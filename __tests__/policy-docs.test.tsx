// Slice 2 of the policy picker: the owner's own copy of a policy page (docs/policy-picker-design.md). Making
// it, saving it (and what it may hold), versions, going back, what the public pages show, and the notices.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
const session = vi.hoisted(() => ({ value: { user: { role: 'admin' } } as { user: { role: string } } | null }));
const lists = vi.hoisted(() => ({ list: { on: false, changedAt: null as string | null } }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session.value }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); }, useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock('@/lib/newsletter', async (orig) => ({ ...(await orig<typeof import('@/lib/newsletter')>()), listPolicy: async () => lists.list }));

const pages = {
  privacy: (await import('@/app/privacy/page')).default,
  terms: (await import('@/app/terms/page')).default,
  returns: (await import('@/app/returns/page')).default,
  shipping: (await import('@/app/shipping/page')).default,
};
const { POST: apiPost, PUT: apiPut, DELETE: apiDelete } = await import('@/app/api/admin/policies/[page]/route');
const { default: EditorPage } = await import('@/app/(admin)/admin/policies/[page]/page');
const { default: PoliciesPage } = await import('@/app/(admin)/admin/policies/page');
const { checkBlocks, fillBlocks, fillTokens } = await import('@/lib/policy-blocks');
const { getPolicyDoc, listPolicyVersions, policyNotices, KEEP_VERSIONS, savePolicyDoc } = await import('@/lib/policy-docs');
const { readyMadeBlocks, tokenValues } = await import('@/lib/policy-ready-made');
const { pickPolicyKind } = await import('@/lib/privacy-policy');
const { setSiteKey } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
const { POLICY_WORDING } = await import('@/lib/privacy-kinds');

const db = () => d1(sqlite);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session.value = { user: { role: 'admin' } };
  lists.list = { on: false, changedAt: null };
  for (const k of ['AUTH_GOOGLE_ID', 'AUTH_GOOGLE_SECRET', 'AUTH_LHD_ID', 'AUTH_LHD_SECRET']) delete process.env[k];
  setSiteKey('4u3d');
});
afterEach(() => {
  delete (SITES['4u3d'] as { policyLock?: unknown }).policyLock;
  setSiteKey(undefined);
  vi.unstubAllEnvs();
});

type P = 'privacy' | 'terms' | 'returns' | 'shipping';
const inner = (el: unknown) => (el as ReactElement<{ children: ReactElement }>).props.children;
const html = (el: ReactElement) => renderToStaticMarkup(el);
const text = (el: ReactElement) => html(el).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<\/(p|li|h1|h2)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'");
async function show(page: P, pack?: string): Promise<string> {
  const out = await pages[page]({ searchParams: Promise.resolve({ pack }) });
  // An edited copy comes back as the whole page (already a BuiltPage); a ready-made page is a BuiltPage too.
  return text(await Promise.resolve(inner(out) ?? out) as ReactElement);
}
const ctx = (page: string) => ({ params: Promise.resolve({ page }) });
const req = (method: string, body?: unknown, origin = 'http://localhost') =>
  new Request('http://localhost/api/admin/policies/x', { method, headers: { 'content-type': 'application/json', origin }, body: body === undefined ? undefined : JSON.stringify(body) });
const copy = (page: P) => apiPost(req('POST', { action: 'copy' }), ctx(page));
const save = (page: P, blocks: unknown) => apiPut(req('PUT', { blocks }), ctx(page));
const errorOf = async (res: Response) => ((await res.json()) as { error?: string }).error ?? '';
const docRow = (page: P) => sqlite.prepare('SELECT blocks, based_on_kind AS kind, edited_at AS at FROM policy_docs WHERE page = ?').all(page)[0] as { blocks: string; kind: string; at: string } | undefined;

describe('making and saving a copy', () => {
  it('a copy starts as exactly the ready-made page, with the site’s details as tokens', async () => {
    const before = await show('terms');
    expect((await copy('terms')).status).toBe(200);
    expect(docRow('terms')?.blocks).toContain('{{supportEmail}}');
    expect(await show('terms')).toBe(before.replace(/Last updated .*\n/, (m) => m.replace(/Last updated .*/, `Last updated ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}`)));
    expect(await listPolicyVersions(db(), 'terms')).toMatchObject([{ note: 'Copied from the ready-made policy' }]);
  });

  it('a second copy is refused, and the first is untouched', async () => {
    await copy('terms');
    const first = docRow('terms');
    expect((await copy('terms')).status).toBe(409);
    expect(docRow('terms')).toEqual(first);
  });

  it('an edit shows on the public page with the day it was saved, and later detail changes flow in', async () => {
    await copy('terms');
    const ok = await save('terms', [{ t: 'h2', text: 'Our rules' }, { t: 'p', text: 'Write to **{{supportEmail}}** about {{businessName}}.' }, { t: 'ul', items: ['One', 'Two {{damageReportDays}} days'] }]);
    expect(ok.status).toBe(200);
    const t = await show('terms');
    expect(t).toContain('Our rules');
    expect(t).toContain(`Write to ${SITES['4u3d'].legal.supportEmail} about ${SITES['4u3d'].legal.businessName}.`);
    expect(t).toContain(`Two ${SITES['4u3d'].legal.damageReportDays} days`);
    expect(t).not.toContain('{{');
    expect(t).not.toContain('Orders and prices');
    // The change of a detail follows without editing the copy.
    const l = SITES['4u3d'].legal as { supportEmail: string };
    const saved = l.supportEmail;
    try {
      l.supportEmail = 'new@example.com';
      expect(await show('terms')).toContain('Write to new@example.com');
    } finally {
      l.supportEmail = saved;
    }
  });

  it('shipping keeps the live rate and pickup note as tokens', async () => {
    sqlite.prepare('UPDATE shop_settings SET shipping_flat = 5, pickup_enabled = 1, pickup_note = ?').run('Side door.');
    await copy('shipping');
    expect(await show('shipping')).toContain('flat $5 per order');
    sqlite.prepare('UPDATE shop_settings SET shipping_flat = 9').run();
    expect(await show('shipping')).toContain('flat $9 per order');
  });

  it('an admin reading ?pack= sees the ready-made words even with a copy; everyone else sees the copy', async () => {
    await copy('terms');
    await save('terms', [{ t: 'p', text: 'Only my words. {{supportEmail}}' }]);
    expect(await show('terms')).toContain('Only my words.');
    const ready = await show('terms', 'shops');
    expect(ready).toContain('Orders and prices');
    expect(ready).not.toContain('Only my words.');
    session.value = null;
    expect(await show('terms', 'shops')).toContain('Only my words.');
  });

  it('going back deletes the copy, keeps its versions, and brings the ready-made page back', async () => {
    await copy('terms');
    await save('terms', [{ t: 'p', text: 'Mine {{supportEmail}}' }]);
    expect((await apiDelete(req('DELETE'), ctx('terms'))).status).toBe(200);
    expect(docRow('terms')).toBeUndefined();
    expect(await show('terms')).toContain('Orders and prices');
    const v = await listPolicyVersions(db(), 'terms');
    expect(v[0].note).toBe('Before going back to the ready-made policy');
    expect((await apiDelete(req('DELETE'), ctx('terms'))).status).toBe(409);
    // Making a copy again starts fresh from the ready-made words.
    await copy('terms');
    expect(docRow('terms')?.blocks).not.toContain('Mine');
  });

  it('keeps the last ten versions of a page', async () => {
    await copy('terms');
    for (let i = 0; i < 14; i++) await savePolicyDoc(db(), 'terms', [{ t: 'p', text: `v${i} {{supportEmail}}` }], `save ${i}`);
    const v = await listPolicyVersions(db(), 'terms');
    expect(v).toHaveLength(KEEP_VERSIONS);
    expect(v[0].note).toBe('save 13');
    expect((sqlite.prepare("SELECT COUNT(*) AS n FROM policy_doc_versions WHERE page = 'terms'").all()[0] as { n: number }).n).toBe(KEEP_VERSIONS);
  });

  it('restores an earlier version as a new save', async () => {
    await copy('terms');
    await save('terms', [{ t: 'p', text: 'First {{supportEmail}}' }]);
    await save('terms', [{ t: 'p', text: 'Second {{supportEmail}}' }]);
    const first = (await listPolicyVersions(db(), 'terms')).find((v) => v.note === 'Saved')!;
    const older = (await listPolicyVersions(db(), 'terms')).slice().reverse().find((v) => v.note === 'Saved')!;
    expect(first).toBeTruthy();
    expect((await apiPost(req('POST', { action: 'restore', id: older.id }), ctx('terms'))).status).toBe(200);
    expect(await show('terms')).toContain('First');
    expect((await apiPost(req('POST', { action: 'restore', id: 99999 }), ctx('terms'))).status).toBe(404);
  });
});

describe('what a copy may hold', () => {
  const values = async () => tokenValues(db());
  it('privacy must keep the support email detail and the data-request link, and every fresh copy of every pack passes', async () => {
    const v = await values();
    expect(checkBlocks([{ t: 'p', text: 'Hello' }], 'privacy', v)).toMatchObject({ ok: false, error: expect.stringContaining('support email') });
    expect(checkBlocks([{ t: 'p', text: 'Email {{supportEmail}}' }], 'privacy', v)).toMatchObject({ ok: false, error: expect.stringContaining('data request form') });
    expect(checkBlocks([{ t: 'p', text: 'Email {{supportEmail}} or use the [form](/privacy/request).' }], 'privacy', v).ok).toBe(true);
    // A pack's own words pass, or nobody could save a copy of it.
    for (const kind of ['shops', 'food', 'services', 'events'] as const) {
      await pickPolicyKind(db(), kind);
      const ready = await readyMadeBlocks(db(), 'privacy');
      expect(checkBlocks(ready.blocks, 'privacy', v), kind).toMatchObject({ ok: true });
    }
    for (const page of ['terms', 'returns', 'shipping'] as const) {
      expect(checkBlocks((await readyMadeBlocks(db(), page)).blocks, page, v), page).toMatchObject({ ok: true });
    }
  });

  it('refuses unknown details, unsafe links, empty and oversize blocks, and other shapes', async () => {
    const v = await values();
    const bad = (blocks: unknown, page: P = 'terms') => checkBlocks(blocks, page, v);
    expect(bad([{ t: 'p', text: 'Hi {{password}}' }])).toMatchObject({ ok: false, error: expect.stringContaining('{{password}}') });
    expect(bad([{ t: 'p', text: 'Click [here](javascript:alert(1))' }])).toMatchObject({ ok: false, error: expect.stringContaining('not allowed') });
    expect(bad([{ t: 'p', text: 'Click [here](//evil.example)' }])).toMatchObject({ ok: false });
    expect(bad([{ t: 'p', text: 'Click [here](http://insecure.example/a)' }])).toMatchObject({ ok: false });
    expect(bad([{ t: 'p', text: '   ' }])).toMatchObject({ ok: false });
    expect(bad([{ t: 'ul', items: ['a', ''] }])).toMatchObject({ ok: false });
    expect(bad([{ t: 'ul', items: [] }])).toMatchObject({ ok: false });
    expect(bad([{ t: 'p', text: 'x'.repeat(4001) }])).toMatchObject({ ok: false });
    expect(bad([{ t: 'h2', text: 'a\nb' }])).toMatchObject({ ok: false });
    expect(bad([{ t: 'h2', text: 'ok', id: 'Bad Id' }])).toMatchObject({ ok: false });
    expect(bad([{ t: 'html', text: '<b>x</b>' }])).toMatchObject({ ok: false });
    expect(bad([])).toMatchObject({ ok: false });
    expect(bad('text')).toMatchObject({ ok: false });
    expect(bad(Array.from({ length: 401 }, () => ({ t: 'p', text: 'x' })))).toMatchObject({ ok: false });
  });

  it('a link that is only safe once a detail is filled in is checked as it will read', async () => {
    const v = await values();
    expect(checkBlocks([{ t: 'p', text: '[mail us](mailto:{{supportEmail}})' }], 'terms', v).ok).toBe(true);
    expect(checkBlocks([{ t: 'p', text: '[mail us](mailto:{{pickupNote}})' }], 'terms', { ...v, pickupNote: 'nope' }).ok).toBe(false);
  });

  it('the API refuses what the check refuses, and nothing is stored', async () => {
    await copy('privacy');
    const before = docRow('privacy');
    const res = await save('privacy', [{ t: 'p', text: 'No email here' }]);
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toContain('support email');
    expect(docRow('privacy')).toEqual(before);
  });

  it('markup typed into a block shows as words, never runs', async () => {
    await copy('terms');
    await save('terms', [{ t: 'p', text: '<script>alert(1)</script> <img src=x onerror=alert(1)> {{supportEmail}}' }]);
    const el = (await pages.terms({ searchParams: Promise.resolve({}) })) as ReactElement;
    const out = html(inner(el) ?? el);
    expect(out).not.toContain('<script>');
    expect(out).not.toMatch(/<img/);
    expect(out).toContain('&lt;script&gt;');
  });

  it('fillTokens leaves an unknown name alone and drops the address with its comma when unset', async () => {
    const v = { ...(await values()), mailingAddress: '' };
    expect(fillTokens('Write to us, {{mailingAddress}}.', v)).toBe('Write to us.');
    expect(fillTokens('{{nope}}', v)).toBe('{{nope}}');
    expect(fillBlocks([{ t: 'ul', items: ['{{businessName}}'] }], v)[0]).toEqual({ t: 'ul', items: [v.businessName] });
  });
});

describe('the API gate', () => {
  it('refuses anyone who is not an admin, another origin, a bad page, and pages the site does not have', async () => {
    session.value = null;
    expect((await copy('terms')).status).toBeGreaterThanOrEqual(401);
    session.value = { user: { role: 'admin' } };
    expect((await apiPost(req('POST', { action: 'copy' }, 'https://evil.example'), ctx('terms'))).status).toBe(403);
    expect((await apiPost(req('POST', { action: 'copy' }), ctx('accessibility'))).status).toBe(404);
    expect((await apiPost(req('POST', { action: 'copy' }), ctx('../x'))).status).toBe(404);
    expect((await apiPost(req('POST', { action: 'nope' }), ctx('terms'))).status).toBe(400);
    expect(docRow('terms')).toBeUndefined();
    // A site that takes orders by message has no Returns or Shipping.
    setSiteKey('testdiner');
    expect((await apiPost(req('POST', { action: 'copy' }), ctx('returns'))).status).toBe(404);
    expect((await apiPost(req('POST', { action: 'copy' }), ctx('shipping'))).status).toBe(404);
    expect((await apiPost(req('POST', { action: 'copy' }), ctx('terms'))).status).toBe(200);
  });

  it('does not exist on publiSH’s own site', async () => {
    setSiteKey('showcase');
    expect((await copy('terms')).status).toBe(404);
    await expect(EditorPage({ params: Promise.resolve({ page: 'terms' }) })).rejects.toThrow('NOT_FOUND');
  });

  it('a locked site cannot copy, edit or restore, shows the ready-made page, and can still go back', async () => {
    await copy('terms');
    await save('terms', [{ t: 'p', text: 'Mine {{supportEmail}}' }]);
    (SITES['4u3d'] as { policyLock?: string }).policyLock = 'shops';
    expect((await copy('returns')).status).toBe(403);
    expect((await save('terms', [{ t: 'p', text: 'x {{supportEmail}}' }])).status).toBe(403);
    expect(await show('terms')).not.toContain('Mine');
    expect((await apiDelete(req('DELETE'), ctx('terms'))).status).toBe(200);
  });
});

describe('without migration 0078', () => {
  it('the pages show the ready-made policy and nothing throws', async () => {
    sqlite.exec('DROP TABLE policy_docs; DROP TABLE policy_doc_versions;');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await getPolicyDoc(db(), 'terms')).toBeNull();
    expect(await show('terms')).toContain('Orders and prices');
    expect(await show('privacy')).toContain('What we collect');
    spy.mockRestore();
  });
});

describe('what the owner is told', () => {
  it('a part the site gained after the copy is named; one the copy already had is not', async () => {
    await copy('privacy');
    expect(await policyNotices(db(), (await getPolicyDoc(db(), 'privacy'))!)).toEqual([]);
    lists.list = { on: true, changedAt: '2026-12-10' };
    vi.stubEnv('AUTH_GOOGLE_ID', 'id');
    vi.stubEnv('AUTH_GOOGLE_SECRET', 's');
    const n = await policyNotices(db(), (await getPolicyDoc(db(), 'privacy'))!);
    expect(n).toHaveLength(1);
    expect(n[0].text).toContain('an email list');
    expect(n[0].text).toContain('Google sign-in');
    expect(n[0].text).toContain('doesn\'t mention them');
  });

  it('a newer ready-made version is named by its date', async () => {
    await copy('privacy');
    sqlite.prepare("UPDATE policy_docs SET based_on_date = '2020-01-01' WHERE page = 'privacy'").run();
    const n = await policyNotices(db(), (await getPolicyDoc(db(), 'privacy'))!);
    expect(n.map((x) => x.kind)).toEqual(['ready-made']);
    expect(n[0].text).toContain(POLICY_WORDING[SITES['4u3d'].businessKind as 'shops'].updated);
  });
});

describe('Admin → Policies', () => {
  it('lists the pages with their state, and the editor page shows a copy’s text', async () => {
    const t = text((await PoliciesPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(t).toContain('Your own wording');
    expect(t).toContain('Ready-made');
    await copy('terms');
    expect(text((await PoliciesPage({ searchParams: Promise.resolve({}) })) as ReactElement)).toContain('Your own copy, saved');
    const editor = html((await EditorPage({ params: Promise.resolve({ page: 'terms' }) })) as ReactElement);
    expect(editor).toContain('Back to ready-made');
    expect(editor).toContain('Saved versions');
    // A page without a copy offers to make one, with the warning behind the button.
    const none = html((await EditorPage({ params: Promise.resolve({ page: 'privacy' }) })) as ReactElement);
    expect(none).toContain('Make my own copy');
  });
});
