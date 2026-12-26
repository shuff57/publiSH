// @vitest-environment happy-dom
// "Take your site with you" as a website (lib/static-export.ts, lib/static-export-run.ts): a page is stripped
// of what needs publiSH, pointed at a copy of its own styles, fonts and photos, and every address is relative.
import { describe, expect, it } from 'vitest';
import {
  pickCandidate, LEFT_OUT, assetFile, cssRefs, exportPaths, pageFile, pageRefs, prepareDoc, readmeText, relPath, rewriteDoc, sameSiteKey, serialize,
} from '@/lib/static-export';
import { buildStaticSite } from '@/lib/static-export-run';

const ORIGIN = 'https://shop.example';
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const page = (body: string, head = '') => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`;

describe('which pages and where they go', () => {
  it('leaves the policy pages out and says which', () => {
    const r = exportPaths(['/', '/maker', '/privacy', '/terms', '/shipping', '/returns', '/accessibility', '/menus/winter']);
    expect(r.paths).toEqual(['/', '/maker', '/menus/winter']);
    expect(r.leftOut).toEqual(['/privacy', '/terms', '/shipping', '/returns', '/accessibility']);
    expect([...LEFT_OUT]).toEqual(expect.arrayContaining(['/privacy', '/terms']));
  });

  it('puts each page in its own folder so any host serves it', () => {
    expect(pageFile('/')).toBe('index.html');
    expect(pageFile('/maker')).toBe('maker/index.html');
    expect(pageFile('/menus/winter/')).toBe('menus/winter/index.html');
  });

  it('writes relative addresses from any depth', () => {
    expect(relPath('index.html', 'assets/css/a.css')).toBe('assets/css/a.css');
    expect(relPath('maker/index.html', 'index.html')).toBe('../index.html');
    expect(relPath('menus/winter/index.html', 'assets/img/x.webp')).toBe('../../assets/img/x.webp');
    expect(relPath('menus/winter/index.html', 'menus/index.html')).toBe('../index.html');
    expect(relPath('assets/css/a.css', 'assets/fonts/f.woff2')).toBe('../fonts/f.woff2');
  });
});

describe('assets', () => {
  it('names a file from its address and type, the same way every time, and apart for different queries', () => {
    expect(assetFile('/_next/static/media/abc.woff2', 'font/woff2')).toMatch(/^assets\/fonts\/abc-[0-9a-f]{8}\.woff2$/);
    expect(assetFile('/api/images/photo-1', 'image/webp')).toMatch(/^assets\/img\/photo-1-[0-9a-f]{8}\.webp$/);
    expect(assetFile('/x/site.css', 'text/css; charset=utf-8')).toMatch(/^assets\/css\/site-[0-9a-f]{8}\.css$/);
    expect(assetFile('/a.jpg?w=384', 'image/jpeg')).toBe(assetFile('/a.jpg?w=384', 'image/jpeg'));
    expect(assetFile('/a.jpg?w=384', 'image/jpeg')).not.toBe(assetFile('/a.jpg?w=640', 'image/jpeg'));
    expect(assetFile('/weird name!!.PNG', '')).toMatch(/^assets\/img\/weird-name-[0-9a-f]{8}\.png$/);
    expect(assetFile('/noext', 'application/octet-stream')).toMatch(/\.bin$/);
  });

  it('only same-site addresses are copied', () => {
    expect(sameSiteKey('/a.png?w=1', ORIGIN)).toBe('/a.png?w=1');
    expect(sameSiteKey(`${ORIGIN}/b.png`, ORIGIN)).toBe('/b.png');
    expect(sameSiteKey('https://other.example/c.png', ORIGIN)).toBeNull();
    expect(sameSiteKey('data:image/png;base64,AAAA', ORIGIN)).toBeNull();
    expect(sameSiteKey('#top', ORIGIN)).toBeNull();
    expect(sameSiteKey('mailto:a@b.co', ORIGIN)).toBeNull();
  });

  it('finds and rewrites the addresses inside CSS, and leaves data: and #fragments alone', () => {
    const css = `@import "/_next/a.css"; .a{background:url(/img/x.png)} .b{src:url('/f.woff2') format("woff2")} .c{fill:url(#grad)} .d{background:url(data:image/png;base64,AA)}`;
    const c = cssRefs(css);
    expect(c.urls).toEqual(['/_next/a.css', '/img/x.png', '/f.woff2', '#grad', 'data:image/png;base64,AA']);
    const out = c.rewrite((u) => (u.startsWith('/') ? `../${u.slice(1)}` : null));
    expect(out).toContain('@import "../_next/a.css"');
    expect(out).toContain('url("../img/x.png")');
    expect(out).toContain("url('../f.woff2')");
    expect(out).toContain('url(#grad)');
    expect(out).toContain('url(data:image/png;base64,AA)');
  });
});

