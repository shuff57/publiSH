// "Take your site with you": everything an owner made, as a zip they can keep. The content tables
// as readable JSON, every photo the content points at, and a README that says what is what. Customer
// and order data is NOT in it: that is a separate, optional CSV download (customersCsvEntries).
// Login details, tokens and anything secret are dropped from every row, in every table.
import { getR2Bucket } from './r2';
import { site } from './site';
import type { ZipEntry } from './zip';

/** Tables that hold what the owner built. A table a site does not have is skipped. */
export const CONTENT_TABLES = [
  'site_pages',
  'site_page_versions',
  'site_theme',
  'site_menus',
  'menus',
  'products',
  'sections',
  'shop_settings',
  'maker_page',
  // The client's answers about their business (Get started, migration 0059).
  'site_profile',
  // Discount codes (Admin → Discounts, migration 0068).
  'discount_codes',
  // Automatic discounts (migration 0119): the shop's rules, like its codes.
  'auto_discounts',
  // Shared sections (migration 0084): pages hold only a link to them.
  'shared_sections',
  // HTML snippets publiSH wrote for the site (migration 0090): HTML blocks hold only a snippet's short name.
  'html_snippets',
] as const;

/** Columns never exported: logins, tokens, keys. */
export const isSecretColumn = (name: string) => /token|secret|password|hash|api_?key/i.test(name);

type Row = Record<string, unknown>;

export function stripSecrets(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) if (!isSecretColumn(k)) out[k] = v;
  return out;
}

/** Photo keys (products/…) mentioned anywhere in the exported content, whether stored as a key or as /api/images/<key>. */
export function imageKeysIn(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/products\/[A-Za-z0-9._~%/-]+?\.(?:jpe?g|png|webp|gif)/gi)) {
    let key = m[0];
    try {
      key = decodeURIComponent(key);
    } catch {
      /* keep the raw text */
    }
    if (!key.includes('..')) found.add(key);
  }
  return [...found].sort();
}

async function dumpTable(db: D1Database, table: string): Promise<Row[] | null> {
  try {
    const { results } = await db.prepare(`SELECT * FROM ${table}`).all<Row>();
    return (results ?? []).map(stripSecrets);
  } catch {
    return null; // the table is not on this site
  }
}

const day = (d: Date) => d.toISOString().slice(0, 10);

export function exportFilename(now = new Date()): string {
  return `${site().key}-site-export-${day(now)}.zip`;
}

function readme(name: string, now: Date, tables: Record<string, number>, images: number, missing: string[]): string {
  const lines = [
    `${name}: site export`,
    `Made ${now.toISOString()}`,
    '',
    'What is in this zip',
    '-------------------',
    'site.json        What was exported and when.',
    'data/<table>.json   One file per kind of content, as plain JSON (open in any text editor).',
    '                    pages: site_pages (draft and published copies of each page) and site_page_versions;',
    '                    shared_sections holds the words of sections used on many pages (a page keeps only a link)',
    '                    html_snippets holds the HTML pieces made for your site (an HTML block keeps only its short name)',
    '                    theme: site_theme (colors, fonts, buttons); menus: site_menus (header and footer links)',
    '                    shop: products, menus, sections, shop_settings, maker_page (only if your site has a shop)',
    'images/products/…   Every photo your pages and products use, under the same names the site uses.',
    '',
    'What is NOT in it',
    '-----------------',
    '- Customer accounts, orders and messages. Download those from Admin → Settings → "Customers and orders (CSV)".',
    '- Logins, passwords, keys and private links. They are left out on purpose.',
    '- Stock photos that come with the template you started from. They are not in your uploads.',
    '',
    `Exported: ${Object.entries(tables).map(([t, n]) => `${t} (${n})`).join(', ') || 'no content tables'}; ${images} photo${images === 1 ? '' : 's'}.`,
  ];
  if (missing.length) lines.push('', 'Photos that your content points at but that were not found:', ...missing.map((k) => `  ${k}`));
  lines.push('', 'The page layouts are the page builder\'s own JSON format: every section, its words and its photos are in there.', '');
  return lines.join('\n');
}

/**
 * The files for the content zip. Photos are read from R2 one at a time as the zip is written, so the
 * list is built first (fast, from the database) and the photos stream after it.
 */
export async function buildSiteExport(db: D1Database, now = new Date()): Promise<{ entries: ZipEntry[]; missing: string[] }> {
  const s = site();
  const root = exportFilename(now).replace(/\.zip$/, '');
  const counts: Record<string, number> = {};
  const dataEntries: ZipEntry[] = [];
  let corpus = '';

  for (const table of CONTENT_TABLES) {
    const rows = await dumpTable(db, table);
    if (!rows) continue;
    counts[table] = rows.length;
    const json = JSON.stringify(rows, null, 2);
    corpus += json;
    dataEntries.push({ name: `${root}/data/${table}.json`, body: json });
  }

  const keys = imageKeysIn(corpus);
  const missing: string[] = [];
  let bucket: R2Bucket | null = null;
  try {
    bucket = getR2Bucket() ?? null;
  } catch {
    bucket = null;
  }

  const imageEntries: ZipEntry[] = keys.map((key) => ({
    name: `${root}/images/${key}`,
    body: async () => {
      const obj = bucket ? await bucket.get(key) : null;
      if (!obj) {
        missing.push(key);
        return null;
      }
      return new Uint8Array(await obj.arrayBuffer());
    },
  }));

  // Which photos were not found is only known once they have been read, so the two summary files go
  // last, as functions that run after the photos (entries are read in order).
  const info: ZipEntry = {
    name: `${root}/site.json`,
    body: async () =>
      JSON.stringify(
        { exportVersion: 1, site: { key: s.key, name: s.name }, exportedAt: now.toISOString(), tables: counts, photos: keys.length - missing.length, missingPhotos: missing },
        null,
        2
      ),
  };
  const readmeEntry: ZipEntry = {
    name: `${root}/README.txt`,
    body: async () => readme(s.name, now, counts, keys.length - missing.length, missing),
  };

  return { entries: [...dataEntries, ...imageEntries, info, readmeEntry], missing };
}

// ---- Customers and orders, as CSV (the optional add-on) ----------------------------------------------

/** A cell that a spreadsheet will not run as a formula, quoted when it needs to be. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Row[]): string {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  return [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n') + '\r\n';
}

export async function customersCsvEntries(db: D1Database, now = new Date()): Promise<ZipEntry[]> {
  const root = `${site().key}-customers-and-orders-${day(now)}`;
  const customers = await db.prepare(`SELECT * FROM customers WHERE email NOT LIKE '%@deleted.invalid' ORDER BY id`).all<Row>().catch(() => ({ results: [] as Row[] }));
  const orders = await db.prepare('SELECT * FROM orders ORDER BY id').all<Row>().catch(() => ({ results: [] as Row[] }));
  const note = [
    'Customers and orders',
    '--------------------',
    'This file holds personal details of your customers. Keep it private and delete it when you no longer need it.',
    'Customers who asked to be deleted are not included. Their orders stay, with the name removed.',
    '',
  ].join('\n');
  return [
    { name: `${root}/README.txt`, body: note },
    { name: `${root}/customers.csv`, body: '﻿' + toCsv((customers.results ?? []).map(stripSecrets)) },
    { name: `${root}/orders.csv`, body: '﻿' + toCsv((orders.results ?? []).map(stripSecrets)) },
  ];
}
