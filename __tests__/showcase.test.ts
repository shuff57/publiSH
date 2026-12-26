// publiSH's template demos (lib/showcase.ts). They ship in the same build as every site, so they
// must never show on a real site, and the demo Worker must serve nothing but the demos.
import { afterEach, describe, expect, it } from 'vitest';
import { SITES } from '@/lib/sites';
import { setSiteKey } from '@/lib/site';
import { PUBLISH_GALLERY, SHOWCASE_NOT_FOUND_PATH, showcaseAllows, showcaseGate, showcaseRequest, withShowcaseAnalytics } from '@/lib/showcase';
import { publishMetadata } from '@/components/showcase/PublishPage';
import { TEMPLATES, templateDoc } from '@/components/site-sections/templates';
import { hasSampleMenu, sampleShopData } from '@/components/site-sections/sample-shop';
import Demo from '@/app/demo/[key]/page';
import ViewTemplate from '@/app/demo/[key]/view/page';
import SandboxEdit from '@/app/demo/[key]/edit/page';
import SandboxCanvas from '@/app/demo/[key]/canvas/page';
import { PUBLISH_PAGES } from '@/components/showcase/publish-pages';
import { validateDoc } from '@/lib/builder/validate';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { readFileSync } from 'node:fs';

afterEach(() => {
  globalThis.__SITE_KEY__ = undefined;
  delete process.env.SITE;
});

const run = (key: string, search: Record<string, string> = {}) => Demo({ params: Promise.resolve({ key }), searchParams: Promise.resolve(search) });
const is404 = (e: unknown) => String((e as { digest?: string })?.digest ?? '').includes('404');

describe('the demos stay on the demo Worker', () => {
  it('only the showcase entry is a showcase', () => {
    for (const s of Object.values(SITES)) expect(!!(s as { showcase?: boolean }).showcase, s.key).toBe(s.key === 'showcase');
  });

  it('a real site answers /demo/<template> with a 404', async () => {
    for (const key of [undefined, '4u3d', 'example']) {
      setSiteKey(key);
      const err = await run('kiln').then(() => null, (e) => e);
      expect(is404(err), String(key)).toBe(true);
    }
  });

  it('the demo Worker renders every template, and a 404 for anything else', async () => {
    setSiteKey('showcase');
    for (const t of TEMPLATES) expect(await run(t.key), t.key).toBeTruthy();
    expect(is404(await run('nope').then(() => null, (e) => e))).toBe(true);
  });
});

describe('what the demo Worker lets through', () => {
  it('publiSH’s pages, the demos and their viewer, and the files they load', () => {
    for (const p of ['/', '/templates', '/templates/', '/pricing', '/start', '/hosted-sites', '/hosted-sites/', '/demo/kiln', '/demo/kiln/', '/demo/kiln/view', '/demo/kiln/edit', '/demo/kiln/canvas', '/_next/static/chunks/a.js', '/templates/photos/honeycomb.webp', '/templates/cards/kiln.webp']) expect(showcaseAllows(p), p).toBe(true);
  });

  // '/admin' itself is publiSH's own owner page (__tests__/publish-owner.test.tsx); nothing under it is open.
  it('nothing of the shop, the admin or the API', () => {
    for (const p of ['/admin/', '/admin/pieces', '/admin/pages/home', '/api/auth/session', '/checkout', '/cart', '/maker', '/demo', '/demo/a/b', '/demo/kiln/admin', '/builder/home', '/whats-new/x.mp4', '/faq']) {
      expect(showcaseAllows(p), p).toBe(false);
      const r = showcaseGate(new Request(`https://publish.lefthanddev.com${p}`));
      // The admin, the API and /demo still go to the gallery; any other address that is no page of publiSH's is its 404 (below).
      if (/^\/(admin|api|demo)(\/|$)/.test(p)) {
        expect(r!.status, p).toBe(302);
        expect(r!.headers.get('location')).toBe(PUBLISH_GALLERY);
      } else {
        expect(r, p).toBeNull();
        expect(new URL(showcaseRequest(new Request(`https://publish.lefthanddev.com${p}`)).url).pathname, p).toBe(SHOWCASE_NOT_FOUND_PATH);
      }
    }
  });

  // UX review 2026-12-18: /zzz and /pricing/foo used to redirect to /templates and answer 200, so a typo looked like a page.
  it('an unknown page address is publiSH’s own 404 at that address, not a redirect to Templates', () => {
    for (const p of ['/zzz', '/pricing/foo', '/start/now', '/terms/x']) {
      const req = new Request(`https://publish.lefthanddev.com${p}?a=1`);
      expect(showcaseAllows(p), p).toBe(false);
      expect(showcaseGate(req), p).toBeNull();
      const inner = showcaseRequest(req);
      expect(new URL(inner.url).pathname, p).toBe(SHOWCASE_NOT_FOUND_PATH);
      expect(new URL(inner.url).search, p).toBe('');
      expect(inner.method).toBe('GET');
    }
    // The real pages are untouched, and so are POSTs and the machine addresses.
    for (const p of ['/', '/pricing', '/pricing/', '/start', '/templates', '/join', '/makers']) {
      const req = new Request(`https://publish.lefthanddev.com${p}`);
      expect(showcaseRequest(req), p).toBe(req);
    }
    const post = new Request('https://publish.lefthanddev.com/zzz', { method: 'POST' });
    expect(showcaseRequest(post)).toBe(post);
    // ...and a POST (or any non-page method) to an unknown address is still refused by the gate (405), never passed on to the
    // app: on this Worker the shop's own routes must not run. (The gate answers every method but GET and HEAD first.)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      for (const p of ['/zzz', '/checkout', '/cart', '/account']) {
        const r = showcaseGate(new Request(`https://publish.lefthanddev.com${p}`, { method }));
        expect(r, `${method} ${p}`).not.toBeNull();
        expect(r!.status, `${method} ${p}`).toBe(405);
      }
    }
    // HEAD is a page request like GET.
    expect(showcaseGate(new Request('https://publish.lefthanddev.com/zzz', { method: 'HEAD' }))).toBeNull();
  });

  it('answers a demo page’s prefetch of a page it does not have with nothing', () => {
    const r = showcaseGate(new Request('https://publish.lefthanddev.com/custom?_rsc=x', { headers: { RSC: '1' } }))!;
    expect(r.status).toBe(204);
  });

  it('reads only', () => {
    expect(showcaseGate(new Request('https://x.test/demo/kiln', { method: 'POST' }))!.status).toBe(405);
    expect(showcaseGate(new Request('https://x.test/demo/kiln'))).toBeNull();
  });
});

