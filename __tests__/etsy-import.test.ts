// Import from Etsy (lib/etsy-import.ts, lib/etsy-hosted.ts): the CSV reader, header matching, the mapping into
// pieces, the refusals, the photo fetch's SSRF guard, and no doubles on a second run. Every file here is made up
// (a made-up candle shop, testcandles); none is a real shop's data. The headers have not yet been checked against
// a real Etsy file.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let current: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(current) }));
let admin = true;
vi.mock('@/lib/auth/guards', () => ({
  requireAdmin: async () => (admin ? { ok: true } : { ok: false, res: new Response('no', { status: 401 }) }),
  requirePlatformOwner: async () => ({ ok: false, res: new Response('no', { status: 401 }) }),
}));

const etsy = await import('@/lib/etsy-import');
const hosted = await import('@/lib/etsy-hosted');
const { readCapped } = await import('@/lib/market');
const batchRoute = await import('@/app/api/admin/pieces/etsy/route');

const { parseCsv, findColumns, readEtsyListings, fetchEtsyPhoto, isEtsyPhotoUrl, sniffImage } = etsy;

function migrated(): DatabaseSync {
  const db = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(path.join(dir, f), 'utf8'));
  return db;
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50]);
const PHOTO = 'https://i.etsystatic.com/1234/r/il/aa11bb/5678/il_fullxfull.5678_test.jpg';

/** A made-up EtsyListingsDownload.csv in the shape the published field lists describe. */
const HEADER = 'TITLE,DESCRIPTION,PRICE,CURRENCY_CODE,QUANTITY,TAGS,MATERIALS,IMAGE1,IMAGE2,IMAGE3,IMAGE4,IMAGE5,IMAGE6,IMAGE7,IMAGE8,IMAGE9,IMAGE10,VARIATION 1 TYPE,VARIATION 1 NAME,VARIATION 1 VALUES,SKU';
const row = (cells: Partial<Record<'title' | 'desc' | 'price' | 'cur' | 'qty' | 'tags' | 'mat' | 'sku', string>> & { imgs?: string[]; variation?: string }) => {
  const q = (s = '') => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const imgs = Array.from({ length: 10 }, (_, i) => q(cells.imgs?.[i] ?? ''));
  return [q(cells.title), q(cells.desc), q(cells.price), q(cells.cur ?? 'USD'), q(cells.qty), q(cells.tags), q(cells.mat), ...imgs, q(cells.variation ? 'Scent' : ''), q(cells.variation ? 'Scent' : ''), q(cells.variation ?? ''), q(cells.sku)].join(',');
};

describe('parseCsv (RFC 4180)', () => {
  it('reads quotes, doubled quotes, commas and newlines inside quotes', () => {
    expect(parseCsv('a,"b, c","say ""hi""","line 1\nline 2"\n')).toEqual([['a', 'b, c', 'say "hi"', 'line 1\nline 2']]);
  });

  it('reads CRLF, LF and lone CR line ends, and drops blank lines', () => {
    expect(parseCsv('a,b\r\nc,d\n\ne,f\rg,h')).toEqual([['a', 'b'], ['c', 'd'], ['e', 'f'], ['g', 'h']]);
  });

  it('drops a byte-order mark', () => {
    const rows = parseCsv('﻿TITLE,PRICE\nCedar jar,24\n');
    expect(rows[0][0]).toBe('TITLE');
  });

  it('keeps empty fields, a quoted empty field and a CRLF inside quotes', () => {
    expect(parseCsv('a,,""\r\n"x\r\ny",z')).toEqual([['a', '', ''], ['x\r\ny', 'z']]);
  });

  it('keeps a stray quote in an unquoted field as text, and a last line with no newline', () => {
    expect(parseCsv('5" tall,b')).toEqual([['5" tall', 'b']]);
  });

  it('stops at maxRows', () => {
    expect(parseCsv('a\nb\nc\nd', 2)).toHaveLength(2);
  });

  it('keeps text after a closing quote, a trailing empty field, and an unclosed quote to the end', () => {
    expect(parseCsv('"a"b,c,\n"x""y\nz')).toEqual([['ab', 'c', ''], ['x"y\nz']]);
  });

  it('refuses one cell longer than MAX_CELL, quoted, unclosed or plain, in words', () => {
    const cap = etsy.MAX_CELL;
    expect(parseCsv(`"${'a'.repeat(cap)}"`)[0][0]).toHaveLength(cap);
    // The cap is on the text as written, before doubled quotes are read as one.
    expect(parseCsv(`"${'""'.repeat(cap / 2)}"`)[0][0]).toHaveLength(cap / 2);
    expect(() => parseCsv(`"${'""'.repeat(cap / 2)}x"`)).toThrow(etsy.CsvError);
    expect(parseCsv('a'.repeat(cap))[0][0]).toHaveLength(cap);
    expect(parseCsv(`"${'a'.repeat(cap - 2)}"bc`)[0][0]).toHaveLength(cap);
    for (const bad of [`"${'a'.repeat(cap + 1)}"`, `"${'a'.repeat(cap + 1)}`, 'a'.repeat(cap + 1), `"${'a'.repeat(cap - 2)}"bcd`])
      expect(() => parseCsv(bad)).toThrow(/One cell is too long/);
    expect(readEtsyListings(`TITLE,PRICE\n${'x'.repeat(cap + 1)},5\n`)).toEqual({ ok: false, error: expect.stringContaining('One cell is too long') });
  });

  it('refuses a row with more than 200 fields, in words, before reading on', () => {
    expect(parseCsv(`${'a,'.repeat(199)}a`)[0]).toHaveLength(200);
    expect(() => parseCsv(`${'a,'.repeat(200)}a`)).toThrow(etsy.CsvError);
    const r = readEtsyListings(`TITLE,PRICE\n${','.repeat(300)}\n`);
    expect(r).toEqual({ ok: false, error: expect.stringContaining('more than 200 columns') });
  });
});

