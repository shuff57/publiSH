// Etsy's listings download (EtsyListingsDownload.csv) read into plain listings, and the one safe way to copy a
// listing's photos off Etsy. Shared by a hosted shop's Admin → Pieces → "Import from Etsy" (lib/etsy-hosted.ts) and
// the makers directory's free link cards. Imports nothing with server code, so the browser can read and preview a
// file with it too.
//
// Where the file comes from: Etsy → Shop Manager → Settings → Options → Download Data → Download CSV. Etsy's help page
// (help.etsy.com, "How to Download Your Listing Information") says it holds the shop's ACTIVE listings with Title,
// Description, Price, Currency code, Quantity, Tags, Materials, Image URLs and SKU. Sellers' and migration tools'
// notes spell the headers TITLE, DESCRIPTION, PRICE, CURRENCY_CODE, QUANTITY, TAGS, MATERIALS, IMAGE1 ... IMAGE10,
// VARIATION columns and SKU, and say a listing's variants or extra photos can come on extra rows.
//
// NOTE: headers not yet checked against a real Etsy file. So the match is forgiving: any case, spaces or underscores
// ("Currency code", "CURRENCY_CODE"), IMAGE1..IMAGE10 or one "Image URLs" column, and VARIATION columns ignored. A
// row with no title, or the same listing again, adds its photos to the listing above it.

import { readCappedBytes } from './read-capped';

// ── Limits ────────────────────────────────────────────────────────────────────────────────────────

/** The largest file read (Etsy's own download of a big shop is well under this). */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** The most rows read, not counting the header row. */
export const MAX_ROWS = 2000;
/** What Piece allows (lib/catalog-validate.ts). */
export const NAME_MAX = 80;
export const STORY_MAX = 2000;
export const MATERIAL_MAX = 120;
/** The photos kept per listing (Etsy allows 10). */
export const PHOTOS_MAX = 10;

/** Where to get the right file, said whenever a file isn't it. */
export const WHERE_TO_GET = 'On Etsy, open Shop Manager → Settings → Options → Download Data, and press Download CSV for your listings.';

// ── A small RFC 4180 reader ───────────────────────────────────────────────────────────────────────

/** The most fields one row may have. Etsy's download has about 30 columns; more is not that file. */
export const MAX_FIELDS = 200;

/**
 * The longest one cell may be, as written in the file. Etsy caps a description at a few thousand characters; a cell
 * far longer is not that file, and a 5 MB cell would cost a Worker its memory in the copies made of it.
 */
export const MAX_CELL = 100_000;

/** A file the reader refuses part-way (a row far too wide, a cell far too long), with the reason in words. */
export class CsvError extends Error {}

const tooLong = () => new CsvError(`One cell is too long. Is this the Etsy listings file? ${WHERE_TO_GET}`);

const COMMA = 44;
const QUOTE = 34;
const CR = 13;
const LF = 10;

/**
 * Rows of fields. Handles quoted fields, doubled quotes inside them, commas and newlines inside quotes, CRLF, LF or
 * CR line ends, and a byte-order mark. A quote in the middle of an unquoted field is kept as text, as spreadsheets do,
 * and text after a closing quote is kept too. Blank lines are dropped. `maxRows` stops reading once that many rows
 * are in (the caller then refuses the file). A row with more than `maxFields` fields throws a CsvError.
 *
 * Fields are cut out of the text with slice(), never built a character at a time: a 5 MB file read that way held
 * about 158 MB, more than a Worker has. Doubled quotes are only looked for inside a quoted field. A cell longer than
 * `maxCell` as written throws a CsvError, checked before it is copied at all.
 */