describe('sample products', () => {
  it('every template with a menu card has products of its own', () => {
    for (const t of TEMPLATES) {
      const types = templateDoc(t.key, 'X').sections.map((s) => s.type);
      if (types.includes('menuCard')) expect(hasSampleMenu(t.key), t.key).toBe(true);
    }
  });

  it('are made up: the sample business’s name, no reviews, photos from the templates', () => {
    const d = sampleShopData('pantry', 'Hive & Hearth');
    expect(d.brand).toBe('Hive & Hearth');
    expect(d.sample).toBe(true);
    expect(d.quotes).toEqual([]);
    expect(d.view!.pieces.length).toBeGreaterThan(2);
    for (const p of d.view!.pieces) expect(p.images[0]).toMatch(/^\/templates\/photos\/[a-z-]+\.webp$/);
  });

  it('every template has a sample business', () => {
    for (const t of TEMPLATES) expect(t.sample, t.key).toBeTruthy();
  });
});

describe('publiSH’s own pages', () => {
  const IMAGE_URL = /^\/templates\/(photos|cards|publish)\/[a-z0-9-]+\.webp$/;

  it('every design is a valid page, built from real sections, with pictures that exist', () => {
    for (const p of Object.values(PUBLISH_PAGES)) {
      expect(p.designs.length, p.key).toBeGreaterThanOrEqual(2);
      for (const d of p.designs) {
        const doc = { version: 1, sections: d.sections };
        expect(() => validateDoc(doc, SECTION_DEFS, { strict: true, isImageUrl: (u) => IMAGE_URL.test(u), kind: p.kind }), `${p.key}/${d.id}`).not.toThrow();
        for (const m of JSON.stringify(d.sections).matchAll(/"(\/templates\/[^"]+)"/g)) expect(readFileSync(`public${m[1]}`).length, m[1]).toBeGreaterThan(1000);
      }
      // Designs are named after the templates they follow, and differ in structure, not only in style.
      const shapes = p.designs.map((d) => d.sections.map((s) => s.type).join(','));
      expect(new Set(shapes).size, p.key).toBe(shapes.length);
      for (const d of p.designs) expect(TEMPLATES.some((t) => t.label === d.label), `${p.key}/${d.id} ${d.label}`).toBe(true);
    }
  });

  it('the template viewer is a 404 on a real site', async () => {
    setSiteKey('4u3d');
    const err = await ViewTemplate({ params: Promise.resolve({ key: 'kiln' }), searchParams: Promise.resolve({}) }).then(() => null, (e) => e);
    expect(is404(err)).toBe(true);
  });
});