describe('responsive pictures', () => {
  it('keeps the widest up to 1200 px, else the narrowest wider one', () => {
    const c = (list: string) => list.split(', ').map((x) => ({ url: x.split(' ')[0], desc: x.split(' ')[1] ?? '' }));
    expect(pickCandidate(c('/a?w=384 384w, /a?w=640 640w, /a?w=1080 1080w, /a?w=1920 1920w'))).toBe('/a?w=1080');
    expect(pickCandidate(c('/a?w=1920 1920w, /a?w=3840 3840w'))).toBe('/a?w=1920');
    expect(pickCandidate(c('/a.png'))).toBe('/a.png');
    expect(pickCandidate([])).toBeNull();
  });

  it('a page ends up with one file per picture, in src, with no srcset or sizes', () => {
    const doc = parse(page('<img src="/a?w=384" srcset="/a?w=384 384w, /a?w=1080 1080w, /a?w=3840 3840w" sizes="100vw"><picture><source srcset="/b?w=640 640w, /b?w=1200 1200w" type="image/webp"></picture>'));
    prepareDoc(doc);
    const img = doc.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/a?w=1080');
    expect(img.hasAttribute('srcset')).toBe(false);
    expect(img.hasAttribute('sizes')).toBe(false);
    expect(doc.querySelector('source')?.getAttribute('srcset')).toBe('/b?w=1200');
  });
});

describe('preparing a page', () => {
  it('drops scripts, preloads, dialogs, canonical, share pictures and a noindex', () => {
    const doc = parse(page('<dialog>Not live</dialog><script>x()</script><noscript>n</noscript><p>Hello</p>',
      '<link rel="preload" as="script" href="/a.js"><link rel="canonical" href="https://x/"><meta property="og:image" content="/s.jpg"><meta name="robots" content="noindex"><link rel="stylesheet" href="/a.css">'));
    prepareDoc(doc);
    const html = doc.documentElement.outerHTML;
    expect(html).toContain('Hello');
    expect(html).not.toMatch(/<dialog|<noscript|rel="preload"|canonical|og:image|noindex/);
    expect(html).toContain('rel="stylesheet"');
    // Our own menu script is the only one left.
    expect(doc.querySelectorAll('script')).toHaveLength(1);
  });

  it('turns whatever needs publiSH into a plain note, and counts them', () => {
    const doc = parse(page('<form action="/x"><input></form><div data-lhd-contact="" data-site="a"></div><div data-needs-server="order"><button>Add to cart</button></div><iframe src="https://maps.example"></iframe><p>Keep</p>'));
    const { notes } = prepareDoc(doc);
    expect(notes).toHaveLength(4);
    expect(doc.querySelectorAll('.export-note')).toHaveLength(4);
    expect(doc.querySelector('form, iframe, [data-lhd-contact], [data-needs-server]')).toBeNull();
    expect(doc.body.textContent).toContain('Keep');
    expect(doc.body.textContent).toMatch(/Ordering needs a server/);
  });

  it('removes a preview site’s own chrome', () => {
    const doc = parse(page('<div class="PreviewGuard_tags__x"><button>Preview</button></div><p>Real</p>', '<style>a[href="/cart"]{opacity:.45;cursor:help;}</style><style>.keep{color:red}</style>'));
    prepareDoc(doc);
    expect(doc.body.textContent).not.toContain('Preview');
    expect([...doc.querySelectorAll('style')].some((s) => s.textContent?.includes('cursor:help'))).toBe(false);
    expect([...doc.querySelectorAll('style')].some((s) => s.textContent?.includes('.keep'))).toBe(true);
  });

  it('puts streamed content in place, since the swapping script is gone', () => {
    const doc = parse(page('<div><!--$?--><template id="B:0"></template><p>Loading…</p><!--/$--></div><div hidden id="S:0"><section>The real thing</section></div>'));
    prepareDoc(doc);
    expect(doc.body.textContent).toContain('The real thing');
    expect(doc.body.textContent).not.toContain('Loading');
    expect(doc.getElementById('S:0')).toBeNull();
  });
});