export function parseCsv(text: string, maxRows = Infinity, maxFields = MAX_FIELDS, maxCell = MAX_CELL): string[][] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const n = s.length;
  const rows: string[][] = [];
  /** Where the next comma or line end is, from `from` (n when none). */
  const endOfField = (from: number) => {
    let j = from;
    while (j < n) {
      const c = s.charCodeAt(j);
      if (c === COMMA || c === CR || c === LF) break;
      j++;
    }
    return j;
  };
  let i = 0;
  while (i < n) {
    const row: string[] = [];
    for (;;) {
      let value: string;
      if (s.charCodeAt(i) === QUOTE) {
        // A quoted field: up to the first quote that isn't doubled (or the end of the file).
        const start = i + 1;
        let j = start;
        let doubled = false;
        let close = -1;
        while (j < n) {
          const q = s.indexOf('"', j);
          if (q === -1) break;
          if (s.charCodeAt(q + 1) === QUOTE) {
            doubled = true;
            j = q + 2;
            continue;
          }
          close = q;
          break;
        }
        const stop = close === -1 ? n : close;
        const after = close === -1 ? n : close + 1;
        // Text after the closing quote (`"a"b`) stays part of the field, as text.
        const end = endOfField(after);
        if (stop - start + (end - after) > maxCell) throw tooLong();
        const inner = s.slice(start, stop);
        value = doubled ? inner.split('""').join('"') : inner;
        if (end > after) value += s.slice(after, end);
        i = end;
      } else {
        const end = endOfField(i);
        if (end - i > maxCell) throw tooLong();
        value = s.slice(i, end);
        i = end;
      }
      row.push(value);
      if (row.length > maxFields) throw new CsvError(`A row in that file has more than ${maxFields} columns, so it isn’t Etsy’s listings download. ${WHERE_TO_GET}`);
      if (i < n && s.charCodeAt(i) === COMMA) {
        i++;
        continue;
      }
      break;
    }
    // A line end (CRLF counts once), or the end of the file.
    if (i < n) i += s.charCodeAt(i) === CR && s.charCodeAt(i + 1) === LF ? 2 : 1;
    if (row.length > 1 || row[0] !== '') rows.push(row);
    if (rows.length >= maxRows) return rows;
  }
  return rows;
}

// ── Headers ───────────────────────────────────────────────────────────────────────────────────────

/** A header as compared: lower case, with no spaces, underscores, dashes or dots. */
export const headerKey = (h: string) => h.toLowerCase().replace(/[\s_\-.]+/g, '');

type Field = 'title' | 'description' | 'price' | 'currency' | 'quantity' | 'tags' | 'materials' | 'sku' | 'imagelist';

const FIELDS: Record<string, Field> = {
  title: 'title',
  description: 'description',
  price: 'price',
  currencycode: 'currency',
  currency: 'currency',
  quantity: 'quantity',
  tags: 'tags',
  materials: 'materials',
  sku: 'sku',
  skus: 'sku',
  imageurls: 'imagelist',
  imageurl: 'imagelist',
  images: 'imagelist',
};

export interface Columns {
  fields: Partial<Record<Field, number>>;
  /** IMAGE1..IMAGE10 (or "Image 1" ...), in photo order. */
  images: number[];
}

/** Which column holds what. Null: no TITLE column, so this isn't the listings download. */
export function findColumns(header: string[]): Columns | null {
  const fields: Partial<Record<Field, number>> = {};
  const numbered: { n: number; at: number }[] = [];
  header.forEach((h, at) => {
    const k = headerKey(h);
    if (k.startsWith('variation')) return;
    const img = /^image(\d{1,2})(url)?$/.exec(k);
    if (img) {
      numbered.push({ n: Number(img[1]), at });
      return;
    }
    const f = FIELDS[k];
    if (f && fields[f] === undefined) fields[f] = at;
  });
  if (fields.title === undefined) return null;
  return { fields, images: numbered.sort((a, b) => a.n - b.n).map((x) => x.at) };
}

// ── Listings ──────────────────────────────────────────────────────────────────────────────────────