describe('parseCsv memory: a 5 MB file fits in a Worker', () => {
  // The reader runs in a worker thread with half a Worker's 128 MB, so a reader that builds fields a character at a
  // time (which held about 158 MB for a 5 MB file) runs out of memory here. Outcome only, never wall time.
  async function readInSmallHeap(kind: 'realistic' | 'commas' | 'quoted' | 'unclosed' | 'tags', limitMs = 0) {
    // esbuild through tsx (a devDependency that depends on it), so the test never leans on a hoisted copy.
    const { createRequire } = await import('node:module');
    const { pathToFileURL } = await import('node:url');
    const fromTsx = createRequire(createRequire(path.join(process.cwd(), 'package.json')).resolve('tsx/package.json'));
    const { build } = (await import(pathToFileURL(fromTsx.resolve('esbuild')).href)) as typeof import('esbuild');
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { Worker } = await import('node:worker_threads');
    const dir = mkdtempSync(path.join(tmpdir(), 'csv-heap-'));
    const out = path.join(dir, 'etsy-import.mjs');
    await build({ entryPoints: [path.join(process.cwd(), 'lib/etsy-import.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
    const script = path.join(dir, 'run.mjs');
    writeFileSync(
      script,
      `import { parentPort, workerData } from 'node:worker_threads';
       const m = await import(workerData.mod);
       let text;
       if (workerData.kind === 'tags') {
         // plainText straight on 5 MB of '<' (the reader's cell cap keeps this off the import path; the regex must
         // still be linear). No '<' is ever closed, so all stay as text, capped.
         const out = m.plainText('<'.repeat(m.MAX_FILE_BYTES), m.STORY_MAX);
         parentPort.postMessage({ size: m.MAX_FILE_BYTES, ok: true, listings: 0, error: '', out: out.length });
         await new Promise(() => {});
       }
       if (workerData.kind === 'commas') text = 'TITLE,PRICE\\n' + ','.repeat(m.MAX_FILE_BYTES - 64);
       // One huge quoted cell full of doubled quotes, and one quote never closed: both ~5 MB.
       else if (workerData.kind === 'quoted') text = 'TITLE,PRICE\\n"' + 'x""'.repeat(Math.floor((m.MAX_FILE_BYTES - 64) / 3));
       // Real-looking words (double spaces, CRLF, an entity), so every one of plainText's passes copies the cell.
       else if (workerData.kind === 'unclosed') text = 'TITLE,PRICE\\n"' + 'Hand poured soy candle,  cedar &amp; smoke.\\r\\n'.repeat(Math.floor((m.MAX_FILE_BYTES - 64) / 45));
       else {
         // About 2,000 made-up listings with long quoted descriptions (doubled quotes, newlines), as a big shop's file.
         const head = 'TITLE,DESCRIPTION,PRICE,CURRENCY_CODE,QUANTITY,TAGS,MATERIALS,IMAGE1,IMAGE2,IMAGE3,SKU';
         const desc = '"' + 'Hand poured soy candle, ""cedar"" and smoke, in a reused jar.\\n'.repeat(40) + '"';
         const rows = [head];
         for (let i = 0; i < 1990; i++) rows.push(['Test candle ' + i, desc, '24.00', 'USD', '5', 'candle,cedar,soy', 'soy wax', 'https://i.etsystatic.com/1/r/il/a/1/il_fullxfull.' + i + '_test.jpg', '', '', 'TC-' + i].join(','));
         text = rows.join('\\n');
       }
       const r = m.readEtsyListings(text, text.length);
       parentPort.postMessage({ size: text.length, ok: r.ok, listings: r.ok ? r.listings.length : 0, error: r.ok ? '' : r.error });`
    );
    return new Promise<{ size: number; ok: boolean; listings: number; error: string } | { oom: string } | { timeout: number }>((resolve) => {
      const w = new Worker(script, { workerData: { mod: out, kind }, resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 } });
      // A reader stuck in a synchronous loop can't be stopped by vitest's timeout; the worker can be.
      if (limitMs)
        setTimeout(() => {
          resolve({ timeout: limitMs });
          void w.terminate();
        }, limitMs).unref();
      w.once('message', (m) => {
        resolve(m);
        void w.terminate();
      });
      w.once('error', (e: Error & { code?: string }) => resolve({ oom: e.code ?? e.message }));
    });
  }

  it('reads a realistic 5 MB listings file in 64 MB', async () => {
    const r = await readInSmallHeap('realistic');
    expect(r).toMatchObject({ ok: true, listings: 1990 });
    expect((r as { size: number }).size).toBeGreaterThan(4.5 * 1024 * 1024);
    expect((r as { size: number }).size).toBeLessThanOrEqual(etsy.MAX_FILE_BYTES);
  }, 60_000);

  it('refuses a 5 MB file of commas in 64 MB, with the reason', async () => {
    expect(await readInSmallHeap('commas')).toMatchObject({ ok: false, error: expect.stringContaining('more than 200 columns') });
  }, 60_000);

  it('refuses one 5 MB quoted cell full of doubled quotes in 64 MB, with the reason', async () => {
    expect(await readInSmallHeap('quoted')).toMatchObject({ ok: false, error: expect.stringContaining('One cell is too long') });
  }, 60_000);

  it('refuses a quote never closed, followed by 5 MB of text, in 64 MB, with the reason', async () => {
    expect(await readInSmallHeap('unclosed')).toMatchObject({ ok: false, error: expect.stringContaining('One cell is too long') });
  }, 60_000);

  it('plainText reads 5 MB of unclosed < quickly (a linear tag regex), in 64 MB', async () => {
    // Generous: the linear regex takes well under a second; the old /<[^>]*>/ would take hours here.
    expect(await readInSmallHeap('tags', 20_000)).toMatchObject({ ok: true, out: etsy.STORY_MAX });
  }, 60_000);
});

describe('header matching', () => {
  it('needs a TITLE column', () => {
    expect(findColumns(['Name', 'Price'])).toBeNull();
    expect(findColumns(['title'])).not.toBeNull();
  });

  it('ignores case, spaces and underscores, and VARIATION columns', () => {
    const c = findColumns(['Title', 'Currency code', 'QUANTITY', 'Variation 1 Values', 'sku', ' Price '])!;
    expect(c.fields).toMatchObject({ title: 0, currency: 1, quantity: 2, sku: 4, price: 5 });
    expect(Object.values(c.fields)).not.toContain(3);
  });

  it('orders IMAGE1..IMAGE10 by number, wherever they sit', () => {
    const c = findColumns(['TITLE', 'IMAGE10', 'IMAGE2', 'IMAGE1', 'Image 3'])!;
    expect(c.images).toEqual([3, 2, 4, 1]);
  });

  it('takes a single Image URLs column too', () => {
    const r = readEtsyListings(`Title,Price,Image URLs\nPine tin,12.5,"${PHOTO} ${PHOTO.replace('5678_test', '9999_test')}"\n`);
    expect(r.ok && r.listings[0].images).toEqual([PHOTO, PHOTO.replace('5678_test', '9999_test')]);
  });
});

describe('readEtsyListings: mapping', () => {
  const file = [
    HEADER,
    row({ title: 'Cedar jar candle', desc: 'Hand poured.<br>Burns 40 hours &amp; more.\n\n\n\nMade in Testville.', price: '24.00', qty: '5', tags: 'cedar,soy,jar', mat: 'soy wax, cotton wick', imgs: [PHOTO, PHOTO + '?2'], sku: 'TC-001' }),
    // A variant row of the same listing: its photo joins the listing, nothing else.
    row({ imgs: [PHOTO + '?3'], variation: 'Pine' }),
    row({ title: 'Pine tin', price: '1,250.50', qty: '', sku: '' }),
    row({ title: 'Sample with no price', price: '' }),
  ].join('\r\n');

  it('maps title, description, price, materials, quantity, tags and photos', () => {
    const r = readEtsyListings(file);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.listings).toHaveLength(2);
    const [a, b] = r.listings;
    expect(a).toMatchObject({ name: 'Cedar jar candle', price: 24, currency: 'USD', quantity: 5, material: 'soy wax, cotton wick', tags: ['cedar', 'soy', 'jar'], sku: 'TC-001', key: 'sku:tc-001' });
    expect(a.story).toBe('Hand poured.\nBurns 40 hours & more.\n\nMade in Testville.');
    expect(a.images).toEqual([PHOTO, PHOTO + '?2', PHOTO + '?3']);
    expect(b).toMatchObject({ name: 'Pine tin', price: 1250.5, quantity: null, key: 'title:pine tin' });
    expect(r.skipped).toEqual([{ title: 'Sample with no price', why: 'no price' }]);
  });

  it('caps a long title to a piece name but matches on the whole title', () => {
    const long = 'Hand poured soy candle in a reclaimed cedar jar with a cotton wick, scented with pine, fir and a little smoke, gift boxed';
    const r = readEtsyListings(`TITLE,PRICE\n"${long}",20\n`);
    expect(r.ok && r.listings[0].name.length).toBeLessThanOrEqual(etsy.NAME_MAX);
    expect(r.ok && r.listings[0].key).toBe(`title:${long.toLowerCase()}`);
  });

  it('caps the story, strips HTML and keeps at most 10 photos', () => {
    const many = Array.from({ length: 14 }, (_, i) => `${PHOTO}?${i}`).join(' ');
    const r = readEtsyListings(`TITLE,DESCRIPTION,PRICE,Image URLs\nX,"<script>x</script>${'a'.repeat(3000)}",5,"${many}"\n`);
    if (!r.ok) throw new Error(r.error);
    expect(r.listings[0].story.length).toBeLessThanOrEqual(etsy.STORY_MAX);
    expect(r.listings[0].story).not.toContain('<');
    expect(r.listings[0].images).toHaveLength(10);
  });

  it('reads the same listing twice in one file as one', () => {
    const r = readEtsyListings(`TITLE,PRICE,SKU,IMAGE1\nMug,10,M-1,${PHOTO}\nMug (blue),10,M-1,${PHOTO}?b\n`);
    expect(r.ok && r.listings.map((l) => [l.name, l.images.length])).toEqual([['Mug', 2]]);
  });
});

describe('readEtsyListings: refusals', () => {
  it('a file with no TITLE column is the wrong download, and says where to get the right one', () => {
    const r = readEtsyListings('Sale Date,Order ID,Buyer\n2026-12-01,1,Test Buyer\n');
    expect(r).toEqual({ ok: false, error: expect.stringContaining('isn’t Etsy’s listings download') });
    expect(!r.ok && r.error).toContain('Download Data');
  });

  it('more than 2,000 rows', () => {
    const rows = Array.from({ length: 2001 }, (_, i) => `Piece ${i},5`).join('\n');
    expect(readEtsyListings(`TITLE,PRICE\n${rows}\n`)).toEqual({ ok: false, error: expect.stringContaining('more than 2,000 rows') });
    expect(readEtsyListings(`TITLE,PRICE\n${rows.split('\n').slice(0, 2000).join('\n')}\n`).ok).toBe(true);
  });

  it('a file over 5 MB', () => {
    expect(readEtsyListings('TITLE\n', 5 * 1024 * 1024 + 1)).toEqual({ ok: false, error: expect.stringContaining('over 5 MB') });
  });

  it('an empty file', () => {
    expect(readEtsyListings('')).toEqual({ ok: false, error: expect.stringContaining('empty') });
  });
});

// ── The photo fetch: an SSRF guard ────────────────────────────────────────────────────────────────

type Call = { url: string; init?: RequestInit };
function fakeFetch(answer: (url: string) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return answer(String(url));
  }) as unknown as typeof fetch;
  return { f, calls };
}
const image = (bytes: Uint8Array, headers: Record<string, string> = {}) => new Response(bytes as BodyInit, { status: 200, headers: { 'content-type': 'image/jpeg', ...headers } });