describe('pointing a page at the copy', () => {
  const rewrite = (html: string, path: string, over: Record<string, string | null> = {}) => {
    const doc = parse(html);
    prepareDoc(doc);
    const r = rewriteDoc(doc, {
      path, origin: ORIGIN, pages: new Set(['/', '/maker', '/menus/winter']),
      resolve: (k) => (k in over ? over[k] : `assets/img/${k.replace(/\W+/g, '-')}.webp`),
    });
    return { doc, ...r };
  };

  it('a drop shop’s links that still say /piece/ go to its /product/ pages, which are what the copy holds', () => {
    const doc = parse(page('<a id="a" href="/piece/red-hoodie#photos">A</a><a id="b" href="/product/red-hoodie">B</a><a id="c" href="/piece/gone">C</a>'));
    rewriteDoc(doc, { path: '/', origin: ORIGIN, pages: new Set(['/', '/product/red-hoodie']), resolve: () => null });
    expect(doc.getElementById('a')?.getAttribute('href')).toBe('product/red-hoodie/index.html#photos');
    expect(doc.getElementById('b')?.getAttribute('href')).toBe('product/red-hoodie/index.html');
    expect(doc.getElementById('c')).toBeNull();
  });

  it('makes links to copied pages relative, keeping #fragments, and removes links to pages that are not in the copy', () => {
    const { doc } = rewrite(page('<a id="h" href="/">Home</a><a id="m" href="/maker#bio">Maker</a><a id="w" href="/menus/winter">W</a><a id="c" href="/cart">Cart</a><a id="p" href="/privacy">Privacy</a><a id="a" href="/account">Me</a><a id="x" href="https://other.example/">Out</a><a id="e" href="mailto:a@b.co">Mail</a><a id="t" href="#top">Top</a>'), '/menus/winter');
    expect(doc.getElementById('h')?.getAttribute('href')).toBe('../../index.html');
    expect(doc.getElementById('m')?.getAttribute('href')).toBe('../../maker/index.html#bio');
    expect(doc.getElementById('w')?.getAttribute('href')).toBe('index.html');
    for (const id of ['c', 'p', 'a']) expect(doc.getElementById(id), id).toBeNull();
    expect(doc.getElementById('x')?.getAttribute('href')).toBe('https://other.example/');
    expect(doc.getElementById('e')?.getAttribute('href')).toBe('mailto:a@b.co');
    expect(doc.getElementById('t')?.getAttribute('href')).toBe('#top');
  });

  it('rewrites images, srcset, backgrounds and styles to the copied files, and reports what could not be copied', () => {
    const { doc, missing } = rewrite(
      page('<img src="/a.jpg" srcset="/a.jpg?w=384 384w, /a.jpg?w=640 640w"><div style="background-image:url(/bg.png)"></div><img src="/gone.png"><img src="https://cdn.example/x.png">', '<link rel="stylesheet" href="/s.css">'),
      '/maker', { '/gone.png': null }
    );
    const imgs = doc.querySelectorAll('img');
    // Two widths were offered; the copy keeps the wider one as the picture's one file.
    expect(imgs[0].getAttribute('src')).toBe('../assets/img/-a-jpg-w-640.webp');
    expect(imgs[0].hasAttribute('srcset')).toBe(false);
    expect(doc.querySelector('div')?.getAttribute('style')).toContain('url("../assets/img/-bg-png.webp")');
    expect(doc.querySelector('link[rel=stylesheet]')?.getAttribute('href')).toBe('../assets/img/-s-css.webp');
    expect(missing).toEqual(['/gone.png']);
    expect(imgs[2].getAttribute('src')).toBe('https://cdn.example/x.png');
    expect(pageRefs(doc).length).toBeGreaterThan(3);
  });

  it('keeps the still SVG fragment on a reduced-motion picture source', () => {
    const { doc } = rewrite(
      page('<picture><source media="(prefers-reduced-motion: reduce)" srcset="/templates/filament.svg#still"><img src="/templates/filament.svg"></picture>'),
      '/maker', { '/templates/filament.svg': 'assets/img/filament.svg' },
    );
    expect(doc.querySelector('source')?.getAttribute('srcset')).toBe('../assets/img/filament.svg#still');
    expect(doc.querySelector('img')?.getAttribute('src')).toBe('../assets/img/filament.svg');
  });

  it('serialises a whole document', () => {
    const doc = parse(page('<p>Hi</p>'));
    expect(serialize(doc)).toMatch(/^<!DOCTYPE html>\n<html[\s\S]*<p>Hi<\/p>[\s\S]*<\/html>\n$/);
  });
});

