// The site's photo library: every photo uploaded to it (R2, under products/, the only place the admin
// upload writes), newest first, with where each one is used and the description it was last given.
// Used by the "Photos on this site" picker (components/admin-ui/PhotoLibrary.tsx).
//
// "Used" is decided by looking for the photo's storage key, as plain text, in every row of every table:
// pages (drafts, scheduled and published copies, and their history), products, menus, classes, the
// maker page, orders, everything. A key is matched exactly, never by a pattern, so a photo whose name has
// an unusual shape is still found, and the result does not depend on which address the photo is served
// from (/api/images/… or the R2 domain). Only a photo used nowhere can be deleted.
import { isPageKey, pageInfo } from '@/components/site-sections/defaults';
import { site } from './site';
import { iconKeys } from './site-icons';
import { shopWords } from './shop-words';
import { r2PublicBase } from './r2';

export const LIBRARY_PREFIX = 'products/';
/** The most photos the picker lists (newest first). */
export const LIBRARY_MAX = 600;

export interface LibraryPhoto {
  key: string;
  url: string;
  uploaded: string;
  size: number;
  /** The description it was given where it is used on a page, if any. */
  alt: string;
  /** Where it is used, in words ("Page: Home", "Product: Mug"); empty when nowhere. */
  usedIn: string[];
}

/** A key the library may touch: uploaded by the admin, no tricks in it. */
export function isLibraryKey(key: unknown): key is string {
  return typeof key === 'string' && key.startsWith(LIBRARY_PREFIX) && key.length < 400 && !key.includes('..') && !/[\u0000-\u001f"<>\\]/.test(key);
}

/** The storage key inside a photo address (/api/images/products/… or https://r2-domain/products/…). */
export function keyFromUrl(url: string): string | null {
  const i = url.indexOf(`/${LIBRARY_PREFIX}`);
  if (i < 0) return null;
  let key = url.slice(i + 1).split(/[?#]/)[0];
  try {
    key = decodeURIComponent(key);
  } catch {
    /* keep it as written */
  }
  return isLibraryKey(key) ? key : null;
}

type Row = Record<string, unknown>;

/** Tables D1 keeps for itself or that never hold content. */
const SKIP = /^(_cf_|sqlite_|d1_migrations$)/;

/** One place a photo can be used, in words, from the row it was found in. */
export function placeOf(table: string, row: Row): string {
  const s = (k: string) => (typeof row[k] === 'string' ? (row[k] as string) : '');
  // Built-in pages in this site's words (a candle shop has no "The maker").
  const builtIn = (key: string) => (isPageKey(key) ? pageInfo(key, shopWords(site())).name : '');
  const page = (key: string) => builtIn(key) || s('title') || 'a page';
  switch (table) {
    case 'site_pages':
      return `Page: ${page(s('key'))}`;
    case 'site_page_versions':
      return `Page history: ${builtIn(s('page_key')) || 'a page'}`;
    case 'products':
      return `Product: ${s('name') || s('slug') || 'unnamed'}`;
    case 'menus':
      return `Menu: ${s('title') || s('slug') || 'unnamed'}`;
    case 'classes':
      return `Class: ${s('name') || s('slug') || 'unnamed'}`;
    case 'maker_page':
      return `Page: ${builtIn('maker')}`;
    case 'shared_sections':
      return `Shared section: ${s('name') || 'unnamed'}`;
    case 'site_profile':
      return 'Get started answers';
    case 'site_theme':
      return 'Site style';
    case 'orders':
    case 'order_items':
      return 'Past orders';
    default:
      return 'Other site records';
  }
}

/**
 * Every row in the database that mentions an uploaded photo, as [place, row text]. Only rows that
 * contain "products/" in a text column are read, so page history is not pulled in whole.
 */
async function photoRows(db: D1Database): Promise<{ place: string; text: string; table: string; row: Row }[]> {
  const tables = ((await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all<{ name: string }>()).results ?? [])
    .map((t) => t.name)
    .filter((n) => !SKIP.test(n) && /^[A-Za-z0-9_]+$/.test(n));
  // One table after another was about 160 round trips in a row (the "Loading photos" wait); the tables are read side by side
  // instead, and joined back in the same order.
  const perTable = await Promise.all(tables.map(async (table) => {
    const cols = ((await db.prepare(`PRAGMA table_info("${table}")`).all<{ name: string; type: string }>()).results ?? [])
      .filter((c) => /^[A-Za-z0-9_]+$/.test(c.name) && (c.type === '' || /TEXT|CHAR|CLOB|JSON/i.test(c.type)))
      .map((c) => c.name);
    if (!cols.length) return [];
    const where = cols.map((c) => `"${c}" LIKE '%${LIBRARY_PREFIX}%'`).join(' OR ');
    const rows = ((await db.prepare(`SELECT * FROM "${table}" WHERE ${where}`).all<Row>()).results ?? []);
    return rows.map((row) => ({ table, row, place: placeOf(table, row), text: JSON.stringify(row) }));
  }));
  return perTable.flat();
}

/** A key as it can appear in saved text: as stored, and as it reads inside a URL. */
function forms(key: string): string[] {
  const encoded = key.split('/').map(encodeURIComponent).join('/');
  return encoded === key ? [key] : [key, encoded];
}

/** The description a photo was given on a page: `<field>Alt` beside it, or `alt` in a gallery item. */
export function altsIn(value: unknown, into = new Map<string, string>()): Map<string, string> {
  if (Array.isArray(value)) {
    for (const v of value) altsIn(v, into);
  } else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string') {
        const key = keyFromUrl(v);
        if (!key || into.get(key)) continue;
        const alt = o[`${k}Alt`] ?? (k === 'image' ? o.alt : undefined);
        if (typeof alt === 'string' && alt.trim()) into.set(key, alt.trim());
      } else altsIn(v, into);
    }
  }
  return into;
}