export interface EtsyListing {
  /** The title as Etsy has it (up to 140 characters). */
  title: string;
  /** The title cut to fit a piece's name. */
  name: string;
  /** Plain text, capped. */
  story: string;
  /** In the shop's currency; null when the row has no usable price. */
  price: number | null;
  currency: string;
  /** Null when the file has no quantity for it. */
  quantity: number | null;
  material: string;
  tags: string[];
  sku: string;
  /** Photo addresses in order, as the file has them. Only Etsy's image host is ever fetched (fetchEtsyPhoto). */
  images: string[];
  /** What a re-import matches on: the SKU, else the full title (importKey). */
  key: string;
}

export interface Skipped {
  title: string;
  why: string;
}

export type ReadResult =
  | { ok: true; listings: EtsyListing[]; skipped: Skipped[]; rows: number }
  | { ok: false; error: string };

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** Plain text: no tags, entities read, at most one blank line in a row, capped. */
export function plainText(s: string, max: number): string {
  const text = s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    // [^<>], not [^>]: from an unclosed `<` the old pattern scanned to the end of the text, from every `<` (a cell of
    // them took seconds). Each regex here stops at a character it can't take, so the whole pass is linear.
    .replace(/<[^<>]*>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e: string) => {
      const low = e.toLowerCase();
      if (low.startsWith('#x')) return safeChar(parseInt(low.slice(2), 16)) ?? m;
      if (low.startsWith('#')) return safeChar(Number(low.slice(1))) ?? m;
      return ENTITIES[low] ?? m;
    })
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clip(text, max);
}

