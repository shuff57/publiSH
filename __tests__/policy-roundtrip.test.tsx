// The spike for slice 2 (docs/policy-picker-design.md): "Make my own copy" turns the ready-made page into
// blocks. Rendering those blocks (details filled in) must read exactly as the page itself, for every site,
// pack, page and feature combination. If a page gains markup the converter cannot carry, this fails first.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
const state = vi.hoisted(() => ({ list: { on: false, changedAt: null as string | null }, classes: { on: false, changedAt: null as string | null }, linkCalls: 0 }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
// next/link is a client reference on the server: calling it throws. The converter must never call it.
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => {
    state.linkCalls++;
    return <a href={href}>{children}</a>;
  },
}));
vi.mock('@/lib/newsletter', async (orig) => ({ ...(await orig<typeof import('@/lib/newsletter')>()), listPolicy: async () => state.list }));
vi.mock('@/lib/classes-policy', async (orig) => ({ ...(await orig<typeof import('@/lib/classes-policy')>()), classesPolicy: async () => state.classes }));

const { MakerReturns, ShopReturns } = await import('@/components/policies/ReturnsBody');
const { MakerTerms, ShopTerms } = await import('@/components/policies/TermsBody');
const { PrivacyBody, loadPrivacyData } = await import('@/components/policies/PrivacyBody');
const { ShippingBody, shippingRate } = await import('@/components/policies/ShippingBody');
const { default: PolicyBlocks } = await import('@/components/policies/PolicyBlocks');
const { default: LegalPage } = await import('@/components/LegalPage');
const { readyMadeBlocks, tokenValues } = await import('@/lib/policy-ready-made');
const { fillBlocks } = await import('@/lib/policy-blocks');
const { withPolicyTokens, LEGAL, hasOrderPolicies } = await import('@/lib/legal');
const { getSitePolicy, pickPolicyKind } = await import('@/lib/privacy-policy');
const { getSettings } = await import('@/lib/catalog');
const { BUSINESS_KINDS } = await import('@/lib/privacy-kinds');
const { elementToBlocks } = await import('@/lib/policy-convert');
const { setSiteKey, site } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
const { shopWords } = await import('@/lib/shop-words');

const db = () => d1(sqlite);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  state.list = { on: false, changedAt: null };
  state.classes = { on: false, changedAt: null };
  state.linkCalls = 0;
  for (const k of ['AUTH_GOOGLE_ID', 'AUTH_GOOGLE_SECRET', 'AUTH_LHD_ID', 'AUTH_LHD_SECRET']) delete process.env[k];
});
afterEach(() => {
  setSiteKey(undefined);
  vi.unstubAllEnvs();
});

/** What a reader sees: one line per heading, paragraph and list item, with the marks and the page's own title and date left out. */
function lines(el: ReactElement): string[] {
  return renderToStaticMarkup(el)
    .replace(/<h1[\s\S]*?<\/h1>/g, '')
    .replace(/<\/(p|li|h2)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^Last updated /.test(l));
}

/** The page's own body, rendered for real. */
async function real(page: 'privacy' | 'terms' | 'returns' | 'shipping'): Promise<ReactElement> {
  const policy = await getSitePolicy(db());
  const maker = site().shopWords === 'menu';
  if (page === 'privacy') return PrivacyBody(await loadPrivacyData(db(), policy, null));
  if (page === 'terms') return maker ? MakerTerms() : ShopTerms({ kind: policy.kind, preview: false });
  if (page === 'returns') return maker ? MakerReturns() : ShopReturns();
  const s = await getSettings(db());
  return ShippingBody({ maker, items: shopWords(site()).items[1], rate: shippingRate(s), pickupEnabled: s.pickupEnabled, pickupNote: s.pickupNote });
}

async function copyLines(page: 'privacy' | 'terms' | 'returns' | 'shipping'): Promise<string[]> {
  const { blocks } = await readyMadeBlocks(db(), page);
  const values = await tokenValues(db());
  return lines(<LegalPage title="x"><PolicyBlocks blocks={fillBlocks(blocks, values)} /></LegalPage>);
}

type Loose = { showcase?: boolean; legal: Record<string, unknown> };
const SITE_DATA = SITES as unknown as Record<string, Loose>;
const SHOP_SITES = Object.keys(SITE_DATA).filter((k) => !SITE_DATA[k].showcase);

