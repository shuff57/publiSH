// Take your site with you: the zip writer, what the export holds and leaves out, and the admin gate.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
const photos = new Map<string, Uint8Array>();
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/r2', () => ({
  getR2Bucket: () => ({ get: async (k: string) => (photos.has(k) ? { arrayBuffer: async () => photos.get(k)!.slice().buffer } : null) }),
}));

const { crc32, zipStream } = await import('@/lib/zip');
const x = await import('@/lib/site-export');
const { GET: exportZip } = await import('@/app/api/admin/export/route');
const { GET: exportCustomers } = await import('@/app/api/admin/export/customers/route');

/** Reads a zip through its central directory, the way unzip does, and checks each CRC. */
function unzip(buf: Uint8Array): Record<string, Uint8Array> {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = buf.length - 22;
  while (eocd >= 0 && v.getUint32(eocd, true) !== 0x06054b50) eocd--;
  expect(eocd).toBeGreaterThanOrEqual(0);
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out: Record<string, Uint8Array> = {};
  for (let i = 0; i < count; i++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50);
    const crc = v.getUint32(p + 16, true);
    const size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = buf.subarray(start, start + size);
    expect(crc32(data), name).toBe(crc);
    out[name] = data;
    p += 46 + nameLen;
  }
  return out;
}
const read = async (res: Response) => new Uint8Array(await res.arrayBuffer());
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const find = (files: Record<string, Uint8Array>, tail: string) => {
  const k = Object.keys(files).find((n) => n.endsWith(tail));
  expect(k, tail).toBeDefined();
  return files[k!];
};

describe('zip writer', () => {
  it('crc32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('round-trips files, folders and non-ASCII names, and skips a missing file', async () => {
    const skipped: string[] = [];
    const stream = zipStream(
      [
        { name: 'a/hello.txt', body: 'héllo' },
        { name: 'gone.jpg', body: async () => null },
        { name: 'b/bytes.bin', body: async () => new Uint8Array([0, 1, 2, 255]) },
      ],
      { onSkip: (n) => skipped.push(n) }
    );
    const files = unzip(await read(new Response(stream)));
    expect(Object.keys(files)).toEqual(['a/hello.txt', 'b/bytes.bin']);
    expect(text(files['a/hello.txt'])).toBe('héllo');
    expect([...files['b/bytes.bin']]).toEqual([0, 1, 2, 255]);
    expect(skipped).toEqual(['gone.jpg']);
  });

  it('refuses names that escape the folder', async () => {
    await expect(read(new Response(zipStream([{ name: '../evil', body: 'x' }])))).rejects.toThrow();
  });
});

describe('site export', () => {
  beforeEach(() => {
    sqlite = openMemoryDb();
    const dir = path.join(process.cwd(), 'migrations');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
    session = { user: { role: 'admin' } };
    delete process.env.SITE;
    photos.clear();
    photos.set('products/lantern/1-lantern.jpg', new Uint8Array([9, 9, 9]));
    photos.set('products/hero/2-hero.webp', new Uint8Array([7, 7]));
    photos.set('products/mock/4-shot.webp', new Uint8Array([5]));
    sqlite.exec(`
      INSERT INTO site_pages (key, published) VALUES ('home', '{"sections":[{"type":"hero","image":"/api/images/products/hero/2-hero.webp"}]}');
      INSERT INTO products (id, slug, name, price, stock_qty, images)
        VALUES (900, 'lantern', 'Lantern', 40, 1, '["products/lantern/1-lantern.jpg","products/lost/3-lost.png"]');
      INSERT INTO customers (id, name, email, created_at) VALUES
        (1, 'Avery Rose', 'avery@example.com', '2026-10-01'),
        (2, 'Gone', 'deleted-2@deleted.invalid', '2026-10-02'),
        (3, '=cmd()', 'x@example.com', '2026-10-03');
      INSERT INTO orders (id, customer_id, status, total_amount) VALUES (1, 1, 'delivered', 80);
      INSERT INTO html_snippets (id, name, html) VALUES ('mock', 'Mockup', '<figure class="m"><img src="/api/images/products/mock/4-shot.webp" alt="" /></figure>');
    `);
  });

  it('finds photo keys in keys and in /api/images links, once each', () => {
    expect(x.imageKeysIn('"products/a/1-a.jpg" "/api/images/products/a/1-a.jpg" products/b/2-b.PNG nope.jpg')).toEqual([
      'products/a/1-a.jpg',
      'products/b/2-b.PNG',
    ]);
  });

  it('exports content and every photo, and says which photo was missing', async () => {
    const res = await exportZip();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="[a-z0-9-]+-site-export-\d{4}-\d\d-\d\d\.zip"$/);
    const files = unzip(await read(res));
    expect(JSON.parse(text(find(files, '/data/site_pages.json')))[0].key).toBe('home');
    expect(JSON.parse(text(find(files, '/data/products.json')))[0].slug).toBe('lantern');
    expect([...find(files, '/images/products/lantern/1-lantern.jpg')]).toEqual([9, 9, 9]);
    expect([...find(files, '/images/products/hero/2-hero.webp')]).toEqual([7, 7]);
    // HTML snippets go with the pages, and the pictures in their markup with the photos.
    expect(JSON.parse(text(find(files, '/data/html_snippets.json')))).toEqual([expect.objectContaining({ id: 'mock', name: 'Mockup', html: expect.stringContaining('/api/images/products/mock/4-shot.webp') })]);
    expect([...find(files, '/images/products/mock/4-shot.webp')]).toEqual([5]);
    expect(Object.keys(files).some((n) => n.includes('lost'))).toBe(false);
    const info = JSON.parse(text(find(files, '/site.json')));
    expect(info.photos).toBe(3);
    expect(info.missingPhotos).toEqual(['products/lost/3-lost.png']);
    expect(text(find(files, '/README.txt'))).toContain('products/lost/3-lost.png');
  });

  it('leaves out customers, orders, logins and secret columns', async () => {
    sqlite.exec(`INSERT INTO menus (slug, title, status) VALUES ('m', 'Menu', 'draft')`);
    const files = unzip(await read(await exportZip()));
    const names = Object.keys(files).join('\n');
    expect(names).not.toMatch(/customers|orders|admin_users|contact/);
    expect(text(find(files, '/data/products.json'))).not.toMatch(/private_token/);
    expect(x.stripSecrets({ id: 1, view_token: 'a', password_hash: 'b', api_key: 'c', name: 'ok' })).toEqual({ id: 1, name: 'ok' });
  });

  it('customers CSV skips deleted customers, defuses formulas, and drops secret columns', async () => {
    const files = unzip(await read(await exportCustomers()));
    const customers = text(find(files, '/customers.csv'));
    expect(customers).toContain('Avery Rose');
    expect(customers).not.toContain('deleted.invalid');
    expect(customers).toContain("'=cmd()");
    expect(customers).not.toMatch(/password|token/i);
    expect(text(find(files, '/orders.csv'))).toContain('delivered');
    expect(text(find(files, '/README.txt'))).toMatch(/personal details/);
  });

  it('csvCell quotes commas, quotes and newlines', () => {
    expect(x.csvCell('a,b')).toBe('"a,b"');
    expect(x.csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(x.csvCell(null)).toBe('');
    expect(x.csvCell('+1 555')).toBe("'+1 555");
  });

  it('answers 401 without an admin', async () => {
    for (const s of [null, { user: { role: 'customer' } }]) {
      session = s;
      expect((await exportZip()).status).toBe(401);
      expect((await exportCustomers()).status).toBe(401);
    }
  });
});
