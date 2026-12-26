// Social tools 3 (2026-12-12): photo reviews. A buyer adds one photo to a piece's review in the Guest Book; it shows only
// once the shop approves it, its hidden details are taken out, it is served only by its own route with a locked type,
// and it goes, row and file, whenever its review or its piece's rating goes. Owner's choices: a photo per piece's
// review, and approval only (no visitor report button). Made-up shop data only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let session: unknown = null;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
const mail = vi.hoisted(() => ({ photo: vi.fn(async () => ({ success: true })), review: vi.fn(async () => ({ success: true })) }));
vi.mock('@/lib/email/send', () => ({ sendReviewPhotoAlert: mail.photo, sendReviewAlert: mail.review }));

/** An R2 bucket in memory: what was put, under which key, with which type. */
class FakeBucket {
  files = new Map<string, { bytes: Uint8Array; type: string; uploaded: Date }>();
  async put(key: string, bytes: Uint8Array, o?: { httpMetadata?: { contentType?: string } }) {
    this.files.set(key, { bytes: new Uint8Array(bytes), type: o?.httpMetadata?.contentType ?? '', uploaded: new Date() });
  }
  async get(key: string) {
    const f = this.files.get(key);
    return f ? { body: new Blob([f.bytes as BlobPart]).stream(), httpMetadata: { contentType: f.type } } : null;
  }
  async delete(keys: string | string[]) {
    for (const k of Array.isArray(keys) ? keys : [keys]) this.files.delete(k);
  }
  async list({ prefix }: { prefix: string }) {
    return { objects: [...this.files.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, f]) => ({ key, uploaded: f.uploaded })), truncated: false };
  }
}
let bucket: FakeBucket;
vi.mock('@/lib/r2', async (orig) => ({ ...(await orig<typeof import('@/lib/r2')>()), getR2Bucket: () => bucket, imagesBucketOrNull: () => bucket }));

const strip = await import('@/lib/strip-metadata');
const rp = await import('@/lib/review-photos');
const gb = await import('@/lib/guest-book');
const { purgeReviewPhotos } = await import('@/lib/review-photo-purge');
const upload = await import('@/app/api/review/[token]/photo/route');
const { POST: postReview } = await import('@/app/api/review/[token]/route');
const { GET: servePhoto } = await import('@/app/api/review-photos/[id]/route');
const { PUT: decide } = await import('@/app/api/admin/review-photos/[id]/route');
const { GET: serveImage } = await import('@/app/api/images/[...key]/route');
const { deleteCustomerAccount } = await import('@/lib/account-deletion');
const { showcaseGate } = await import('@/lib/showcase');

const db = () => d1(sqlite);
const exec = (sql: string) => sqlite.exec(sql);
const one = <T>(sql: string) => sqlite.prepare(sql).all()[0] as T;
const TOKEN = 'tok_ABCDEFGHIJKLMNOPQR';
const HERE = 'http://localhost';

// ── Photo files with hidden details ───────────────────────────────────────────────────────────────────────────────────
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const seg = (marker: number, body: number[]) => [0xff, marker, ((body.length + 2) >> 8) & 0xff, (body.length + 2) & 0xff, ...body];
const GPS = 'GPS 37.7749 N 122.4194 W';
/** A JPEG with JFIF, an Exif block holding GPS, IPTC, a colour profile and a comment, then its image data. */
const jpeg = () =>
  new Uint8Array([
    0xff, 0xd8,
    ...seg(0xe0, ascii('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')),
    ...seg(0xe1, ascii(`Exif\0\0${GPS} Canon EOS`)),
    ...seg(0xed, ascii('Photoshop 3.0 IPTC city=Home')),
    ...seg(0xe2, ascii('ICC_PROFILE\0\x01\x01sRGB')),
    ...seg(0xfe, ascii('secret comment')),
    ...seg(0xdb, [0, ...new Array(64).fill(1)]),
    0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x12, 0x34, 0x56, 0xff, 0x00, 0x78,
    0xff, 0xd9,
  ]);
const chunk = (type: string, data: number[]) => [(data.length >>> 24) & 0xff, (data.length >>> 16) & 0xff, (data.length >>> 8) & 0xff, data.length & 0xff, ...ascii(type), ...data, 0, 0, 0, 0];
/** A PNG with text and Exif chunks around its image. */
const png = () =>
  new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]),
    ...chunk('tEXt', ascii('Location\0Home')),
    ...chunk('eXIf', ascii(GPS)),
    ...chunk('iTXt', ascii('Author\0\0\0\0\0Avery')),
    ...chunk('zTXt', ascii('Comment\0\0xx')),
    ...chunk('tIME', [7, 234, 12, 12, 10, 0, 0]),
    ...chunk('IDAT', [1, 2, 3]),
    ...chunk('IEND', []),
  ]);