function safeChar(code: number): string | null {
  if (!Number.isInteger(code) || code < 32 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return null;
  return String.fromCodePoint(code);
}

/** A price as Etsy writes it ("24.00", "1,250.50", "$18"). Null when it isn't one, or isn't above 0. */
export function readPrice(s: string): number | null {
  const t = s.replace(/[^\d.,-]/g, '');
  if (!t || t.includes('-')) return null;
  // "1.250,50" (a comma for cents) and "1,250.50" both read as 1250.5.
  const comma = t.lastIndexOf(',');
  const dot = t.lastIndexOf('.');
  const decimal = comma > dot && t.length - comma - 1 === 2 ? ',' : '.';
  const n = Number(decimal === ',' ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0 || n > 100000) return null;
  return Math.round(n * 100) / 100;
}

const splitList = (s: string, sep: RegExp) => s.split(sep).map((x) => x.trim()).filter(Boolean);

/** A listing's match key for re-imports: its SKU, else its full title, both compared without case or spacing. */
export function importKey(sku: string, title: string): string {
  const k = (s: string) => s.toLowerCase().normalize('NFKC').replace(/\s+/g, ' ').trim();
  return sku.trim() ? `sku:${k(sku).slice(0, 200)}` : `title:${k(title).slice(0, 200)}`;
}

/** File bytes as text (UTF-8, as Etsy writes it). */
export function decodeFile(bytes: ArrayBuffer | Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Reads Etsy's listings download. Refuses a file that is too big, has too many rows, or has no TITLE column (the
 * wrong download). A row with no title, or a listing already read (the same SKU, else the same title), adds its
 * photos to that listing. A listing with no usable price is skipped, with the reason.
 */
export function readEtsyListings(text: string, size = text.length): ReadResult {
  if (size > MAX_FILE_BYTES) return { ok: false, error: `That file is over 5 MB, which is bigger than any listings download should be. ${WHERE_TO_GET}` };
  // One row more than allowed, plus the header, so "too many" can be told apart from "exactly the most".
  let rows: string[][];
  try {
    rows = parseCsv(text, MAX_ROWS + 2);
  } catch (err) {
    if (err instanceof CsvError) return { ok: false, error: err.message };
    throw err;
  }
  if (!rows.length) return { ok: false, error: `That file is empty. ${WHERE_TO_GET}` };
  const cols = findColumns(rows[0]);
  if (!cols) return { ok: false, error: `This isn’t Etsy’s listings download: it has no TITLE column. ${WHERE_TO_GET}` };
  const body = rows.slice(1);
  if (body.length > MAX_ROWS) return { ok: false, error: `That file has more than ${MAX_ROWS.toLocaleString('en-US')} rows. Split it into smaller files and import them one at a time.` };

  const cell = (r: string[], f: Field) => (cols.fields[f] === undefined ? '' : (r[cols.fields[f]!] ?? '').trim());
  const photosOf = (r: string[]) => [
    ...cols.images.map((at) => (r[at] ?? '').trim()).filter(Boolean),
    ...splitList(cell(r, 'imagelist'), /[\s,|]+/),
  ];

  const listings: EtsyListing[] = [];
  const skipped: Skipped[] = [];
  const byKey = new Map<string, EtsyListing>();
  const skippedKeys = new Set<string>();
  let last: EtsyListing | null = null;
  const addPhotos = (l: EtsyListing, urls: string[]) => {
    for (const u of urls) if (l.images.length < PHOTOS_MAX && !l.images.includes(u)) l.images.push(u);
  };

  for (const r of body) {
    const title = plainText(cell(r, 'title'), 500).replace(/\n+/g, ' ');
    if (!title) {
      // A variant or extra-photo row: it belongs to the listing above.
      if (last) addPhotos(last, photosOf(r));
      continue;
    }
    const sku = cell(r, 'sku').split(',')[0]?.trim() ?? '';
    const key = importKey(sku, title);
    const seen = byKey.get(key);
    if (seen) {
      addPhotos(seen, photosOf(r));
      last = seen;
      continue;
    }
    if (skippedKeys.has(key)) continue;
    const price = readPrice(cell(r, 'price'));
    if (price === null) {
      skipped.push({ title, why: 'no price' });
      skippedKeys.add(key);
      last = null;
      continue;
    }
    const q = cell(r, 'quantity');
    const qty = /^\d{1,7}$/.test(q) ? Math.min(Number(q), 10000) : null;
    const l: EtsyListing = {
      title,
      name: clip(title, NAME_MAX),
      story: plainText(cell(r, 'description'), STORY_MAX),
      price,
      currency: (cell(r, 'currency').toUpperCase().match(/^[A-Z]{3}$/)?.[0]) ?? 'USD',
      quantity: qty,
      material: clip(splitList(cell(r, 'materials'), /[,|]/).join(', '), MATERIAL_MAX),
      tags: splitList(cell(r, 'tags'), /[,|]/).slice(0, 13),
      sku,
      images: [],
      key,
    };
    addPhotos(l, photosOf(r));
    listings.push(l);
    byKey.set(key, l);
    last = l;
  }
  return { ok: true, listings, skipped, rows: body.length };
}

/** "42 listings: Cedar jar candle, Pine tin, ..." for the preview. */
export function previewNames(listings: EtsyListing[], n = 5): string[] {
  return listings.slice(0, n).map((l) => l.name);
}

// ── Photos: the only fetch, and only from Etsy's image host ───────────────────────────────────────

/** Etsy's image CDN. Exact host names only: a look-alike (i.etsystatic.com.example) or a subdomain never matches. */
export const ETSY_IMAGE_HOSTS: ReadonlySet<string> = new Set(['i.etsystatic.com']);
/** The largest photo copied. */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const PHOTO_TIMEOUT_MS = 10_000;
const MAX_HOPS = 3;

/** An address publiSH may fetch a photo from: https, an exact Etsy image host, the default port, no user or password. */
export function isEtsyPhotoUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  return u.protocol === 'https:' && !u.username && !u.password && u.port === '' && ETSY_IMAGE_HOSTS.has(u.hostname);
}

export type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';

/** The image type from the file's first bytes; what the server says it is counts for nothing. */
export function sniffImage(b: Uint8Array): PhotoType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return 'image/png';
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

export type PhotoResult =
  | { ok: true; bytes: Uint8Array; type: PhotoType }
  | { ok: false; why: 'not_etsy' | 'redirect' | 'refused' | 'too_big' | 'not_image' | 'timeout' | 'unreachable' };

