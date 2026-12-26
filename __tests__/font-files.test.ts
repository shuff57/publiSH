// A site's own fonts (lib/font-files.ts, /api/admin/fonts, /api/fonts/<file>, SiteTheme.fontFiles): only real web
// fonts by their own bytes, kept in the site's bucket, served from the site as fonts, and named safely in CSS.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Obj = { bytes: Uint8Array; contentType?: string; meta?: Record<string, string>; etag?: string };
const store = new Map<string, Obj>();
const bucket = {
  async put(key: string, bytes: Uint8Array, o: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }) {
    store.set(key, { bytes: new Uint8Array(bytes), contentType: o.httpMetadata?.contentType, meta: o.customMetadata, etag: `e${store.size}` });
  },
  async get(key: string, o?: { onlyIf?: { etagDoesNotMatch?: string } }) {
    gets++;
    const x = store.get(key);
    if (!x) return null;
    const etag = x.etag ?? 'e0';
    const meta = { httpMetadata: { contentType: x.contentType }, httpEtag: `"${etag}"` };
    // R2: a matching If-None-Match gives the metadata only.
    if (o?.onlyIf?.etagDoesNotMatch === etag) return meta;
    return { ...meta, body: new Blob([x.bytes as unknown as BlobPart]).stream() };
  },
  async head(key: string) {
    heads++;
    const x = store.get(key);
    return x ? { httpEtag: `"${x.etag ?? 'e0'}"` } : null;
  },
  async delete(key: string) {
    store.delete(key);
  },
  async list({ prefix }: { prefix: string }) {
    return { truncated: false, objects: [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, size: o.bytes.byteLength, customMetadata: o.meta })) };
  },
};
let session: unknown = { user: { role: 'admin' } };
let gets = 0;
let heads = 0;
vi.mock('@/lib/r2', async (orig) => ({ ...(await orig<typeof import('@/lib/r2')>()), getR2Bucket: () => bucket }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

const fonts = await import('@/lib/font-files');
const api = await import('@/app/api/admin/fonts/route');
const serve = await import('@/app/api/fonts/[file]/route');
const theme = await import('@/lib/site-theme');

beforeEach(() => {
  store.clear();
  gets = 0;
  heads = 0;
  session = { user: { role: 'admin' } };
});

/** A WOFF2 header and table directory with these known-tag indexes (10 glyf and 11 loca carry a second length). */
function woff2(known: number[], extraTag?: string): Uint8Array {
  const dir: number[] = [];
  for (const k of known) {
    dir.push(k, 0x10);
    if (k === 10 || k === 11) dir.push(0x08);
  }
  if (extraTag) dir.push(63, ...[...extraTag].map((c) => c.charCodeAt(0)), 0x20);
  const n = known.length + (extraTag ? 1 : 0);
  const head = new Uint8Array(48);
  head.set([0x77, 0x4f, 0x46, 0x32]); // wOF2
  head[12] = n >> 8;
  head[13] = n & 0xff;
  const out = new Uint8Array([...head, ...dir, ...new Array(64).fill(0)]);
  // The header's length is the whole file; 64 bytes of compressed tables follow the directory.
  new DataView(out.buffer).setUint32(8, out.length);
  new DataView(out.buffer).setUint32(20, 64);
  return out;
}
/** A WOFF header with these table tags in its directory (20 bytes each from byte 44). */
function woff(tags: string[]): Uint8Array {
  const b = new Uint8Array(44 + tags.length * 20 + 16);
  b.set([0x77, 0x4f, 0x46, 0x46]); // wOFF
  b[12] = tags.length >> 8;
  b[13] = tags.length & 0xff;
  new DataView(b.buffer).setUint32(8, b.length);
  tags.forEach((t, i) => b.set([...t].map((c) => c.charCodeAt(0)), 44 + i * 20));
  return b;
}
const STATIC_WOFF2 = woff2([0, 1, 2, 3, 4, 5, 6, 7, 10, 11], 'ZZZZ');
const VARIABLE_WOFF2 = woff2([0, 1, 10, 11, 47, 48]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
const ttf = new Uint8Array(readFileSync(path.join('node_modules/next/dist/compiled/@vercel/og', readdirSync('node_modules/next/dist/compiled/@vercel/og').find((f) => f.endsWith('.ttf'))!)));
const OTF = new Uint8Array([0x4f, 0x54, 0x54, 0x4f, 0, 1, 0, 0, 0, 0, 0, 0, 0x43, 0x46, 0x46, 0x20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

describe('what a font file is', () => {
  it('is read from its own first bytes', () => {
    expect(fonts.sniffFont(STATIC_WOFF2)).toBe('woff2');
    expect(fonts.sniffFont(woff(['cmap']))).toBe('woff');
    expect(fonts.sniffFont(ttf)).toBe('truetype');
    expect(fonts.sniffFont(OTF)).toBe('opentype');
    for (const bad of [PNG, new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), new TextEncoder().encode('<script>alert(1)</script>'), new Uint8Array([0x77, 0x4f, 0x46]), new Uint8Array(0)])
      expect(fonts.sniffFont(bad)).toBeNull();
  });

  it('a variable font (it has an fvar table) is drawn at every weight; one without, at one weight', () => {
    expect(fonts.fontTables(STATIC_WOFF2)).toEqual(['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'glyf', 'loca', 'ZZZZ']);
    expect(fonts.isVariableFont(STATIC_WOFF2)).toBe(false);
    expect(fonts.isVariableFont(VARIABLE_WOFF2)).toBe(true);
    expect(fonts.isVariableFont(woff(['cmap', 'fvar', 'glyf']))).toBe(true);
    expect(fonts.isVariableFont(woff(['cmap', 'glyf']))).toBe(false);
    expect(fonts.fontTables(ttf)?.length).toBeGreaterThan(5);
    expect(fonts.isVariableFont(ttf)).toBe(false);
    // A truncated file is no font at all (its length no longer matches), and no crash.
    expect(fonts.fontTables(VARIABLE_WOFF2.slice(0, 50))).toBeNull();
  });

  it('names: only a stored web-font file name, and a family name that can’t break out of CSS', () => {
    for (const ok of ['a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4.woff2', 'abcdefabcdef.woff']) expect(fonts.FONT_FILE.test(ok), ok).toBe(true);
    for (const bad of ['../x.woff2', 'abcdefabcdef.ttf', 'abcdefabcdef.otf', 'ABCDEFABCDEF.woff2', 'abc.woff2', 'abcdefabcdef.woff2?x', 'abcdefabcdef.woff2/']) expect(fonts.FONT_FILE.test(bad), bad).toBe(false);
    expect(fonts.cleanFamily('  Caveat   Brush ')).toBe('Caveat Brush');
    expect(fonts.cleanFamily('JetBrains-Mono 2')).toBe('JetBrains-Mono 2');
    for (const bad of ['', ' ', 'X"; } body { display:none', "X'", 'X;', 'X\\61', 'x'.repeat(41), '-x', 42, null]) expect(fonts.cleanFamily(bad), String(bad)).toBeNull();
    expect(fonts.fontFaceCss({ file: 'abcdefabcdef.woff2', family: 'Caveat', variable: true })).toBe(
      '@font-face{font-family:"Caveat";src:url(/api/fonts/abcdefabcdef.woff2) format("woff2");font-weight:1 1000;font-stretch:50% 200%;font-display:swap}'
    );
    expect(fonts.fontFaceCss({ file: 'abcdefabcdef.woff', family: 'Plain' })).toContain('format("woff");font-weight:400');
    // Only a variable font declares a width range (font-stretch: 90% then uses its width axis, when it has one).
    expect(fonts.fontFaceCss({ file: 'abcdefabcdef.woff', family: 'Plain' })).not.toContain('font-stretch');
  });
});

/** A browser's upload: the form, with the Content-Length a browser sends (or not, or a lie). */
async function form(file: Uint8Array | null, family = 'Caveat', name = 'caveat.woff2', origin = 'http://localhost', length?: string | null, url = 'http://localhost/api/admin/fonts') {
  const f = new FormData();
  if (file) f.set('file', new File([file as unknown as BlobPart], name, { type: name.endsWith('.png') ? 'image/png' : 'font/woff2' }));
  f.set('family', family);
  const draft = new Request(url, { method: 'POST', body: f });
  const buf = await draft.arrayBuffer();
  const headers: Record<string, string> = { origin, 'content-type': draft.headers.get('content-type')! };
  if (length !== null) headers['content-length'] = length ?? String(buf.byteLength);
  return new Request(url, { method: 'POST', headers, body: buf });
}
const del = (file: string) => new Request(`http://localhost/api/admin/fonts?file=${encodeURIComponent(file)}`, { method: 'DELETE', headers: { origin: 'http://localhost' } });
const body = async (r: Response) => (await r.json()) as { data?: { file: string; family: string; variable: boolean }; error?: string };

describe('adding and removing a font', () => {
  it('only the site’s admin, from this site', async () => {
    session = null;
    expect((await api.POST(await form(VARIABLE_WOFF2))).status).toBe(401);
    expect((await api.GET()).status).toBe(401);
    session = { user: { role: 'admin' } };
    expect((await api.POST(await form(VARIABLE_WOFF2, 'Caveat', 'c.woff2', 'https://evil.example'))).status).toBe(403);
    expect(store.size).toBe(0);
  });

  it('takes a real WOFF2 or WOFF, under a random name, typed by its bytes', async () => {
    const r = await body(await api.POST(await form(VARIABLE_WOFF2, ' Caveat ')));
    expect(r.data).toMatchObject({ family: 'Caveat', variable: true });
    expect(r.data!.file).toMatch(/^[a-f0-9]{32}\.woff2$/);
    const kept = store.get(`fonts/${r.data!.file}`)!;
    expect(kept.contentType).toBe('font/woff2');
    expect(kept.meta).toEqual({ family: 'Caveat', variable: '1' });
    const w = await body(await api.POST(await form(woff(['cmap']), 'Plain', 'evil.html')));
    expect(w.data!.file).toMatch(/\.woff$/);
    expect(((await (await api.GET()).json()) as { data: unknown[] }).data).toHaveLength(2);
  });

  it('turns away anything else, whatever it is called, with a way forward', async () => {
    expect(await body(await api.POST(await form(PNG, 'Caveat', 'caveat.woff2')))).toMatchObject({ error: expect.stringMatching(/isn’t a web font/) });
    expect(await body(await api.POST(await form(new TextEncoder().encode('<svg onload=alert(1)>'), 'X', 'x.woff2')))).toMatchObject({ error: expect.stringMatching(/isn’t a web font/) });
    expect(await body(await api.POST(await form(ttf, 'Noto', 'noto.ttf')))).toMatchObject({ error: expect.stringMatching(/desktop font.*Convert it to \.woff2/) });
    expect(await body(await api.POST(await form(OTF, 'X', 'x.otf')))).toMatchObject({ error: expect.stringMatching(/desktop font/) });
    expect(await body(await api.POST(await form(null)))).toMatchObject({ error: expect.stringMatching(/Pick a font file/) });
    expect(await body(await api.POST(await form(VARIABLE_WOFF2, 'X"; }')))).toMatchObject({ error: expect.stringMatching(/Give the font a name/) });
    const big = new Uint8Array(fonts.MAX_FONT_BYTES + 1);
    big.set(VARIABLE_WOFF2);
    expect(await body(await api.POST(await form(big)))).toMatchObject({ error: expect.stringMatching(/at most 2 MB/) });
    expect(store.size).toBe(0);
  });

  it('keeps at most 12, and removes one by its name only', async () => {
    for (let i = 0; i < fonts.MAX_FONTS; i++) expect((await api.POST(await form(STATIC_WOFF2, `F${i}`))).status).toBe(200);
    expect(await body(await api.POST(await form(STATIC_WOFF2, 'One more')))).toMatchObject({ error: expect.stringMatching(/keep 12 fonts/) });
    const [first] = [...store.keys()];
    expect((await api.DELETE(del(first.slice('fonts/'.length)))).status).toBe(200);
    expect(store.has(first)).toBe(false);
    expect((await api.DELETE(del('../products/x.webp'))).status).toBe(404);
    expect(store.size).toBe(fonts.MAX_FONTS - 1);
  });
});

describe('serving a font', () => {
  const get = (file: string) => serve.GET(new Request(`http://localhost/api/fonts/${file}`), { params: Promise.resolve({ file }) });
  it('as a font from this site, whatever was stored with it; nothing else', async () => {
    store.set('fonts/abcdefabcdef.woff2', { bytes: VARIABLE_WOFF2, contentType: 'text/html' });
    const r = await get('abcdefabcdef.woff2');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('font/woff2');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(VARIABLE_WOFF2);
    // Objects under names a font never has (put there some other way) are never served from here.
    for (const k of ['products/x.webp', 'fonts/../products/x.webp', 'fonts/abcdefabcdef.ttf', 'fonts/ABCDEFABCDEF.woff2', 'fonts/page.html', 'fonts/abc.woff2']) store.set(k, { bytes: PNG, contentType: 'text/html' });
    for (const bad of ['../products/x.webp', 'abcdefabcdef.ttf', 'nothere123456.woff2', 'ABCDEFABCDEF.woff2', 'page.html', 'abc.woff2']) expect((await get(bad)).status, bad).toBe(404);
  });
});

describe('in the site style', () => {
  const base = { palette: 'paper', accent: null, fonts: 'modern', buttons: 'square' };
  const caveat = { file: 'abcdefabcdef.woff2', family: 'Caveat', variable: true };
  const mono = { file: 'fedcbafedcba.woff2', family: 'JetBrains Mono', variable: true };
  it('each role takes one of the site’s fonts; anything else is refused', () => {
    const v = theme.validateTheme({ ...base, fontFiles: { display: caveat, hand: caveat, mono } });
    expect(v).toMatchObject({ ok: true, value: { fontFiles: { display: caveat, hand: caveat, mono } } });
    for (const bad of [{ title: caveat }, { display: { ...caveat, file: '../x.woff2' } }, { display: { ...caveat, family: 'X"}' } }, { display: { ...caveat, file: 'abcdefabcdef.ttf' } }, 'Caveat', [caveat]])
      expect(theme.validateTheme({ ...base, fontFiles: bad }).ok, JSON.stringify(bad)).toBe(false);
    // An empty choice is no choice.
    expect(theme.validateTheme({ ...base, fontFiles: { display: null } })).toMatchObject({ ok: true, value: base });
  });

  it('the CSS loads each font once, from this site, and puts it ahead of the pairing’s', () => {
    const v = theme.validateTheme({ ...base, fontFiles: { display: caveat, hand: caveat, mono } });
    if (!v.ok) throw new Error(v.error);
    const css = theme.themeCss(v.value);
    expect(css.match(/@font-face/g)).toHaveLength(2);
    expect(css.startsWith('@font-face{font-family:"Caveat";src:url(/api/fonts/abcdefabcdef.woff2)')).toBe(true);
    expect(css).toMatch(/--font-display:"Caveat", var\(--font-space-grotesk\)/);
    expect(css).toMatch(/--font-hand:"Caveat", 'Segoe Print'/);
    expect(css).toMatch(/--font-mono:"JetBrains Mono", ui-monospace/);
    // Text keeps the pairing's font.
    expect(css).toMatch(/--font-ui:var\(--font-montserrat\)/);
    // Without own fonts: no @font-face, no hand or mono override.
    expect(theme.themeCss(base as never)).not.toMatch(/@font-face|--font-hand|--font-mono/);
  });

  it('a site’s custom CSS may use its fonts too', async () => {
    const { checkCustomCss } = await import('@/lib/custom-css');
    expect(checkCustomCss('@font-face { font-family: "Hand"; src: url(/api/fonts/abcdefabcdef.woff2) format("woff2"); } .note { font-family: var(--font-hand); }').ok).toBe(true);
  });
});

describe('the security review’s low findings', () => {
  const hdr = (tag: string, n: number, len = 48) => {
    const b = new Uint8Array(len);
    for (let i = 0; i < 4; i++) b[i] = tag.charCodeAt(i);
    b[12] = n >> 8;
    b[13] = n & 255;
    return b;
  };

  it('the table reader trusts nothing the file says about itself (the review’s fuzz cases)', () => {
    // A huge declared table count with nothing behind it: no invented tables, and quickly.
    const t0 = performance.now();
    for (const tag of ['wOF2', 'wOFF']) expect(fonts.fontTables(hdr(tag, 65535))).toBeNull();
    const ttf65535 = hdr('true', 0);
    ttf65535[4] = 255;
    ttf65535[5] = 255;
    expect(fonts.fontTables(ttf65535)).toBeNull();
    expect(fonts.fontTables(hdr('wOF2', 1, 12))).toBeNull();
    expect(fonts.fontTables(hdr('wOF2', 1, 13))).toBeNull();
    // 2 MB of 0xff after a 10-table header (lengths that never end).
    const ff = hdr('wOF2', 10, 2_000_000);
    ff.fill(0xff, 48);
    expect(fonts.fontTables(ff)).toBeNull();
    expect(performance.now() - t0).toBeLessThan(200);
    // A 60-byte file that names fvar in its directory is not a variable font: it isn't a font.
    const spoof = hdr('wOF2', 1, 60);
    spoof[48] = 47;
    spoof[49] = 0x05;
    expect(fonts.isVariableFont(spoof)).toBe(false);
    // Even with a matching length field, a table that runs past the end gives it away.
    new DataView(spoof.buffer).setUint32(8, 60);
    new DataView(spoof.buffer).setUint32(20, 1000);
    expect(fonts.isVariableFont(spoof)).toBe(false);
    // A WOFF whose length field isn't the file's (cut short or padded after the fact).
    const grown = new Uint8Array([...woff(['cmap', 'fvar']), 0, 0, 0, 0]);
    expect(fonts.fontTables(grown)).toBeNull();
    expect(fonts.isVariableFont(grown)).toBe(false);
    // A WOFF or TrueType table that runs past the end.
    const w = woff(['cmap', 'fvar']);
    new DataView(w.buffer).setUint32(44 + 20 + 4, w.length);
    new DataView(w.buffer).setUint32(44 + 20 + 8, 10);
    expect(fonts.fontTables(w)).toBeNull();
    const bad = ttf.slice();
    new DataView(bad.buffer).setUint32(12 + 8, bad.length);
    expect(fonts.fontTables(bad)).toBeNull();
    // Random bytes behind each signature: never a throw.
    let seed = 11;
    for (let k = 0; k < 2000; k++) {
      const r = new Uint8Array(12 + (k % 200));
      for (let i = 0; i < r.length; i++) r[i] = (seed = (seed * 16807) % 2147483647) & 255;
      const tag = ['wOF2', 'wOFF', 'OTTO', 'true'][k % 4];
      for (let i = 0; i < 4; i++) r[i] = tag.charCodeAt(i);
      expect(() => fonts.isVariableFont(r)).not.toThrow();
    }
    // Real fonts still read.
    expect(fonts.fontTables(ttf)?.length).toBeGreaterThan(5);
    expect(fonts.isVariableFont(VARIABLE_WOFF2)).toBe(true);
  });

  it('a file that only starts like a font is turned away as damaged', async () => {
    expect(await body(await api.POST(await form(hdr('wOF2', 65535), 'Fake')))).toMatchObject({ error: expect.stringMatching(/looks damaged/) });
    expect(store.size).toBe(0);
  });

  it('the size is checked before the body is read: no size, or too big, is refused', async () => {
    const none = await api.POST(await form(VARIABLE_WOFF2, 'Caveat', 'c.woff2', 'http://localhost', null));
    expect(none.status).toBe(411);
    const lie = await api.POST(await form(VARIABLE_WOFF2, 'Caveat', 'c.woff2', 'http://localhost', String(fonts.MAX_FONT_BYTES + 64 * 1024 + 1)));
    expect(lie.status).toBe(413);
    expect((await api.POST(await form(VARIABLE_WOFF2, 'Caveat', 'c.woff2', 'http://localhost', 'abc'))).status).toBe(411);
    expect(store.size).toBe(0);
    // Photo uploads get the same check.
    const photo = await import('@/app/api/admin/upload/route');
    const { MAX_SIZE_BYTES } = await import('@/lib/r2');
    const url = 'http://localhost/api/admin/upload';
    expect((await photo.POST(await form(PNG, 'x', 'p.png', 'http://localhost', null, url))).status).toBe(411);
    expect((await photo.POST(await form(PNG, 'x', 'p.png', 'http://localhost', String(MAX_SIZE_BYTES + 64 * 1024 + 1), url))).status).toBe(413);
  });

  it('uploads at the same moment can never leave more than 12 fonts', async () => {
    for (let i = 0; i < fonts.MAX_FONTS - 1; i++) expect((await api.POST(await form(STATIC_WOFF2, `F${i}`))).status).toBe(200);
    const requests = await Promise.all(Array.from({ length: 5 }, (_, i) => form(STATIC_WOFF2, `Race ${i}`)));
    const results = await Promise.all(requests.map((r) => api.POST(r)));
    const kept = [...store.keys()].filter((k) => k.startsWith('fonts/')).length;
    expect(kept).toBeLessThanOrEqual(fonts.MAX_FONTS);
    // Every upload that said yes is there; every refusal says why.
    const oks = results.filter((r) => r.status === 200).length;
    expect(kept).toBe(fonts.MAX_FONTS - 1 + oks);
    for (const r of results.filter((x) => x.status !== 200)) expect((await body(r)).error).toMatch(/keep 12 fonts/);
  });

  it('a browser that has the font gets a 304 without a body, the same tag every time', async () => {
    store.set('fonts/abcdefabcdef.woff2', { bytes: VARIABLE_WOFF2, etag: 'v1' });
    const first = await serve.GET(new Request('http://localhost/api/fonts/abcdefabcdef.woff2'), { params: Promise.resolve({ file: 'abcdefabcdef.woff2' }) });
    expect(first.status).toBe(200);
    expect(first.headers.get('etag')).toBe('"v1"');
    const again = await serve.GET(new Request('http://localhost/api/fonts/abcdefabcdef.woff2', { headers: { 'if-none-match': '"v1"' } }), { params: Promise.resolve({ file: 'abcdefabcdef.woff2' }) });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    expect(again.headers.get('content-type')).toBe('font/woff2');
    expect(again.headers.get('x-content-type-options')).toBe('nosniff');
  });

  /** A Workers-like edge cache and context for one test. */
  async function withEdgeCache(run: (cached: Map<string, Response>) => Promise<void>) {
    const cached = new Map<string, Response>();
    const cache = {
      match: async (r: Request) => cached.get(r.url)?.clone(),
      put: async (r: Request, res: Response) => void cached.set(r.url, res),
      delete: async (r: Request) => cached.delete(r.url),
    };
    vi.stubGlobal('caches', { default: cache });
    const ctx = await import('@opennextjs/cloudflare');
    const spy = vi.spyOn(ctx, 'getCloudflareContext').mockReturnValue({ ctx: { waitUntil: (p: Promise<unknown>) => void p } } as never);
    try {
      await run(cached);
    } finally {
      spy.mockRestore();
      vi.unstubAllGlobals();
    }
  }
  const URL_ = 'http://localhost/api/fonts/abcdefabcdef.woff2';
  const fetchFont = (headers: Record<string, string> = {}) => serve.GET(new Request(URL_, { headers }), { params: Promise.resolve({ file: 'abcdefabcdef.woff2' }) });

  it('a repeat visit is answered from the edge cache, the bucket only asked whether it is still there', async () => {
    await withEdgeCache(async () => {
      store.set('fonts/abcdefabcdef.woff2', { bytes: VARIABLE_WOFF2, etag: 'v1' });
      expect((await fetchFont()).status).toBe(200);
      await new Promise((r) => setTimeout(r, 0));
      expect(gets).toBe(1);
      const hit = await fetchFont();
      expect(hit.status).toBe(200);
      expect(new Uint8Array(await hit.arrayBuffer())).toEqual(VARIABLE_WOFF2);
      expect(gets).toBe(1);
      expect(heads).toBe(1);
    });
  });

  it('a removed font stops being served at once, even from a warm cache (the live check’s F1)', async () => {
    await withEdgeCache(async (cached) => {
      store.set('fonts/abcdefabcdef.woff2', { bytes: VARIABLE_WOFF2, etag: 'v1' });
      expect((await fetchFont()).status).toBe(200);
      await new Promise((r) => setTimeout(r, 0));
      expect(cached.has(URL_)).toBe(true);
      // Removed some other way than the admin (another data centre's cache doesn't hear about it).
      store.delete('fonts/abcdefabcdef.woff2');
      expect((await fetchFont()).status).toBe(404);
      expect(cached.has(URL_)).toBe(false);
    });
  });

  it('a bucket that can’t answer for a moment doesn’t take a cached font away', async () => {
    await withEdgeCache(async (cached) => {
      store.set('fonts/abcdefabcdef.woff2', { bytes: VARIABLE_WOFF2, etag: 'v1' });
      await fetchFont();
      await new Promise((r) => setTimeout(r, 0));
      const head = bucket.head;
      bucket.head = async () => {
        throw new Error('R2 is busy');
      };
      try {
        const r = await fetchFont();
        expect(r.status).toBe(200);
        expect(new Uint8Array(await r.arrayBuffer())).toEqual(VARIABLE_WOFF2);
        expect(cached.has(URL_)).toBe(true);
      } finally {
        bucket.head = head;
      }
      // An answer that it's gone still takes it away.
      store.delete('fonts/abcdefabcdef.woff2');
      expect((await fetchFont()).status).toBe(404);
    });
  });

  it('removing a font in the admin also clears this data centre’s copy', async () => {
    await withEdgeCache(async (cached) => {
      store.set('fonts/abcdefabcdef.woff2', { bytes: VARIABLE_WOFF2, etag: 'v1' });
      await fetchFont();
      await new Promise((r) => setTimeout(r, 0));
      expect(cached.has(URL_)).toBe(true);
      expect((await api.DELETE(del('abcdefabcdef.woff2'))).status).toBe(200);
      expect(cached.has(URL_)).toBe(false);
    });
  });

  it('a browser that has the font gets a 304 from a warm cache too (the live check’s F2)', async () => {
    await withEdgeCache(async () => {
      store.set('fonts/abcdefabcdef.woff2', { bytes: VARIABLE_WOFF2, etag: 'v1' });
      await fetchFont();
      await new Promise((r) => setTimeout(r, 0));
      for (const inm of ['"v1"', 'W/"v1"']) {
        const r = await fetchFont({ 'if-none-match': inm });
        expect(r.status, inm).toBe(304);
        expect(await r.text()).toBe('');
        expect(r.headers.get('content-type')).toBe('font/woff2');
        expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      }
      expect((await fetchFont({ 'if-none-match': '"other"' })).status).toBe(200);
    });
  });

  it('browsers keep a copy for a day and then ask again, never for a year', async () => {
    store.set('fonts/abcdefabcdef.woff2', { bytes: VARIABLE_WOFF2, etag: 'v1' });
    const cc = (await fetchFont()).headers.get('cache-control')!;
    expect(cc).toBe('public, max-age=86400');
    expect(cc).not.toMatch(/immutable/);
  });
});