const le = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
/** A VP8 picture chunk's payload: long enough for its own frame tag and start code. */
const VP8 = [9, 9, 9, 0x9d, 0x01, 0x2a, 1, 0, 1, 0, 9, 9];
const rc = (type: string, data: number[]) => [...ascii(type), ...le(data.length), ...data, ...(data.length & 1 ? [0] : [])];
/** A WebP (extended) carrying EXIF (odd length, padded) and XMP, with their flags set. */
const webp = () => {
  const body = [...ascii('WEBP'), ...rc('VP8X', [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...rc('VP8 ', VP8), ...rc('EXIF', ascii(GPS)), ...rc('XMP ', ascii('<x:xmpmeta>Home</x:xmpmeta>'))];
  return new Uint8Array([...ascii('RIFF'), ...le(body.length), ...body]);
};
const text = (b: Uint8Array) => String.fromCharCode(...b);

describe('hidden details are taken out of the bytes', () => {
  it('JPEG: drops Exif (GPS, camera), IPTC and comments; keeps JFIF, the colour profile and the image data', () => {
    const out = strip.stripJpeg(jpeg())!;
    const t = text(out);
    expect(t).not.toContain('GPS');
    expect(t).not.toContain('Exif');
    expect(t).not.toContain('Canon');
    expect(t).not.toContain('IPTC');
    expect(t).not.toContain('secret comment');
    expect(t).toContain('JFIF');
    expect(t).toContain('ICC_PROFILE');
    expect([...out.slice(0, 2)]).toEqual([0xff, 0xd8]);
    // The image data from the start of scan to the end, byte for byte.
    const src = jpeg();
    const sos = (b: Uint8Array) => b.findIndex((v, i) => v === 0xff && b[i + 1] === 0xda);
    expect([...out.slice(sos(out))]).toEqual([...src.slice(sos(src))]);
  });

  it('PNG: drops eXIf, tEXt, iTXt, zTXt and tIME; keeps IHDR, IDAT and IEND', () => {
    const t = text(strip.stripPng(png())!);
    for (const gone of ['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME', 'GPS', 'Home', 'Avery']) expect(t, gone).not.toContain(gone);
    for (const kept of ['IHDR', 'IDAT', 'IEND']) expect(t, kept).toContain(kept);
  });

  it('WebP: drops EXIF and XMP, clears their flags and fixes the RIFF size', () => {
    const out = strip.stripWebp(webp())!;
    const t = text(out);
    for (const gone of ['EXIF', 'XMP ', 'GPS', 'Home']) expect(t, gone).not.toContain(gone);
    expect(t).toContain('VP8X');
    expect(t).toContain('VP8 ');
    expect(out[20] & 0x0c).toBe(0); // VP8X flags byte
    expect(out[4] | (out[5] << 8) | (out[6] << 16) | (out[7] << 24)).toBe(out.length - 8);
  });

  it('JPEG: walks every marker, between progressive scans too, and stops at the image’s own end', () => {
    const scan = (data: number[]) => [0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, ...data];
    const progressive = new Uint8Array([
      0xff, 0xd8,
      ...seg(0xe0, ascii('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')),
      ...seg(0xe2, ascii('ICC_PROFILE\0\x01\x01sRGB')),
      ...seg(0xe2, ascii(`MPF\0 II*\0 Exif ${GPS}`)), // MPF: extra images with their own Exif
      ...seg(0xe0, ascii('Other\0 tracker')), // APP0 that isn't JFIF
      ...seg(0xee, ascii('NotAdobe tracker')), // APP14 that isn't Adobe's
      ...seg(0xdb, [0, ...new Array(64).fill(1)]),
      ...scan([0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33]), // a stuffed byte and a restart inside the data
      ...seg(0xe1, ascii(`Exif\0\0${GPS} between scans`)),
      ...seg(0xfe, ascii('comment between scans')),
      ...seg(0xc4, [0, 1, 2, 3]), // a Huffman table between scans: part of the picture
      ...scan([0x44, 0x55]),
      0xff, 0xff, 0xd9, // fill, then the end
      ...ascii(`ftypmp4 Motion Photo video ${GPS}`), // after the end: a phone's Motion Photo
    ]);
    const out = strip.stripJpeg(progressive)!;
    const t = text(out);
    for (const gone of ['GPS', 'MPF', 'Exif', 'Other', 'tracker', 'comment', 'Motion', 'ftyp']) expect(t, gone).not.toContain(gone);
    expect(t).toContain('JFIF');
    expect(t).toContain('ICC_PROFILE');
    expect([...out.slice(-2)]).toEqual([0xff, 0xd9]);
    // Both scans and the table between them, their data as it was (stuffed byte and restart included).
    expect(t.split('\xff\xda').length - 1).toBe(2);
    expect(t).toContain('\x11\xff\x00\x22\xff\xd0\x33');
    expect([...out]).toEqual(expect.arrayContaining([0xc4]));
    // No end at all: refused. An end with no image before it: refused.
    expect(strip.stripJpeg(progressive.slice(0, progressive.indexOf(0x44) + 2))).toBeNull();
    expect(strip.stripJpeg(new Uint8Array([0xff, 0xd8, ...seg(0xe0, ascii('JFIF\0')), 0xff, 0xd9]))).toBeNull();
    // Adobe's colour note stays.
    expect(text(strip.stripJpeg(new Uint8Array([0xff, 0xd8, ...seg(0xee, ascii('Adobe\0\x64')), ...scan([1]), 0xff, 0xd9]))!)).toContain('Adobe');
  });

  it('PNG and WebP keep only what draws the picture: C2PA, private and unknown chunks go', () => {
    const p = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]), ...chunk('caBX', ascii('c2pa manifest')), ...chunk('prVt', ascii(GPS)), ...chunk('sRGB', [0]), ...chunk('IDAT', [1]), ...chunk('IEND', [])]);
    const pt = text(strip.stripPng(p)!);
    for (const gone of ['caBX', 'c2pa', 'prVt', 'GPS']) expect(pt, gone).not.toContain(gone);
    for (const kept of ['IHDR', 'sRGB', 'IDAT', 'IEND']) expect(pt, kept).toContain(kept);
    // Must start with IHDR.
    expect(strip.stripPng(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('tEXt', ascii('x')), ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]), ...chunk('IEND', [])]))).toBeNull();

    const webpOf = (...chunks: number[][]) => {
      const body = [...ascii('WEBP'), ...chunks.flat()];
      return new Uint8Array([...ascii('RIFF'), ...le(body.length), ...body]);
    };
    // Unknown and C2PA chunks go; ICC's flag goes with its chunk.
    const w = strip.stripWebp(webpOf(rc('VP8X', [0x2c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), rc('VP8 ', VP8), rc('C2PA', ascii('manifest')), rc('ZZZZ', ascii(GPS))))!;
    expect(text(w)).not.toMatch(/C2PA|ZZZZ|GPS|manifest/);
    expect(w[20] & 0x2c).toBe(0);
    // A RIFF/WEBP with no picture (only a JUNK chunk of HTML) is refused, and so is one that starts with anything else.
    expect(strip.stripWebp(webpOf(rc('JUNK', ascii('<html><script>alert(1)</script></html>'))))).toBeNull();
    expect(strip.stripWebp(webpOf(rc('JUNK', ascii('<html>')), rc('VP8 ', VP8)))).toBeNull();
    expect(strip.stripWebp(webpOf(rc('VP8X', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), rc('ICCP', [1, 2])))).toBeNull(); // header, no picture
    // An empty or too-short picture chunk is no picture: refused, at the top and inside a frame.
    for (const pic of [rc('VP8 ', []), rc('VP8 ', [1, 2, 3, 4]), rc('VP8L', []), rc('VP8L', [0x2f, 0, 0])]) expect(strip.stripWebp(webpOf(pic)), JSON.stringify(pic.slice(0, 8))).toBeNull();
    expect(strip.stripWebp(webpOf(rc('VP8L', [0x2f, 0, 0, 0, 0])))).not.toBeNull();
    expect(strip.stripWebp(webpOf(rc('VP8X', [0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0]), rc('ANMF', [...new Array(16).fill(0), ...rc('VP8 ', [])])))).toBeNull();
    // A picture chunk that claims more than the file holds: refused.
    const short = webpOf(rc('VP8 ', VP8));
    short[16] = 0x40;
    expect(strip.stripWebp(short)).toBeNull();
  });

  it('JPEG: only the markers that draw the picture; JFIF without its thumbnail; JFXX, JPGn, DNL and reserved markers go', () => {
    const jfifThumb = ascii('JFIF\0\x01\x02\x01\0\x48\0\x48\x02\x01'); // a 2x1 thumbnail follows: 6 bytes of RGB
    const f = new Uint8Array([
      0xff, 0xd8,
      ...seg(0xe0, [...jfifThumb, ...ascii('GPSGPS')]),
      ...seg(0xe0, ascii(`JFXX\0\x10 thumb Exif ${GPS}`)),
      ...seg(0xf7, ascii(`JPG7 hidden ${GPS}`)),
      ...seg(0x02, ascii('reserved hidden')),
      ...seg(0xdc, [0, 1, ...ascii('DNL hidden')]),
      ...seg(0xde, ascii('DHP hidden')),
      ...seg(0xdd, [0, 4]), // DRI: kept
      ...seg(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]), // SOF0: kept
      0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x12,
      0xff, 0xd9,
    ]);
    const out = strip.stripJpeg(f)!;
    const t = text(out);
    for (const gone of ['GPS', 'JFXX', 'thumb', 'hidden', 'JPG7', 'DNL', 'DHP']) expect(t, gone).not.toContain(gone);
    // JFIF stays as its 14-byte header, with the thumbnail's size set to 0x0.
    expect([...out.slice(2, 20)]).toEqual([0xff, 0xe0, 0, 16, ...jfifThumb.slice(0, 12), 0, 0]);
    expect([...out]).toEqual(expect.arrayContaining([0xdd, 0xc0]));
    // A restart marker outside scan data is refused, even when the bytes after it would read as a length.
    expect(strip.stripJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 1, 0xff, 0xd9]))).toBeNull();
    expect(strip.stripJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd0, 0, 4, 0, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 1, 0xff, 0xd9]))).toBeNull();
  });

  it('WebP animation frames: only what draws them is kept inside, and each must hold a picture', () => {
    const webpOf = (...chunks: number[][]) => {
      const body = [...ascii('WEBP'), ...chunks.flat()];
      return new Uint8Array([...ascii('RIFF'), ...le(body.length), ...body]);
    };
    const frame = (...subs: number[][]) => rc('ANMF', [...new Array(16).fill(0), ...subs.flat()]);
    const vp8x = rc('VP8X', [0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    // Only an empty frame: refused.
    expect(strip.stripWebp(webpOf(vp8x, rc('ANIM', [0, 0, 0, 0, 0, 0]), frame()))).toBeNull();
    expect(strip.stripWebp(webpOf(vp8x, frame(rc('ALPH', [1, 2]))))).toBeNull();
    // EXIF and XMP nested in a frame go; the picture stays, and the sizes add up.
    const out = strip.stripWebp(webpOf(vp8x, rc('ANIM', [0, 0, 0, 0, 0, 0]), frame(rc('VP8 ', VP8), rc('EXIF', ascii(GPS)), rc('XMP ', ascii('<x>Home</x>')))))!;
    const t = text(out);
    for (const gone of ['EXIF', 'XMP', 'GPS', 'Home']) expect(t, gone).not.toContain(gone);
    expect(t).toContain('VP8 ');
    expect(out[4] | (out[5] << 8) | (out[6] << 16) | (out[7] << 24)).toBe(out.length - 8);
    const anmf = t.indexOf('ANMF');
    expect(out[anmf + 4]).toBe(16 + 8 + VP8.length); // the frame header and its one VP8 chunk
  });

  it('a crafted file of countless tiny blocks is refused quickly, never walked into memory', () => {
    const FIVE_MB = 5 * 1024 * 1024 - 64;
    const heap = () => process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers;
    const cases: [string, Uint8Array, (b: Uint8Array) => Uint8Array | null][] = [];
    // JPEG: 1.3 million restart markers, and a million empty DQT segments.
    const rst = new Uint8Array(FIVE_MB);
    rst.set([0xff, 0xd8]);
    for (let k = 2; k + 1 < rst.length; k += 2) rst.set([0xff, 0xd0], k);
    cases.push(['RST markers', rst, strip.stripJpeg]);
    const empty = new Uint8Array(FIVE_MB);
    empty.set([0xff, 0xd8]);
    for (let k = 2; k + 3 < empty.length; k += 4) empty.set([0xff, 0xdb, 0, 2], k);
    cases.push(['empty segments', empty, strip.stripJpeg]);
    // WebP: thousands of empty ALPH chunks after a picture.
    const alph = new Uint8Array(FIVE_MB);
    alph.set([...ascii('RIFF'), ...le(FIVE_MB - 8), ...ascii('WEBP'), ...rc('VP8 ', VP8)]);
    for (let k = 32; k + 7 < alph.length; k += 8) alph.set([...ascii('ALPH'), 0, 0, 0, 0], k);
    cases.push(['ALPH chunks', alph, strip.stripWebp]);
    // PNG: countless empty pHYs chunks after IHDR.
    const png = new Uint8Array(FIVE_MB);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])]);
    for (let k = 33; k + 11 < png.length; k += 12) png.set([0, 0, 0, 0, ...ascii('pHYs'), 0, 0, 0, 0], k);
    cases.push(['PNG chunks', png, strip.stripPng]);
    for (const [name, file, fn] of cases) {
      const before = heap();
      const t0 = Date.now();
      expect(fn(file), name).toBeNull();
      expect(Date.now() - t0, name).toBeLessThan(2000);
      // The old walk grew by 150–300 MB here; now it holds at most one copy of the file.
      expect(heap() - before, name).toBeLessThan(40 * 1024 * 1024);
    }
    // A well-formed file with more blocks than any photo has is refused too.
    const manyDqt = new Uint8Array([0xff, 0xd8, ...new Array(strip.JPEG_MAX_SEGMENTS).fill([0xff, 0xdb, 0, 2]).flat(), 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 1, 0xff, 0xd9]);
    expect(strip.stripJpeg(manyDqt)).toBeNull();
    expect(strip.stripJpeg(new Uint8Array([0xff, 0xd8, ...new Array(10).fill([0xff, 0xdb, 0, 2]).flat(), 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 1, 0xff, 0xd9]))).not.toBeNull();
    const manyPhys = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]), ...new Array(strip.PNG_MAX_CHUNKS).fill(chunk('pHYs', [])).flat(), ...chunk('IEND', [])]);
    expect(strip.stripPng(manyPhys)).toBeNull();
    expect(strip.JPEG_MAX_SEGMENTS).toBe(1000);
    expect(strip.WEBP_MAX_CHUNKS).toBe(1000);
    expect(strip.PNG_MAX_CHUNKS).toBe(5000);
  });

  it('refuses a file that does not read cleanly rather than keep it with its details', () => {
    expect(strip.stripJpeg(jpeg().slice(0, 30))).toBeNull();
    expect(strip.stripJpeg(new Uint8Array([0xff, 0xd8, 0x00, 0x00]))).toBeNull();
    // Whole segments but no image data: refused.
    expect(strip.stripJpeg(new Uint8Array([0xff, 0xd8, ...seg(0xe0, ascii('JFIF\0'))]))).toBeNull();
    expect(strip.stripJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2]))).toBeNull();
    expect(strip.stripPng(png().slice(0, png().length - 12))).toBeNull(); // no IEND
    const bad = webp();
    bad[16] = 0xff; // VP8X's size claims more than there is
    bad[17] = 0xff;
    expect(strip.stripWebp(bad)).toBeNull();
    expect(strip.stripMetadata(new Uint8Array(ascii('<svg/>')), 'image/svg+xml' as never)).toBeNull();
  });
});