/**
 * One photo from Etsy's image host. This is publiSH fetching an address someone else wrote, so it is fenced in: the
 * address must pass isEtsyPhotoUrl, redirects are followed by hand and only to addresses that pass it too (at most 3),
 * the body is read as a stream and dropped past PHOTO_MAX_BYTES, the whole fetch has a time limit, and the bytes must
 * be a JPEG, PNG or WebP.
 */
export async function fetchEtsyPhoto(
  url: string,
  opts: { fetcher?: typeof fetch; timeoutMs?: number; maxBytes?: number } = {}
): Promise<PhotoResult> {
  const r = await fetchCheckedPhoto(url, isEtsyPhotoUrl, opts);
  return r.ok || r.why !== 'not_allowed' ? (r as PhotoResult) : { ok: false, why: 'not_etsy' };
}

/**
 * One photo from an address someone else wrote, fenced in the same way for any caller: `allowed` decides which
 * addresses may be fetched (the first and every redirect, at most 3 hops), the body is read as a stream and dropped
 * past `maxBytes`, the whole fetch has a time limit, and the bytes must be a JPEG, PNG or WebP by their first bytes.
 */
export async function fetchCheckedPhoto(
  url: string,
  allowed: (url: string) => boolean,
  { fetcher = fetch, timeoutMs = PHOTO_TIMEOUT_MS, maxBytes = PHOTO_MAX_BYTES }: { fetcher?: typeof fetch; timeoutMs?: number; maxBytes?: number } = {}
): Promise<Exclude<PhotoResult, { ok: false; why: 'not_etsy' }> | { ok: false; why: 'not_allowed' }> {
  type R = Exclude<PhotoResult, { ok: false; why: 'not_etsy' }> | { ok: false; why: 'not_allowed' };
  if (!allowed(url)) return { ok: false, why: 'not_allowed' };
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<R>((resolve) => {
    timer = setTimeout(() => {
      ctrl.abort();
      resolve({ ok: false, why: 'timeout' });
    }, timeoutMs);
  });
  const work = (async (): Promise<R> => {
    let at = url;
    for (let hop = 0; ; hop++) {
      const res = await fetcher(at, { redirect: 'manual', signal: ctrl.signal, headers: { accept: 'image/jpeg,image/png,image/webp' } });
      if (res.status >= 300 && res.status < 400) {
        res.body?.cancel().catch(() => {});
        const loc = res.headers.get('location');
        let next = '';
        try {
          next = loc ? new URL(loc, at).toString() : '';
        } catch {
          next = '';
        }
        if (!next || !allowed(next) || hop + 1 >= MAX_HOPS) return { ok: false, why: 'redirect' };
        at = next;
        continue;
      }
      if (!res.ok) {
        res.body?.cancel().catch(() => {});
        return { ok: false, why: 'refused' };
      }
      if (Number(res.headers.get('content-length') ?? 0) > maxBytes) {
        res.body?.cancel().catch(() => {});
        return { ok: false, why: 'too_big' };
      }
      const bytes = await readCappedBytes(res, maxBytes);
      if (bytes === null) return { ok: false, why: 'too_big' };
      const type = sniffImage(bytes);
      return type ? { ok: true, bytes, type } : { ok: false, why: 'not_image' };
    }
  })().catch((): R => (ctrl.signal.aborted ? { ok: false, why: 'timeout' } : { ok: false, why: 'unreachable' }));
  try {
    return await Promise.race([work, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/** Why a photo wasn't copied, in words. */
export const PHOTO_WHY: Record<Exclude<PhotoResult, { ok: true }>['why'], string> = {
  not_etsy: 'not on Etsy’s photo host',
  redirect: 'Etsy sent it somewhere else',
  refused: 'Etsy didn’t send it',
  too_big: 'over 5 MB',
  not_image: 'not a JPEG, PNG or WebP photo',
  timeout: 'took too long',
  unreachable: 'Etsy couldn’t be reached',
};