describe('fetchEtsyPhoto: only Etsy’s image host', () => {
  it.each([
    ['plain http', 'http://i.etsystatic.com/x.jpg'],
    ['another host', 'https://example.com/x.jpg'],
    ['a look-alike host', 'https://i.etsystatic.com.example.net/x.jpg'],
    ['a subdomain', 'https://evil.i.etsystatic.com/x.jpg'],
    ['a user part', 'https://i.etsystatic.com@example.net/x.jpg'],
    ['a user and password', 'https://u:p@i.etsystatic.com/x.jpg'],
    ['a port', 'https://i.etsystatic.com:8443/x.jpg'],
    ['an internal address', 'https://169.254.169.254/latest/meta-data'],
    ['not a URL', 'i.etsystatic.com/x.jpg'],
  ])('refuses %s without fetching', async (_why, url) => {
    const { f } = fakeFetch(() => image(JPEG));
    expect(await fetchEtsyPhoto(url, { fetcher: f })).toEqual({ ok: false, why: 'not_etsy' });
    expect(f).not.toHaveBeenCalled();
  });

  it('fetches a real Etsy photo with redirects off, and sniffs its type', async () => {
    const { f, calls } = fakeFetch(() => image(PNG, { 'content-type': 'text/html' }));
    const r = await fetchEtsyPhoto(PHOTO, { fetcher: f });
    expect(r).toMatchObject({ ok: true, type: 'image/png' });
    expect(calls[0].init?.redirect).toBe('manual');
    expect(sniffImage(WEBP)).toBe('image/webp');
    expect(sniffImage(JPEG)).toBe('image/jpeg');
  });

  it('refuses a redirect off the allowlist', async () => {
    const { f, calls } = fakeFetch(() => new Response(null, { status: 302, headers: { location: 'https://example.net/inside.jpg' } }));
    expect(await fetchEtsyPhoto(PHOTO, { fetcher: f })).toEqual({ ok: false, why: 'redirect' });
    expect(calls).toHaveLength(1);
  });

  it('refuses a relative redirect that would leave https, and a redirect with no Location', async () => {
    const off = fakeFetch(() => new Response(null, { status: 301, headers: { location: 'http://i.etsystatic.com/x.jpg' } }));
    expect(await fetchEtsyPhoto(PHOTO, { fetcher: off.f })).toEqual({ ok: false, why: 'redirect' });
    const none = fakeFetch(() => new Response(null, { status: 302 }));
    expect(await fetchEtsyPhoto(PHOTO, { fetcher: none.f })).toEqual({ ok: false, why: 'redirect' });
  });

  it('follows a redirect that stays on Etsy’s host, but not forever', async () => {
    const once = fakeFetch((u) => (u === PHOTO ? new Response(null, { status: 302, headers: { location: '/moved.jpg' } }) : image(JPEG)));
    expect(await fetchEtsyPhoto(PHOTO, { fetcher: once.f })).toMatchObject({ ok: true });
    expect(once.calls.map((c) => c.url)).toEqual([PHOTO, 'https://i.etsystatic.com/moved.jpg']);
    const loop = fakeFetch(() => new Response(null, { status: 302, headers: { location: PHOTO } }));
    expect(await fetchEtsyPhoto(PHOTO, { fetcher: loop.f })).toEqual({ ok: false, why: 'redirect' });
    expect(loop.calls.length).toBeLessThanOrEqual(3);
  });

  it('refuses a photo that says it is too big', async () => {
    const { f } = fakeFetch(() => image(JPEG, { 'content-length': String(6 * 1024 * 1024) }));
    expect(await fetchEtsyPhoto(PHOTO, { fetcher: f })).toEqual({ ok: false, why: 'too_big' });
  });

  it('stops reading a photo that is bigger than it says', async () => {
    const big = new Uint8Array(2048);
    big.set(JPEG);
    const { f } = fakeFetch(() => image(big, { 'content-length': '10' }));
    expect(await fetchEtsyPhoto(PHOTO, { fetcher: f, maxBytes: 1024 })).toEqual({ ok: false, why: 'too_big' });
  });

  it('refuses something that is not an image, whatever its content type says', async () => {
    const { f } = fakeFetch(() => image(new TextEncoder().encode('<html>not a photo</html>')));
    expect(await fetchEtsyPhoto(PHOTO, { fetcher: f })).toEqual({ ok: false, why: 'not_image' });
    const gif = fakeFetch(() => image(new TextEncoder().encode('GIF89a......')));
    expect(await fetchEtsyPhoto(PHOTO, { fetcher: gif.f })).toEqual({ ok: false, why: 'not_image' });
  });

  it('gives up after the time limit', async () => {
    const { f } = fakeFetch(
      (u) =>
        new Promise<Response>((_, reject) => {
          void u;
          setTimeout(() => reject(new Error('late')), 1000);
        })
    );
    expect(await fetchEtsyPhoto(PHOTO, { fetcher: f, timeoutMs: 20 })).toEqual({ ok: false, why: 'timeout' });
  });

  it('a refusal from Etsy is a refusal', async () => {
    const { f } = fakeFetch(() => new Response('gone', { status: 404 }));
    expect(await fetchEtsyPhoto(PHOTO, { fetcher: f })).toEqual({ ok: false, why: 'refused' });
  });

  it('isEtsyPhotoUrl takes only https on the exact host', () => {
    expect(isEtsyPhotoUrl(PHOTO)).toBe(true);
    expect(isEtsyPhotoUrl('https://I.ETSYSTATIC.COM/x.jpg')).toBe(true);
    expect(isEtsyPhotoUrl('https://i.etsystatic.com./x.jpg')).toBe(false);
  });

  it('the market pull still reads text through the shared capped reader', async () => {
    expect(await readCapped(new Response('hello'), 10)).toBe('hello');
    expect(await readCapped(new Response('hello world'), 5)).toBeNull();
  });
});