describe('helping people find publiSH', () => {
  it('serves robots.txt and a sitemap of its own pages', async () => {
    const robots = showcaseGate(new Request('https://publish.lefthanddev.com/robots.txt'))!;
    expect(await robots.text()).toContain('Sitemap: https://publish.lefthanddev.com/sitemap.xml');
    const map = await showcaseGate(new Request('https://publish.lefthanddev.com/sitemap.xml'))!.text();
    for (const p of ['/', '/templates', '/pricing', '/start']) expect(map).toContain(`<loc>https://publish.lefthanddev.com${p}</loc>`);
    expect(map).not.toContain('/demo/');
  });

  it('every page has its own share picture and canonical address', () => {
    for (const k of ['home', 'templates', 'pricing', 'start'] as const) {
      const m = publishMetadata(k);
      const img = (m.openGraph!.images as { url: string }[])[0].url;
      expect(img).toMatch(/^https:\/\/publish\.lefthanddev\.com\/templates\/publish\/share-[a-z]+\.jpg$/);
      expect(readFileSync(`public${new URL(img).pathname}`).length).toBeGreaterThan(10000);
      expect(m.alternates!.canonical).toMatch(/^https:\/\/publish\.lefthanddev\.com\//);
    }
  });

  it('allows Cloudflare’s visitor counts on publiSH’s pages, adding only those two sources', () => {
    const csp = "default-src 'self'; script-src 'self' 'unsafe-inline' https://js.stripe.com; connect-src 'self' https://api.stripe.com; frame-ancestors 'self'";
    const out = withShowcaseAnalytics(new Response('x', { headers: { 'content-security-policy': csp } })).headers.get('content-security-policy')!;
    expect(out).toContain("script-src 'self' 'unsafe-inline' https://js.stripe.com https://static.cloudflareinsights.com;");
    expect(out).toContain("connect-src 'self' https://api.stripe.com https://cloudflareinsights.com;");
    expect(out).toContain("frame-ancestors 'self'");
  });

  it('real sites keep their policy: the worker adds the counts only on the showcase', () => {
    const worker = readFileSync('custom-worker.js', 'utf8');
    const showcaseBranch = worker.slice(worker.indexOf('if (site().showcase) {\n      const res'), worker.indexOf('// What’s new videos') > 0 ? worker.indexOf('// What’s new videos') : worker.indexOf("// What's new videos"));
    expect(showcaseBranch).toContain('withShowcaseAnalytics(');
    expect(worker.split('withShowcaseAnalytics(').length - 1).toBe(1);
  });
});

describe('the editor sandbox', () => {
  it('is a 404 on a real site, editor and preview alike', async () => {
    setSiteKey('4u3d');
    for (const page of [SandboxEdit({ params: Promise.resolve({ key: 'kiln' }), searchParams: Promise.resolve({}) }), SandboxCanvas({ params: Promise.resolve({ key: 'kiln' }), searchParams: Promise.resolve({}) })]) {
      expect(is404(await page.then(() => null, (e) => e))).toBe(true);
    }
  });

  it('opens for every template on the showcase, and not for unknown ones', async () => {
    setSiteKey('showcase');
    for (const t of TEMPLATES) {
      expect(await SandboxEdit({ params: Promise.resolve({ key: t.key }), searchParams: Promise.resolve({}) }), t.key).toBeTruthy();
      expect(await SandboxCanvas({ params: Promise.resolve({ key: t.key }), searchParams: Promise.resolve({}) }), t.key).toBeTruthy();
    }
    expect(is404(await SandboxEdit({ params: Promise.resolve({ key: 'nope' }), searchParams: Promise.resolve({}) }).then(() => null, (e) => e))).toBe(true);
  });
});

describe('Running on publiSH', () => {
  it('shows 4U3D on Home and links to the public directory', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { default: RunningOn } = await import('@/components/showcase/RunningOn');
    const html = renderToStaticMarkup(RunningOn());
    expect(html).toContain('href="https://4u3d.lefthanddev.com"');
    expect(html).toContain(SITES['4u3d'].description);
    expect(html).toContain('Opening soon');
    expect(html).toContain('href="/hosted-sites"');
    expect(readFileSync('public/templates/publish/4u3d-logo.svg', 'utf8')).toContain('<svg');
    const page = readFileSync('components/showcase/PublishPage.tsx', 'utf8');
    expect(page).toContain("{pageKey === 'home' && <RunningOn />}");
  });
});

describe('Hosted sites', () => {
  it('shows the public shop card and is in the sitemap', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { default: HostedSites } = await import('@/components/showcase/HostedSites');
    const { showcaseSitemap } = await import('@/lib/showcase');
    const html = renderToStaticMarkup(HostedSites({ makers: false }));
    expect(html).toMatch(/<a(?=[^>]*href="\/hosted-sites")(?=[^>]*aria-current="page")/);
    expect(html).toContain('<h1>Hosted sites</h1>');
    expect(html).toContain('href="https://4u3d.lefthanddev.com"');
    expect(html).toContain('Visit 4U3D');
    expect(html).not.toContain('href="/admin');
    expect(showcaseSitemap()).toContain('<loc>https://publish.lefthanddev.com/hosted-sites</loc>');
  });
});