/** Where each photo is used, and its description (from the pages, newest copy first). */
export async function photoUses(db: D1Database, keys: string[]): Promise<Map<string, { usedIn: string[]; alt: string }>> {
  const rows = await photoRows(db);
  const alts = new Map<string, string>();
  // Pages first (what is live and being edited), then their history.
  const order = (t: string) => (t === 'site_pages' || t === 'shared_sections' ? 0 : t === 'site_page_versions' ? 1 : 2);
  for (const r of [...rows].sort((a, b) => order(a.table) - order(b.table))) {
    if (r.table !== 'site_pages' && r.table !== 'site_page_versions' && r.table !== 'shared_sections') continue;
    for (const col of ['draft', 'scheduled', 'published', 'doc']) {
      const raw = r.row[col];
      if (typeof raw !== 'string') continue;
      try {
        for (const [k, a] of altsIn(JSON.parse(raw))) if (!alts.has(k)) alts.set(k, a);
      } catch {
        /* not a page doc */
      }
    }
  }
  const out = new Map<string, { usedIn: string[]; alt: string }>();
  // The site's own icons (lib/sites.ts icons) live in its config, not the database.
  const icons = new Set(iconKeys(site()));
  for (const key of keys) {
    const f = forms(key);
    const places = [...new Set(rows.filter((r) => f.some((x) => r.text.includes(x))).map((r) => r.place)), ...(icons.has(key) ? ['Site icons'] : [])];
    out.set(key, { usedIn: places, alt: alts.get(key) ?? '' });
  }
  return out;
}

/** The library: newest first, at most LIBRARY_MAX. */
export async function listLibrary(db: D1Database, bucket: R2Bucket): Promise<{ photos: LibraryPhoto[]; more: boolean }> {
  const objects: R2Object[] = [];
  let cursor: string | undefined;
  // R2 lists 1000 at a time; follow the cursor (a few pages at most for a small business).
  for (let page = 0; page < 20; page++) {
    const r = await bucket.list({ prefix: LIBRARY_PREFIX, cursor, limit: 1000 });
    objects.push(...r.objects);
    if (!r.truncated) break;
    cursor = r.cursor;
  }
  const images = objects
    .filter((o) => isLibraryKey(o.key) && !/\.(mp4|webm)$/i.test(o.key))
    .sort((a, b) => b.uploaded.getTime() - a.uploaded.getTime());
  const shown = images.slice(0, LIBRARY_MAX);
  const uses = await photoUses(db, shown.map((o) => o.key));
  const base = r2PublicBase();
  return {
    more: images.length > shown.length,
    photos: shown.map((o) => ({
      key: o.key,
      url: `${base}/${o.key}`,
      uploaded: o.uploaded.toISOString(),
      size: o.size,
      alt: uses.get(o.key)?.alt ?? '',
      usedIn: uses.get(o.key)?.usedIn ?? [],
    })),
  };
}

/** Deletes a photo only if nothing uses it, checked again right before. */
export async function deleteUnusedPhoto(db: D1Database, bucket: R2Bucket, key: string): Promise<{ ok: true } | { ok: false; usedIn: string[] }> {
  const usedIn = (await photoUses(db, [key])).get(key)?.usedIn ?? [];
  if (usedIn.length) return { ok: false, usedIn };
  await bucket.delete(key);
  return { ok: true };
}