describe('the whole copy', () => {
  const css = `@font-face{font-family:F;src:url(/media/f.woff2) format("woff2")}.hero{background:url(/api/images/hero?w=800)}`;
  const files: Record<string, { type: string; body: string | Uint8Array }> = {
    '/_next/static/css/a.css': { type: 'text/css', body: css },
    '/media/f.woff2': { type: 'font/woff2', body: new Uint8Array([1, 2, 3]) },
    '/api/images/hero?w=800': { type: 'image/webp', body: new Uint8Array([9, 9]) },
    '/api/images/pic': { type: 'image/jpeg', body: new Uint8Array([7]) },
  };
  const pages: Record<string, string | null> = {
    '/': page('<a href="/maker">Maker</a><a href="/privacy">P</a><img src="/api/images/pic"><form></form>', '<link rel="stylesheet" href="/_next/static/css/a.css">'),
    '/maker': page('<a href="/">Home</a><div data-needs-server="order"></div>', '<link rel="stylesheet" href="/_next/static/css/a.css">'),
    '/custom': null,
  };
  const deps = (over: Partial<Parameters<typeof buildStaticSite>[1]> = {}) => ({
    origin: ORIGIN, siteName: 'Shop', parse, now: new Date('2026-12-09T12:00:00Z'),
    fetchPage: async (p: string) => pages[p] ?? null,
    fetchAsset: async (k: string) => (files[k] ? { bytes: typeof files[k].body === 'string' ? new TextEncoder().encode(files[k].body as string) : (files[k].body as Uint8Array), type: files[k].type } : null),
    ...over,
  });

  it('copies pages and every file they use, rewrites the style sheet to its own fonts and pictures, and writes a README', async () => {
    const site = await buildStaticSite(['/', '/maker', '/custom', '/privacy', '/terms'], deps());
    const names = site.entries.map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['index.html', 'maker/index.html', 'README.txt']));
    expect(site.pages).toEqual(['/', '/maker']);
    expect(site.skipped).toEqual(['/custom']);
    const cssName = names.find((n) => n.startsWith('assets/css/'))!;
    const cssText = site.entries.find((e) => e.name === cssName)!.body as string;
    expect(cssText).toMatch(/url\("\.\.\/fonts\/f-[0-9a-f]{8}\.woff2"\)/);
    expect(cssText).toMatch(/url\("\.\.\/img\/hero-[0-9a-f]{8}\.webp"\)/);
    expect(names.filter((n) => n.startsWith('assets/fonts/'))).toHaveLength(1);
    const home = site.entries.find((e) => e.name === 'index.html')!.body as string;
    expect(home).toContain(`href="${cssName}"`);
    expect(home).toMatch(/src="assets\/img\/pic-[0-9a-f]{8}\.jpg"/);
    expect(home).toContain('href="maker/index.html"');
    expect(home).not.toContain('/privacy');
    expect(site.notes['/']).toHaveLength(1);
    expect(site.notes['/maker']).toHaveLength(1);
    const readme = site.entries.find((e) => e.name === 'README.txt')!.body as string;
    expect(readme).toMatch(/\/privacy, \/terms/);
    expect(readme).toMatch(/\/custom: skipped\. A page that is not public yet/);
    expect(readme).toMatch(/Ordering needs a server/);
    expect(readme).toContain('2026-12-09');
  });

  it('reports a file it could not copy and still finishes', async () => {
    const site = await buildStaticSite(['/'], deps({ fetchAsset: async (k) => (k === '/api/images/pic' ? null : deps().fetchAsset(k)) }));
    expect(site.missing).toEqual(['/api/images/pic']);
    expect(site.entries.find((e) => e.name === 'README.txt')!.body as string).toContain('/api/images/pic');
  });

  it('refuses to make an empty copy', async () => {
    await expect(buildStaticSite(['/custom'], deps())).rejects.toThrow(/No page could be copied/);
  });

  it('keeps going when one page fails to load', async () => {
    const site = await buildStaticSite(['/', '/maker'], deps({ fetchPage: async (p) => { if (p === '/maker') throw new Error('network'); return pages[p] ?? null; } }));
    expect(site.pages).toEqual(['/']);
    expect(site.skipped).toEqual(['/maker']);
  });

  it('readme text works with nothing to report', () => {
    const t = readmeText({ siteName: 'S', date: '2026-12-09', pages: ['/'], leftOut: [], skipped: [], notes: {}, missing: [] });
    expect(t).toContain('index.html');
    expect(t).not.toContain('FILES THAT COULD NOT BE COPIED');
  });
});