describe('a copy reads exactly as the ready-made page', () => {
  for (const key of SHOP_SITES) {
    for (const kind of BUSINESS_KINDS) {
      it(`${key}, ${kind} pack, plain`, async () => {
        setSiteKey(key as never);
        await pickPolicyKind(db(), kind);
        for (const page of ['privacy', 'terms', 'returns', 'shipping'] as const) {
          if ((page === 'returns' || page === 'shipping') && !hasOrderPolicies()) continue;
          expect(await copyLines(page), `${key} ${kind} ${page}`).toEqual(lines(await real(page)));
        }
        // The converter never called next/link.
        const before = state.linkCalls;
        await readyMadeBlocks(db(), 'terms');
        expect(state.linkCalls).toBe(before);
      });
    }
  }

  it('with every optional part on: LeftHandDev and Google, email list, bookings, contact copy, pickup', async () => {
    vi.stubEnv('AUTH_LHD_ID', 'id');
    vi.stubEnv('AUTH_LHD_SECRET', 's');
    vi.stubEnv('AUTH_GOOGLE_ID', 'id');
    vi.stubEnv('AUTH_GOOGLE_SECRET', 's');
    state.list = { on: true, changedAt: '2026-12-01' };
    state.classes = { on: true, changedAt: '2026-12-01' };
    db().prepare('UPDATE shop_settings SET pickup_enabled = 1, pickup_note = ?, shipping_flat = 6, free_shipping_over = 80').bind('Ask at the side door.').run();
    for (const key of SHOP_SITES) {
      setSiteKey(key as never);
      for (const page of ['privacy', 'terms', 'returns', 'shipping'] as const) {
        if ((page === 'returns' || page === 'shipping') && !hasOrderPolicies()) continue;
        expect(await copyLines(page), `${key} ${page}`).toEqual(lines(await real(page)));
      }
    }
    setSiteKey('3d4u');
    const t = (await copyLines('shipping')).join('\n');
    expect(t).toContain('Ask at the side door.');
    expect(t).toContain('flat $6 per order, and free on orders of $80 or more');
  });

  it('with the mailing address set, the address reads as on the page; unset it is left out with its comma', async () => {
    setSiteKey('3d4u');
    const original = SITE_DATA['3d4u'].legal.mailingAddress;
    try {
      SITE_DATA['3d4u'].legal.mailingAddress = '12 Elm St, Chico, CA 95926';
      expect(await copyLines('terms')).toEqual(lines(await real('terms')));
      expect((await copyLines('terms')).join('\n')).toContain('12 Elm St, Chico, CA 95926');
      SITE_DATA['3d4u'].legal.mailingAddress = '[Mailing address: still to come]';
      expect(await copyLines('terms')).toEqual(lines(await real('terms')));
      expect((await copyLines('terms')).join('\n')).not.toMatch(/\[Mailing|, \.|\{\{/);
    } finally {
      SITE_DATA['3d4u'].legal.mailingAddress = original;
    }
  });
});

describe('tokens', () => {
  it('a copy keeps the site’s details as tokens, so a later change flows in', async () => {
    setSiteKey('3d4u');
    const { blocks } = await readyMadeBlocks(db(), 'terms');
    const all = JSON.stringify(blocks);
    expect(all).toContain('{{supportEmail}}');
    expect(all).toContain('{{businessName}}');
    expect(all).toContain('{{damageReportDays}}');
    expect(all).toContain('{{pickupHoldDays}}');
    expect(all).not.toContain(LEGAL.supportEmail);
    expect(all).not.toContain('https://');
    const shipping = JSON.stringify((await readyMadeBlocks(db(), 'shipping')).blocks);
    expect(shipping).toContain('{{shippingRate}}');
    expect(shipping).toContain('{{inStockShipDays}}');
  });

  it('two details with the same number never mix: each keeps its own token', async () => {
    setSiteKey('3d4u');
    const l = SITE_DATA['3d4u'].legal as Record<string, number>;
    const saved = [l.damageReportDays, l.pickupHoldDays, l.inStockShipDays];
    try {
      l.damageReportDays = 14;
      l.pickupHoldDays = 14;
      l.inStockShipDays = 14;
      const { blocks } = await readyMadeBlocks(db(), 'terms');
      const text = JSON.stringify(blocks);
      expect(text).toContain('{{damageReportDays}}');
      expect(text).toContain('{{pickupHoldDays}}');
      // Change one detail afterwards: only its token moves.
      l.damageReportDays = 7;
      const filled = JSON.stringify(fillBlocks(blocks, await tokenValues(db())));
      expect(filled).toContain('within 7 days');
      expect(filled).toContain('held for 14 days');
    } finally {
      [l.damageReportDays, l.pickupHoldDays, l.inStockShipDays] = saved;
    }
  });

  it('token mode ends when the call does, even after an error, and refuses an async function', () => {
    setSiteKey('3d4u');
    expect(() => withPolicyTokens(() => { throw new Error('boom'); })).toThrow('boom');
    expect(LEGAL.supportEmail).not.toContain('{{');
    expect(() => withPolicyTokens((async () => 1) as unknown as () => number)).toThrow(/synchronous/);
    expect(LEGAL.supportEmail).not.toContain('{{');
    expect(() => withPolicyTokens(() => withPolicyTokens(() => 1))).toThrow(/already on/);
    expect(LEGAL.supportEmail).not.toContain('{{');
  });
});

describe('the converter is strict', () => {
  const body = (el: ReactElement) => withPolicyTokens(() => elementToBlocks(el));
  it('carries the tags the policies use, links, bold and italic', () => {
    const blocks = body(<LegalPage title="t"><h2 id="x-1">Head</h2><p>One <strong>two</strong> <em>three</em> <a href="https://example.com/a">four</a> <code>c</code></p><ul><li>a</li>{false}<li>b</li></ul></LegalPage>);
    expect(blocks).toEqual([
      { t: 'h2', text: 'Head', id: 'x-1' },
      { t: 'p', text: 'One **two** *three* [four](https://example.com/a) c' },
      { t: 'ul', items: ['a', 'b'] },
    ]);
  });
  it('throws on anything it cannot carry', () => {
    const bad: ReactElement[] = [
      <LegalPage key={0} title="t"><table /></LegalPage>,
      <LegalPage key={1} title="t"><p>a <img src="x" /></p></LegalPage>,
      <LegalPage key={2} title="t"><p>2 * 3</p></LegalPage>,
      <LegalPage key={3} title="t"><p>see [x](/y) here</p></LegalPage>,
      <LegalPage key={4} title="t"><p><a href="javascript:alert(1)">x</a></p></LegalPage>,
      <LegalPage key={5} title="t"><ul><li>a<ul><li>b</li></ul></li></ul></LegalPage>,
      <LegalPage key={6} title="t">loose words</LegalPage>,
      <LegalPage key={7} title="t"><p role="note">preview</p></LegalPage>,
    ];
    for (const el of bad) expect(() => body(el)).toThrow(/policy-convert/);
  });
});