// ── The Guest Book with a review to add photos to ─────────────────────────────────────────────────────────────────────
let star: number;
let lantern: number;
beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  bucket = new FakeBucket();
  session = null;
  mail.photo.mockClear();
  vi.unstubAllEnvs();
  vi.stubEnv('SITE', 'testcandles');
  exec(`INSERT INTO menus (id, slug, title, status) VALUES (1, 'winter', 'Winter', 'current')`);
  exec(`INSERT INTO products (id, slug, name, menu_id, price, images, visible) VALUES (900, 'star', 'Star', 1, 20, '[]', 1), (901, 'lantern', 'Lantern', 1, 40, '[]', 1)`);
  star = 900;
  lantern = 901;
  exec(`INSERT INTO customers (id, name, email) VALUES (1, 'Avery Rose Smith', 'avery@example.com')`);
  exec(`INSERT INTO orders (id, customer_id, status, total_amount, delivered_at, review_token) VALUES (1, 1, 'delivered', 60, datetime('now', '-10 days'), '${TOKEN}')`);
  exec(`INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (1, 900, 1, 20), (1, 901, 1, 40)`);
});

const saveReview = (pieces: { productId: number; rating: number }[]) =>
  postReview(
    new Request(`${HERE}/api/review/x`, { method: 'POST', headers: { 'Content-Type': 'application/json', origin: HERE }, body: JSON.stringify({ rating: 5, comment: 'Lovely', pieces: pieces.map((p) => ({ ...p, comment: '' })) }) }),
    { params: Promise.resolve({ token: TOKEN }) }
  );
