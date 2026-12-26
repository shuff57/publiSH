// Two gaps from the fourth editor UX council (2026-12-19): Get started labels floating between fields, and the long
// workers.dev host on the Pages list and the Published strip. Source-level checks: jsdom cannot start in this repo.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { liveUrl, publishedMessage, shownAddress } from '@/components/builder/publish-message';
import { pageMeta } from '@/components/site-sections/page-status';
import { ownDomainHost } from '@/lib/site-domain';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
/** A CSS rule's body for an exact selector, from the start of a line. */
const rule = (css: string, sel: string) => {
  const m = new RegExp(`^${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'm').exec(css);
  if (!m) throw new Error(`no rule ${sel}`);
  return m[1];
};
const px = (body: string, prop: string) => [...new RegExp(`(?:^|[;\\s])${prop}:\\s*([^;]+);`).exec(body)![1].matchAll(/(\d+)px/g)].map((m) => Number(m[1]));

describe('1. Get started: each label hangs on its own field', () => {
  const gs = read('components/admin-ui/GetStarted.module.css');
  const admin = read('app/(admin)/admin/admin-ui.module.css');
  const labelGap = px(rule(admin, '.field'), 'gap')[0];

  it('puts clearly more room between field groups than between a label and its field', () => {
    const groupGap = px(rule(gs, '.fieldset'), 'gap')[0];
    expect(labelGap).toBeLessThanOrEqual(8);
    expect(groupGap).toBeGreaterThanOrEqual(labelGap * 2.5);
  });

  it('keeps the same room between paired fields once they stack on a phone', () => {
    const [rowGap] = px(rule(gs, '.two'), 'gap');
    expect(rowGap).toBe(px(rule(gs, '.fieldset'), 'gap')[0]);
  });

  it('ties each list cell’s label to its own input, with more room between cells', () => {
    const cell = rule(gs, '.cell');
    expect(cell).toMatch(/flex-direction:\s*column/);
    const cellGap = px(cell, 'gap')[0];
    expect(cellGap).toBe(labelGap);
    expect(px(rule(gs, '.row'), 'gap')[0]).toBeGreaterThan(cellGap);
  });

  it('leaves the shared admin field styles as they were', () => {
    expect(rule(admin, '.field')).toContain('gap: 7px');
    expect(rule(admin, '.section')).toContain('gap: 18px');
  });
});

describe('2. The site’s address is named only when it is the site’s own domain', () => {
  it('names a client’s domain and the platform’s own public domains, never our working addresses', () => {
    expect(ownDomainHost('https://www.example.com')).toBe('www.example.com');
    expect(ownDomainHost('https://example.com/')).toBe('example.com');
    expect(ownDomainHost('https://lefthanddev.com')).toBe('lefthanddev.com');
    expect(ownDomainHost('https://juniper-staging.example-account.workers.dev')).toBe('');
    expect(ownDomainHost('https://juniper.lefthanddev.com')).toBe('juniper.lefthanddev.com');
    expect(ownDomainHost('https://publish-demo.pages.dev')).toBe('');
    expect(ownDomainHost('http://localhost:3000')).toBe('');
    expect(ownDomainHost('not a url')).toBe('');
    expect(ownDomainHost(null)).toBe('');
  });

  it('Pages list: the path alone on a working address, the domain and path on the site’s own domain', () => {
    expect(pageMeta('Published', '/maker', { host: ownDomainHost('https://juniper-staging.example-account.workers.dev') })).toBe('Published · /maker');
    expect(pageMeta('Published', '/maker', { host: ownDomainHost('https://www.example.com') })).toBe('Published · www.example.com/maker');
    expect(pageMeta('Published', '/', { host: ownDomainHost('https://www.example.com') })).toBe('Published · www.example.com');
  });

  it('Pages list: takes the host from ownDomainHost and keeps the full address as the row’s tooltip', () => {
    const page = read('app/(admin)/admin/pages/page.tsx');
    expect(page).toContain('const origin = siteDomainUrl() ?? siteOrigin();');
    expect(page).toContain('const host = ownDomainHost(origin);');
    expect(page).not.toMatch(/hostOf\(/);
    expect(page).toContain('address: path && (path ===');
    expect(page).toContain('liveUrl(origin, path)');
    expect(page).toContain("p.isPublished ? '/' + p.slug : null");
    expect(read('components/admin-ui/PagePicker.tsx')).toContain('<small title={p.address}>{p.meta}</small>');
  });

  it('Published strip: "Home is live." on a working address, the domain on the site’s own; the link keeps the full URL', () => {
    const staging = liveUrl('https://juniper-staging.example-account.workers.dev', '/');
    expect(shownAddress(staging)).toBe('');
    expect(publishedMessage({ page: 'Home', address: shownAddress(staging), note: 'Visitors see it within a minute.' })).toBe('Published. Home is live. Visitors see it within a minute.');
    expect(shownAddress(liveUrl('https://www.example.com', '/maker'))).toBe('www.example.com/maker');
    expect(shownAddress(null)).toBe('');
    const editor = read('components/builder/Editor.tsx');
    expect(editor).toContain('const address = shownAddress(url);');
    expect(editor).toContain('url ?? props.pagePath;');
    expect(editor).toContain('text: publishedMessage({ page: props.pageName, address, note }), href');
    expect(read('components/builder/SimpleEditor.tsx')).toContain('title={p.receipt.href}>View live page</a>');
  });
});