// ── Hosted shop: hidden drafts, photos, no doubles ────────────────────────────────────────────────

class FakeBucket {
  objects = new Map<string, { body: Uint8Array; type?: string }>();
  async put(key: string, body: Uint8Array, opts?: { httpMetadata?: { contentType?: string } }) {
    this.objects.set(key, { body, type: opts?.httpMetadata?.contentType });
  }
}

describe('Import from Etsy on a hosted shop', () => {
  beforeEach(() => {
    current = migrated();
    admin = true;
  });

  const listings = () => {
    const r = readEtsyListings(
      [
        HEADER,
        row({ title: 'Cedar jar candle', desc: 'Hand poured.', price: '24', qty: '5', mat: 'soy wax', imgs: [PHOTO], sku: 'TC-001' }),
        row({ title: 'Pine tin', price: '12.50', qty: '3', imgs: [PHOTO + '?pine'] }),
      ].join('\n')
    );
    if (!r.ok) throw new Error(r.error);
    return r.listings;
  };
  const pieces = () => current.prepare('SELECT id, name, price, visible, description, material, stock_kind, stock_qty, images, import_key FROM products ORDER BY id').all();

  it('brings every listing in as a hidden draft', async () => {
    const out = await hosted.importBatch(d1(current), listings());
    expect(out.map((o) => [o.name, o.status, o.needsPhotos])).toEqual([
      ['Cedar jar candle', 'created', true],
      ['Pine tin', 'created', true],
    ]);
    expect(pieces()).toMatchObject([
      { name: 'Cedar jar candle', price: 24, visible: 0, description: 'Hand poured.', material: 'soy wax', stock_kind: 'in-stock', stock_qty: 5, import_key: 'sku:tc-001' },
      { name: 'Pine tin', price: 12.5, visible: 0, import_key: 'title:pine tin' },
    ]);
  });

  it('running the same file again adds nothing twice (SKU, else title)', async () => {
    await hosted.importBatch(d1(current), listings());
    const again = await hosted.importBatch(d1(current), listings());
    expect(again.map((o) => o.status)).toEqual(['exists', 'exists']);
    expect(pieces()).toHaveLength(2);
  });

  it('a SKU match holds even after the owner renames the piece', async () => {
    await hosted.importBatch(d1(current), listings());
    current.exec(`UPDATE products SET name = 'Cedar candle (large)' WHERE import_key = 'sku:tc-001'`);
    expect((await hosted.importBatch(d1(current), listings()))[0].status).toBe('exists');
  });

  const asListings = (rows: string[]) => {
    const r = readEtsyListings([HEADER, ...rows].join('\n'));
    if (!r.ok) throw new Error(r.error);
    return r.listings;
  };
  const noSkus = () => asListings([row({ title: 'Cedar jar candle', price: '24', imgs: [PHOTO] }), row({ title: 'Pine tin', price: '12.50' })]);
  const withSkus = () => asListings([row({ title: 'Cedar jar candle', price: '24', imgs: [PHOTO], sku: 'TC-001' }), row({ title: 'Pine tin', price: '12.50', sku: 'TC-002' })]);

  it('a re-import after the seller adds SKUs makes no doubles, and the pieces are kept under the SKU from then on', async () => {
    await hosted.importBatch(d1(current), noSkus());
    const again = await hosted.importBatch(d1(current), withSkus());
    expect(again.map((o) => o.status)).toEqual(['exists', 'exists']);
    expect(pieces().map((p) => p.import_key)).toEqual(['sku:tc-001', 'sku:tc-002']);
    // And again with the SKUs, and once more after the owner renames one: still nothing new.
    current.exec(`UPDATE products SET name = 'Cedar candle (large)' WHERE import_key = 'sku:tc-001'`);
    expect((await hosted.importBatch(d1(current), withSkus())).map((o) => o.status)).toEqual(['exists', 'exists']);
    expect(pieces()).toHaveLength(2);
  });

  it('a re-import after the seller takes the SKUs away makes no doubles', async () => {
    await hosted.importBatch(d1(current), withSkus());
    const again = await hosted.importBatch(d1(current), noSkus());
    expect(again.map((o) => o.status)).toEqual(['exists', 'exists']);
    expect(pieces()).toHaveLength(2);
  });

  it('two listings that share a title but not a SKU stay two pieces', async () => {
    const two = asListings([row({ title: 'Mug', price: '20', sku: 'M-BLUE' }), row({ title: 'Mug', price: '20', sku: 'M-RED' })]);
    expect((await hosted.importBatch(d1(current), two)).map((o) => o.status)).toEqual(['created', 'created']);
    expect((await hosted.importBatch(d1(current), two)).map((o) => o.status)).toEqual(['exists', 'exists']);
  });

  it('copies on the next run the photos a run missed, and never brings back one the owner removed', async () => {
    const PHOTO2 = PHOTO.replace('5678_test', '9999_test');
    const one = asListings([row({ title: 'Cedar jar candle', price: '24', imgs: [PHOTO, PHOTO2], sku: 'TC-001' })]);
    const [made] = await hosted.importBatch(d1(current), one);
    const bucket = new FakeBucket();
    let etsyDown = true;
    const { f, calls } = fakeFetch((url) => (url === PHOTO2 && etsyDown ? new Response('no', { status: 503 }) : image(JPEG)));
    const first = await hosted.copyPiecePhotos(d1(current), bucket as unknown as R2Bucket, made.id!, one[0].images, { fetcher: f, now: 1 });
    expect(first).toEqual({ ok: true, result: { copied: 1, failed: ['Etsy didn’t send it'] } });
    // The next run sees a photo missing, and copies only that one.
    expect((await hosted.importBatch(d1(current), one))[0]).toMatchObject({ status: 'exists', needsPhotos: true });
    etsyDown = false;
    const second = await hosted.copyPiecePhotos(d1(current), bucket as unknown as R2Bucket, made.id!, one[0].images, { fetcher: f, now: 2 });
    expect(second).toEqual({ ok: true, result: { copied: 1, failed: [] } });
    expect(calls.map((c) => c.url)).toEqual([PHOTO, PHOTO2, PHOTO2]);
    expect(JSON.parse(String(pieces()[0].images))).toEqual(['/api/images/products/cedar-jar-candle/1-etsy-1.jpg', '/api/images/products/cedar-jar-candle/2-etsy-2.jpg']);
    // The owner removes one; a later run neither asks for it nor copies it again.
    current.exec(`UPDATE products SET images = '["/api/images/products/cedar-jar-candle/2-etsy-2.jpg"]'`);
    expect((await hosted.importBatch(d1(current), one))[0]).toMatchObject({ status: 'exists', needsPhotos: false });
    expect(await hosted.copyPiecePhotos(d1(current), bucket as unknown as R2Bucket, made.id!, one[0].images, { fetcher: f, now: 3 })).toEqual({ ok: true, result: { copied: 0, failed: [] } });
    expect(calls).toHaveLength(3);
  });

  it('a re-import never brings back an imported piece the owner deleted, and copies it no photos', async () => {
    await hosted.importBatch(d1(current), listings());
    current.exec(`UPDATE products SET archived_at = CURRENT_TIMESTAMP WHERE import_key = 'sku:tc-001'`);
    const again = await hosted.importBatch(d1(current), listings());
    expect(again[0]).toMatchObject({ name: 'Cedar jar candle', status: 'exists', needsPhotos: false });
    expect(again[1]).toMatchObject({ name: 'Pine tin', status: 'exists' });
    expect(current.prepare('SELECT name, archived_at IS NOT NULL AS gone FROM products ORDER BY id').all()).toEqual([
      { name: 'Cedar jar candle', gone: 1 },
      { name: 'Pine tin', gone: 0 },
    ]);
    // Also when the seller has since taken the SKU away (the title key still finds it).
    expect((await hosted.importBatch(d1(current), noSkus()))[0]).toMatchObject({ status: 'exists', needsPhotos: false });
    expect(pieces()).toHaveLength(2);
  });

  it('a live imported piece wins over an archived one with the same key, so it still gets its photos', async () => {
    await hosted.importBatch(d1(current), listings());
    // A double left by the old match: an archived copy and a live one, both under the SKU.
    current.exec(`UPDATE products SET archived_at = CURRENT_TIMESTAMP WHERE import_key = 'sku:tc-001'`);
    current.exec(`INSERT INTO products (slug, name, price, images, visible, import_key, import_title_key) VALUES ('cedar-2', 'Cedar jar candle', 24, '[]', 0, 'sku:tc-001', 'title:cedar jar candle')`);
    const live = Number(current.prepare(`SELECT id FROM products WHERE slug = 'cedar-2'`).all()[0].id);
    expect((await hosted.importBatch(d1(current), listings()))[0]).toMatchObject({ status: 'exists', id: live, needsPhotos: true });
  });

  it('an archived piece the owner made by hand is never matched by name: the listing comes in new', async () => {
    current.exec(`INSERT INTO products (slug, name, price, images, visible, archived_at) VALUES ('pine-tin', 'Pine tin', 12, '[]', 1, CURRENT_TIMESTAMP)`);
    const out = await hosted.importBatch(d1(current), listings());
    expect(out[1]).toMatchObject({ name: 'Pine tin', status: 'created', needsPhotos: true });
  });

  it('a piece the owner already made by hand is left alone, and never gets Etsy photos', async () => {
    current.exec(`INSERT INTO products (slug, name, price, images, visible) VALUES ('pine-tin', 'Pine tin', 12, '[]', 1)`);
    const out = await hosted.importBatch(d1(current), listings());
    expect(out[1]).toMatchObject({ status: 'exists', needsPhotos: false });
    const bucket = new FakeBucket();
    const { f } = fakeFetch(() => image(JPEG));
    const id = out[1].id!;
    expect(await hosted.copyPiecePhotos(d1(current), bucket as unknown as R2Bucket, id, [PHOTO], { fetcher: f })).toEqual({ ok: false, error: expect.any(String) });
    expect(f).not.toHaveBeenCalled();
  });

  it('skips a listing with no price, with the reason', async () => {
    const out = await hosted.importBatch(d1(current), [{ title: 'Free sample', price: null }]);
    expect(out).toEqual([expect.objectContaining({ status: 'skipped', why: 'no price' })]);
  });

  it('never makes a piece visible, whatever the browser sends', async () => {
    await hosted.importBatch(d1(current), [{ title: 'Sneaky', price: 5, visible: true }]);
    expect(pieces()[0]).toMatchObject({ visible: 0 });
  });

  it('copies photos into the site’s R2, once, and refuses other hosts before fetching', async () => {
    const [created] = await hosted.importBatch(d1(current), listings());
    const bucket = new FakeBucket();
    const { f, calls } = fakeFetch(() => image(JPEG));
    const r = await hosted.copyPiecePhotos(d1(current), bucket as unknown as R2Bucket, created.id!, [PHOTO, 'https://example.net/a.jpg'], { fetcher: f, now: 1 });
    expect(r).toEqual({ ok: true, result: { copied: 1, failed: ['not on Etsy’s photo host'] } });
    expect(calls.map((c) => c.url)).toEqual([PHOTO]);
    expect([...bucket.objects.keys()]).toEqual(['products/cedar-jar-candle/1-etsy-1.jpg']);
    expect(JSON.parse(String(pieces()[0].images))).toEqual(['/api/images/products/cedar-jar-candle/1-etsy-1.jpg']);
    // A second run finds photos there and fetches nothing.
    const again = await hosted.copyPiecePhotos(d1(current), bucket as unknown as R2Bucket, created.id!, [PHOTO], { fetcher: f });
    expect(again).toEqual({ ok: true, result: { copied: 0, failed: [] } });
    expect(calls).toHaveLength(1);
    // And a re-import asks for no more photos for it.
    expect((await hosted.importBatch(d1(current), listings()))[0]).toMatchObject({ status: 'exists', needsPhotos: false });
  });

  it('the route takes at most 10 listings at a time, and only from an admin', async () => {
    const req = (listings: unknown[]) => {
      const body = JSON.stringify({ listings });
      return new Request('http://localhost:3000/api/admin/pieces/etsy', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': String(body.length), origin: 'http://localhost:3000' },
        body,
      });
    };
    const eleven = Array.from({ length: 11 }, (_, i) => ({ title: `P${i}`, price: 5 }));
    expect((await batchRoute.POST(req(eleven))).status).toBe(400);
    const okRes = await batchRoute.POST(req(eleven.slice(0, 2)));
    expect(okRes.status).toBe(200);
    expect(pieces()).toHaveLength(2);
    admin = false;
    expect((await batchRoute.POST(req(eleven.slice(0, 1)))).status).toBe(401);
  });
});