const send = (productId: number, bytes: Uint8Array, o: { origin?: string; type?: string; length?: string | null; token?: string } = {}) => {
  const body = new FormData();
  body.set('productId', String(productId));
  body.set('photo', new File([bytes as BlobPart], 'photo.jpg', { type: o.type ?? 'image/jpeg' }));
  const req = new Request(`${HERE}/api/review/x/photo`, { method: 'POST', headers: { origin: o.origin ?? HERE }, body });
  return (async () => {
    const buf = await req.arrayBuffer();
    const headers = new Headers(req.headers);
    if (o.length === null) headers.delete('content-length');
    else headers.set('content-length', o.length ?? String(buf.byteLength));
    return upload.POST(new Request(req.url, { method: 'POST', headers, body: buf }), { params: Promise.resolve({ token: o.token ?? TOKEN }) });
  })();
};
const remove = (productId: number, origin = HERE) => upload.DELETE(new Request(`${HERE}/api/review/x/photo?productId=${productId}`, { method: 'DELETE', headers: { origin } }), { params: Promise.resolve({ token: TOKEN }) });
const see = (id: number | string) => servePhoto(new Request(`${HERE}/api/review-photos/${id}`), { params: Promise.resolve({ id: String(id) }) });
const act = (id: number, action: unknown, origin = HERE) =>
  decide(new Request(`${HERE}/api/admin/review-photos/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', origin }, body: JSON.stringify({ action }) }), { params: Promise.resolve({ id: String(id) }) });
const photoRows = () => sqlite.prepare('SELECT id, entry_id, product_id, r2_key, content_type, status FROM review_photos ORDER BY id').all() as { id: number; entry_id: number; product_id: number; r2_key: string; content_type: string; status: string }[];
const entryId = () => one<{ id: number }>('SELECT id FROM guest_book WHERE order_id = 1').id;

describe('adding a photo', () => {
  it('keeps it waiting, without its hidden details, under a key the server made, and tells the shop', async () => {
    await saveReview([{ productId: star, rating: 5 }]);
    const res = await send(star, jpeg());
    expect(res.status).toBe(200);
    const row = photoRows()[0]!;
    expect(row).toMatchObject({ product_id: star, status: 'pending', content_type: 'image/jpeg' });
    expect(row.r2_key).toMatch(new RegExp(`^reviews/${entryId()}/[0-9a-f]{24}\\.jpg$`));
    const kept = bucket.files.get(row.r2_key)!;
    expect(text(kept.bytes)).not.toContain('GPS');
    expect(text(kept.bytes)).not.toContain('Exif');
    expect(kept.type).toBe('image/jpeg');
    expect(mail.photo).toHaveBeenCalledWith({ orderId: 1, name: 'Avery S.', piece: 'Star' });
  });

  it('tells the shop at most once an hour for each review, however often its photos change', async () => {
    await saveReview([{ productId: star, rating: 5 }, { productId: lantern, rating: 4 }]);
    await send(star, jpeg());
    await send(star, png());
    await send(lantern, jpeg());
    expect(mail.photo).toHaveBeenCalledTimes(1);
    expect(photoRows()).toHaveLength(2);
  });

  it('takes the type from the bytes, never the label; refuses SVG, HTML and anything else', async () => {
    await saveReview([{ productId: star, rating: 5 }]);
    expect((await send(star, png(), { type: 'image/jpeg' })).status).toBe(200);
    expect(photoRows()[0]!.content_type).toBe('image/png');
    for (const bad of ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', '<!doctype html><script>alert(1)</script>', 'GIF89a....']) {
      expect((await send(star, new Uint8Array(ascii(bad)), { type: 'image/jpeg' })).status, bad).toBe(415);
    }
    // A JPEG that starts right but doesn't read cleanly is refused, never kept with its details.
    expect((await send(star, jpeg().slice(0, 40))).status).toBe(415);
    expect(photoRows()).toHaveLength(1);
  });

  it('refuses before reading: no size, or more than 5 MB', async () => {
    await saveReview([{ productId: star, rating: 5 }]);
    expect((await send(star, jpeg(), { length: null })).status).toBe(411);
    expect((await send(star, jpeg(), { length: String(6 * 1024 * 1024) })).status).toBe(413);
    expect(photoRows()).toHaveLength(0);
  });

  it('only from this site, only on a review that is saved and open, only of a piece rated on it', async () => {
    expect((await send(star, jpeg(), { origin: 'https://evil.example' })).status).toBe(403);
    expect((await send(star, jpeg(), { token: 'tok_NOPE_NOPE_NOPE_NOPE' })).status).toBe(404);
    expect((await send(star, jpeg())).status).toBe(409); // no review saved yet
    await saveReview([{ productId: star, rating: 5 }]);
    expect((await send(lantern, jpeg())).status).toBe(400); // in the order, but not rated
    expect((await send(777, jpeg())).status).toBe(400); // not in the order
    exec(`UPDATE orders SET delivered_at = datetime('now', '-120 days') WHERE id = 1`);
    expect((await send(star, jpeg())).status).toBe(409); // the 90 days are over
    exec(`UPDATE orders SET status = 'shipped' WHERE id = 1`);
    expect((await send(star, jpeg())).status).toBe(409);
    expect(photoRows()).toHaveLength(0);
    expect(bucket.files.size).toBe(0);
  });

  it('a new photo replaces the old one (file deleted) and waits again, even after approval', async () => {
    await saveReview([{ productId: star, rating: 5 }]);
    await send(star, jpeg());
    const first = photoRows()[0]!;
    exec(`UPDATE review_photos SET status = 'approved'`);
    await send(star, png());
    const now = photoRows()[0]!;
    expect(now.id).toBeGreaterThan(first.id); // a new row: an old click can't approve it
    expect(now.status).toBe('pending');
    expect(now.r2_key).not.toBe(first.r2_key);
    expect(bucket.files.has(first.r2_key)).toBe(false);
    expect([...bucket.files.keys()]).toEqual([now.r2_key]);
  });

  it('the buyer can take it off (row and file); a piece they stop rating loses it too', async () => {
    await saveReview([{ productId: star, rating: 5 }, { productId: lantern, rating: 4 }]);
    await send(star, jpeg());
    await send(lantern, png());
    expect((await remove(star, 'https://evil.example')).status).toBe(403);
    expect((await remove(star)).status).toBe(200);
    expect(photoRows().map((r) => r.product_id)).toEqual([lantern]);
    expect((await remove(star)).status).toBe(404);
    await saveReview([{ productId: star, rating: 5 }]); // Lantern no longer rated
    expect(photoRows()).toHaveLength(0);
    expect(bucket.files.size).toBe(0);
  });
});

describe('who sees it', () => {
  beforeEach(async () => {
    await saveReview([{ productId: star, rating: 5 }]);
    await send(star, jpeg());
  });

  it('nobody but the shop until it is approved: a waiting photo is the same 404 as a missing one', async () => {
    const id = photoRows()[0]!.id;
    for (const r of [await see(id), await see(9999), await see('abc'), await see('01'), await see('-1')]) {
      expect(r.status).toBe(404);
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    }
    session = { user: { role: 'customer' } };
    expect((await see(id)).status).toBe(404);
    session = { user: { role: 'admin' } };
    const res = await see(id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-type')).toBe('image/jpeg');
  });

  it('approved: public, briefly cached, its type locked (nosniff, a sandbox with no sources, same-origin)', async () => {
    const id = photoRows()[0]!.id;
    session = { user: { role: 'admin' } };
    expect((await act(id, 'approve')).status).toBe(200);
    session = null;
    const res = await see(id);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    // Only the plain id: never a spelling that a number parser would read as the same one.
    for (const odd of [`0${id}`, `${id}.0`, `${id}e0`, ` ${id}`]) expect((await see(odd)).status, odd).toBe(404);
    expect(text(new Uint8Array(await res.arrayBuffer()))).not.toContain('GPS');
    // On the piece's page, with its review.
    const r = (await gb.pieceReviews(db(), star))[0]!;
    expect(r.photo).toBe(`/api/review-photos/${id}`);
  });

  it('a hidden review shows no photo, and neither does a piece no longer rated', async () => {
    const id = photoRows()[0]!.id;
    exec(`UPDATE review_photos SET status = 'approved'`);
    exec(`UPDATE guest_book SET hidden = 1, hidden_reason = 'Abusive, hateful or harassing'`);
    expect((await see(id)).status).toBe(404);
    expect((await gb.pieceReviews(db(), star))[0]!.photo).toBeNull();
    exec(`UPDATE guest_book SET hidden = 0`);
    expect((await see(id)).status).toBe(200);
    exec(`DELETE FROM piece_ratings`);
    expect((await see(id)).status).toBe(404);
  });

  it('never through the public image route: it serves products/ only', async () => {
    const key = photoRows()[0]!.r2_key;
    const res = await serveImage(new Request(`${HERE}/api/images/${key}`), { params: Promise.resolve({ key: key.split('/') }) });
    expect(res.status).toBe(404);
  });

  it('a waiting photo is not on the piece page; Admin → Reviews lists it as waiting', async () => {
    expect((await gb.pieceReviews(db(), star))[0]!.photo).toBeNull();
    expect(await rp.pendingPhotoCount(db())).toBe(1);
    const e = (await gb.listEntries(db()))[0]!;
    expect(e.pieces.find((p) => p.productId === star)?.photo).toMatchObject({ status: 'pending' });
  });
});

describe('the shop decides', () => {
  let id: number;
  beforeEach(async () => {
    await saveReview([{ productId: star, rating: 5 }]);
    await send(star, jpeg());
    id = photoRows()[0]!.id;
    session = { user: { role: 'admin' } };
  });

  it('only a signed-in admin from the site itself', async () => {
    expect((await act(id, 'approve', 'https://evil.example')).status).toBe(403);
    session = null;
    expect((await act(id, 'approve')).status).toBe(401);
    expect(photoRows()[0]!.status).toBe('pending');
  });

  it('approve shows it; decline deletes a waiting one, row and file, at once', async () => {
    expect((await act(id, 'nope')).status).toBe(400);
    expect((await act(id, 'remove')).status).toBe(409); // not shown yet: decline it
    expect((await act(id, 'approve')).status).toBe(200);
    expect(photoRows()[0]!.status).toBe('approved');
    expect((await act(id, 'approve')).status).toBe(409);
    expect((await act(id, 'decline')).status).toBe(409); // shown: remove it
    expect((await act(id, 'remove')).status).toBe(200);
    expect(photoRows()).toHaveLength(0);
    expect(bucket.files.size).toBe(0);
    expect((await act(id, 'approve')).status).toBe(404);
  });

  it('an Approve for the photo the owner saw never approves one the buyer swapped in after', async () => {
    const seen = id;
    await send(star, png()); // the buyer replaces it while the owner looks at the first
    const swapped = photoRows()[0]!;
    expect(swapped.id).not.toBe(seen);
    const res = await act(seen, 'approve');
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toContain('replaced it since you looked');
    expect(photoRows()[0]).toMatchObject({ id: swapped.id, status: 'pending' });
    session = null;
    expect((await see(swapped.id)).status).toBe(404);
  });

  it('a decision that changes nothing (the photo replaced or decided a moment before) says so, never "shown"', async () => {
    const real = d1(sqlite);
    const raced = new Proxy(real, {
      get(t, k) {
        if (k !== 'prepare') return (t as unknown as Record<string | symbol, unknown>)[k];
        return (sql: string) => {
          const st = real.prepare(sql);
          if (!/^UPDATE review_photos SET status = 'approved'/.test(sql.trim())) return st;
          return { bind: () => ({ run: async () => ({ meta: { changes: 0 } }) }) };
        };
      },
    }) as D1Database;
    expect(await rp.decideReviewPhoto(raced, bucket as unknown as R2Bucket, id, 'approve')).toBe('not_found');
    exec('DELETE FROM review_photos');
    expect(await rp.decideReviewPhoto(d1(sqlite), bucket as unknown as R2Bucket, id, 'decline')).toBe('not_found');
  });

  it('decline on a waiting photo deletes it', async () => {
    expect((await act(id, 'decline')).status).toBe(200);
    expect(photoRows()).toHaveLength(0);
    expect(bucket.files.size).toBe(0);
  });
});

describe('deleted with its review', () => {
  it('deleting the account deletes the photos, rows and files, at once', async () => {
    await saveReview([{ productId: star, rating: 5 }]);
    await send(star, jpeg());
    exec(`INSERT INTO orders (id, customer_id, status, total_amount) VALUES (2, NULL, 'delivered', 10)`);
    exec(`INSERT INTO guest_book (id, order_id, customer_id, rating, display_name) VALUES (50, 2, NULL, 4, 'Sam')`);
    exec(`INSERT INTO piece_ratings (entry_id, product_id, rating) VALUES (50, 900, 4)`);
    exec(`INSERT INTO review_photos (entry_id, product_id, r2_key, content_type) VALUES (50, 900, 'reviews/50/other.jpg', 'image/jpeg')`);
    await bucket.put('reviews/50/other.jpg', new Uint8Array([1]));
    expect(await deleteCustomerAccount(db(), 1, bucket as unknown as R2Bucket)).toEqual({ ok: true });
    expect(photoRows().map((r) => r.entry_id)).toEqual([50]); // someone else's stays
    expect([...bucket.files.keys()]).toEqual(['reviews/50/other.jpg']);
  });

  it('the daily sweep: rows whose review or rating is gone go with their files; stray files once settled', async () => {
    await saveReview([{ productId: star, rating: 5 }]);
    await send(star, jpeg());
    const kept = photoRows()[0]!.r2_key;
    bucket.files.get(kept)!.uploaded = new Date(Date.now() - 3 * 3600_000); // a photo in use is kept, however old
    exec(`INSERT INTO review_photos (entry_id, product_id, r2_key, content_type) VALUES (999, 900, 'reviews/999/gone.jpg', 'image/jpeg')`);
    await bucket.put('reviews/999/gone.jpg', new Uint8Array([1]));
    await bucket.put('reviews/1/stray-old.jpg', new Uint8Array([1]));
    bucket.files.get('reviews/1/stray-old.jpg')!.uploaded = new Date(Date.now() - 2 * 3600_000);
    await bucket.put('reviews/1/stray-new.jpg', new Uint8Array([1])); // an upload in progress
    await bucket.put('products/keep.jpg', new Uint8Array([1]));
    expect(await purgeReviewPhotos(db(), bucket as unknown as R2Bucket)).toEqual({ rows: 1, files: 2 });
    expect(photoRows().map((r) => r.r2_key)).toEqual([kept]);
    expect([...bucket.files.keys()].sort()).toEqual(['products/keep.jpg', kept, 'reviews/1/stray-new.jpg'].sort());
    // A piece no longer rated: its row and file go too.
    exec('DELETE FROM piece_ratings');
    expect(await purgeReviewPhotos(db(), bucket as unknown as R2Bucket)).toEqual({ rows: 1, files: 1 });
    expect(photoRows()).toHaveLength(0);
  });
});

describe('the rest of the site', () => {
  it('no two Workers share an image bucket (the daily sweep deletes files under reviews/ that its own database does not name)', () => {
    const toml = readFileSync(path.join(process.cwd(), 'wrangler.toml'), 'utf8');
    const buckets = [...toml.matchAll(/binding\s*=\s*"IMAGES"\s*\n\s*bucket_name\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(buckets.length).toBeGreaterThan(1);
    expect(buckets.length).toBe((toml.match(/binding\s*=\s*"IMAGES"/g) ?? []).length);
    expect(new Set(buckets).size).toBe(buckets.length);
  });

  it("publiSH's own site takes none of these writes", () => {
    for (const p of [`/api/review/${TOKEN}/photo`, '/api/admin/review-photos/1']) {
      for (const method of ['POST', 'PUT', 'DELETE']) expect(showcaseGate(new Request(`https://publish.example${p}`, { method }))?.status, `${method} ${p}`).toBe(405);
    }
  });

  it('the privacy page and the terms say a photo shows only once approved, and goes with its review', () => {
    const privacy = readFileSync(path.join(process.cwd(), 'components/policies/PrivacyBody.tsx'), 'utf8');
    expect(privacy).toContain('it shows only after we approve it');
    expect(privacy).toContain('where and when it was taken, the');
    expect(privacy).toContain('which deletes them at once, with their photos');
    const terms = readFileSync(path.join(process.cwd(), 'components/policies/TermsBody.tsx'), 'utf8');
    expect(terms.match(/You may add one photo for each of the/g)).toHaveLength(2);
  });
});
