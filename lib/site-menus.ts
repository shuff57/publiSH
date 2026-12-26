// The header menu, the footer's "Studio" column and the footer's line under the logo, edited in
// Admin → Pages → Menus. The footer's Shop and Policies columns stay fixed (the cart, the account and the legal pages must always be there).
// Every page shows the menus, so they are cached per Worker isolate for a few seconds.
import { safeHref } from './builder/rich-text';
import type { PageLogo } from './builder/types';
import { site } from './site';
import { shopWords } from './shop-words';
import { contactPathOf } from './contact-path';

export interface MenuLink {
  label: string;
  href: string;
  /** Shown as a button in the header (the site's own button look), e.g. Contact. */
  button?: true;
  /** Header only: shown on the home page only, or on every page but the home page. Absent: every page. */
  show?: LinkShow;
}

export type LinkShow = 'home' | 'others';
export const LINK_SHOW: Readonly<Record<LinkShow, string>> = { home: 'Home only', others: 'Other pages' };

/**
 * A short note beside the header's logo, like a worksheet's "Name: …". `{today}` and `{year}` show the date. `href`:
 * the words link there (a page here, or https://), e.g. the name back to the home page. Left out: plain words.
 */
export interface HeaderField {
  label: string;
  value: string;
  href?: string;
}

export interface SiteMenus {
  header: MenuLink[];
  /** The header's own logo (an uploaded picture, `height` in px) and notes beside it. */
  headerInfo?: { logo: PageLogo | null; fields: HeaderField[] };
  /**
   * `tagline`: the line under the logo in the footer; empty hides it. `note`: one more short line. `layout`:
   * 'columns' (logo, tagline and link columns) or 'line' (name and year, note and every link in one row).
   */
  footer: { heading: string; items: MenuLink[]; tagline: string; note?: string; layout?: 'columns' | 'line' };
}

/** A menu read and its revision from the same database snapshot. */
export type EditableMenus = SiteMenus & { revision: string };

export const MAX_HEADER_FIELDS = 3;
export const MAX_FIELD_LABEL = 20;
export const MAX_FIELD_VALUE = 40;
export const MAX_FOOTER_NOTE = 80;
export const LOGO_HEIGHT = { min: 16, max: 96 } as const;
/** An uploaded picture on this site (lib/catalog-validate.ts IMAGE_URL's own-site half). */
const LOGO_SRC = /^\/(api\/images|templates)\/[\w./-]+$/;

export const MAX_TAGLINE = 200;

/** The most header links that show on any one page (the home page, or any other page). */
export const MAX_HEADER_LINKS = 6;
/** The most the header menu can hold: six on the home page only and six on the other pages only. */
export const MAX_HEADER_STORED = MAX_HEADER_LINKS * 2;
export const MAX_FOOTER_LINKS = 8;

export const DEFAULT_MENUS: SiteMenus = {
  header: [
    { href: '/', label: 'Menu' },
    { href: '/menus', label: 'Past menus' },
    { href: '/maker', label: 'The maker' },
    { href: '/custom', label: 'Bespoke' },
  ],
  footer: {
    heading: 'Studio',
    items: [
      { href: '/maker', label: 'The maker' },
      { href: '/custom', label: 'Bespoke' },
      { href: '/custom#form', label: 'Contact' },
    ],
    tagline: 'A small seasonal menu, bespoke pieces and repairs. Each one finished by hand.',
  },
};

/**
 * The menus a site shows before its owner saves any: plain words a visitor already knows (Home, Shop, Classes, Our
 * story, Contact), each only when the site has it. Only a shop that asked for its own menu words (SiteConfig.shopWords
 * 'menu') keeps the built-in "Menu / Past menus / The maker / Bespoke".
 */
export function builtInMenus(s: { noShop?: unknown; shopWords?: 'menu' | 'food'; footerTagline: string; contactPath?: unknown; classes?: boolean }): SiteMenus {
  const classes = s.classes ? [{ href: '/classes', label: 'Classes' }] : [];
  if (!s.noShop && s.shopWords === 'menu') {
    // Those menus, with Classes after the two shop links once the site has them.
    const { header, footer } = DEFAULT_MENUS;
    return { header: [...header.slice(0, 2), ...classes, ...header.slice(2)], footer: { ...footer, items: [...classes, ...footer.items], tagline: s.footerTagline } };
  }
  const w = shopWords(s);
  const contact = contactPathOf(s);
  return {
    header: [
      { href: '/', label: 'Home' },
      ...(s.noShop ? [] : [{ href: '/#menu', label: w.current }]),
      ...classes,
      { href: '/maker', label: w.about },
      { href: contact, label: w.custom },
    ],
    footer: {
      heading: s.noShop ? 'Pages' : 'About',
      items: [
        ...classes,
        { href: '/maker', label: w.about },
        { href: contact, label: w.custom },
      ],
      tagline: s.footerTagline,
    },
  };
}

/** Whether a header link shows on the home page (`home`) or on another page. */
export function showsOn(l: Pick<MenuLink, 'show'>, home: boolean): boolean {
  return l.show === 'home' ? home : l.show === 'others' ? !home : true;
}

/** How many header links show on the home page and on the other pages. */
export function headerCounts(ls: readonly Pick<MenuLink, 'show'>[]): { home: number; others: number } {
  return { home: ls.filter((l) => showsOn(l, true)).length, others: ls.filter((l) => showsOn(l, false)).length };
}

const TTL_MS = 15_000;
let cached: { menus: SiteMenus; at: number } | null = null;

export function resetMenusCache() {
  cached = null;
}

function parse(json: unknown): unknown {
  try {
    return typeof json === 'string' ? JSON.parse(json) : null;
  } catch {
    return null;
  }
}

function menuValues(headerJson: unknown, footerJson: unknown): SiteMenus {
  const builtIn = builtInMenus(site());
  const header = parse(headerJson) as { items?: MenuLink[]; fields?: unknown; logo?: unknown } | null;
  const footer = parse(footerJson) as { heading?: string; items?: MenuLink[]; tagline?: string; note?: unknown; layout?: unknown } | null;
  const info = cleanHeaderInfo({ fields: header?.fields, logo: header?.logo });
  return {
    header: Array.isArray(header?.items) ? header.items : builtIn.header,
    ...(info ? { headerInfo: info } : {}),
    footer: footer && Array.isArray(footer.items)
      ? { heading: footer.heading ?? builtIn.footer.heading, items: footer.items,
          tagline: typeof footer.tagline === 'string' ? footer.tagline : builtIn.footer.tagline, ...footerExtras(footer) }
      : builtIn.footer,
  };
}

/** Do not use the visitor cache: the form needs a version from the same snapshot as the menus. */
export async function getEditableMenus(db: D1Database): Promise<EditableMenus> {
  const row = await db.prepare(`SELECT revision,
    (SELECT data FROM site_menus WHERE key = 'header') AS header,
    (SELECT data FROM site_menus WHERE key = 'footer') AS footer
    FROM site_menu_revision WHERE id = 1`).first<{ revision: string; header: string | null; footer: string | null }>();
  if (!row?.revision) throw new Error('Menu editing needs a site update.');
  return { ...menuValues(row.header, row.footer), revision: row.revision };
}

/** The menus visitors see. A database error shows the built-in menus rather than breaking every page. */
export async function getSiteMenus(db: D1Database, now = Date.now()): Promise<SiteMenus> {
  if (cached && now - cached.at < TTL_MS) return cached.menus;
  // The built-in footer line is the site's own (lib/sites.ts); the links follow what the site sells.
  const builtIn = builtInMenus(site());
  let menus = builtIn;
  try {
    const { results } = await db.prepare('SELECT key, data FROM site_menus').all<{ key: string; data: string }>();
    const rows = new Map((results ?? []).map((r) => [r.key, r.data]));
    menus = menuValues(rows.get('header'), rows.get('footer'));
  } catch (err) {
    console.error('[menus] read failed; showing the built-in menus', err);
  }
  cached = { menus, at: now };
  return menus;
}

function links(raw: unknown, where: string, max: number, header = false): MenuLink[] {
  if (!Array.isArray(raw)) throw new Error(`${where}: the links are missing.`);
  if (raw.length > max) throw new Error(`${where} can have at most ${max} links.`);
  return raw.map((r, i) => {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    const label = typeof o.label === 'string' ? o.label.trim().replace(/\s+/g, ' ') : '';
    const href = typeof o.href === 'string' ? o.href.trim() : '';
    if (!label) throw new Error(`${where}, link ${i + 1}: add the words to show.`);
    if (label.length > 30) throw new Error(`${where}, link ${i + 1}: "${label.slice(0, 40)}" is too long (at most 30 characters).`);
    if (!safeHref(href)) throw new Error(`${where}, link ${i + 1}: "${href.slice(0, 60) || '(empty)'}" is not a link we can use. Start it with / for a page here, or https://.`);
    if (header && o.show != null && o.show !== 'home' && o.show !== 'others') throw new Error(`${where}, link ${i + 1}: pick where it shows.`);
    return { label, href, ...(o.button === true ? { button: true as const } : {}), ...(header && (o.show === 'home' || o.show === 'others') ? { show: o.show } : {}) };
  });
}

export function validateMenus(body: unknown): { ok: true; value: SiteMenus } | { ok: false; error: string } {
  try {
    const b = (body && typeof body === 'object' ? body : {}) as { header?: unknown; footer?: { heading?: unknown; items?: unknown; tagline?: unknown } };
    const header = links(b.header, 'The header menu', MAX_HEADER_STORED, true);
    if (header.length === 0) throw new Error('The header menu needs at least one link.');
    const shown = headerCounts(header);
    for (const [n, page, move] of [[shown.home, 'The home page', LINK_SHOW.others], [shown.others, 'Every other page', LINK_SHOW.home]] as const)
      if (n > MAX_HEADER_LINKS) throw new Error(`${page} would show ${n} header links; at most ${MAX_HEADER_LINKS} can show on one page. Set some to "${move}", or take one out.`);
    const heading = typeof b.footer?.heading === 'string' ? b.footer.heading.trim() : '';
    if (!heading || heading.length > 30) throw new Error('The footer column needs a heading of up to 30 characters.');
    const tagline = typeof b.footer?.tagline === 'string' ? b.footer.tagline.trim().replace(/\s+/g, ' ') : DEFAULT_MENUS.footer.tagline;
    if (tagline.length > MAX_TAGLINE) throw new Error(`The footer line can be at most ${MAX_TAGLINE} characters.`);
    const f = (b.footer ?? {}) as Record<string, unknown>;
    const note = f.note == null ? '' : typeof f.note === 'string' ? f.note.trim().replace(/\s+/g, ' ') : null;
    if (note === null || note.length > MAX_FOOTER_NOTE) throw new Error(`The footer note can be at most ${MAX_FOOTER_NOTE} characters.`);
    if (f.layout != null && f.layout !== 'columns' && f.layout !== 'line') throw new Error('Pick how the footer is laid out.');
    const info = headerInfoOrThrow((b as { headerInfo?: unknown }).headerInfo);
    return {
      ok: true,
      value: {
        header,
        ...(info ? { headerInfo: info } : {}),
        footer: { heading, items: links(b.footer?.items, 'The footer column', MAX_FOOTER_LINKS), tagline, ...(note ? { note } : {}), ...(f.layout === 'line' ? { layout: 'line' as const } : {}) },
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Invalid menus' };
  }
}

export async function saveSiteMenus(db: D1Database, m: SiteMenus): Promise<void> {
  const put = (key: string, data: unknown) =>
    db
      .prepare(`INSERT INTO site_menus (key, data, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`)
      .bind(key, JSON.stringify(data));
  await db.batch([put('header', { items: m.header, ...(m.headerInfo ? { fields: m.headerInfo.fields, logo: m.headerInfo.logo } : {}) }), put('footer', m.footer)]);
  resetMenusCache();
}

/** Both menu rows change together, and only if no editor or other menu operation changed them. */
export async function saveMenusIfCurrent(db: D1Database, m: SiteMenus, expected: string): Promise<string | null> {
  const next = crypto.randomUUID();
  const put = (key: string, data: unknown) => db.prepare(`INSERT INTO site_menus (key, data, updated_at)
    SELECT ?, ?, CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM site_menu_revision WHERE id = 1 AND claim = ?)
    ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`).bind(key, JSON.stringify(data), next);
  const results = await db.batch([
    db.prepare('UPDATE site_menu_revision SET claim = ? WHERE id = 1 AND revision = ? AND claim IS NULL').bind(next, expected),
    put('header', { items: m.header, ...(m.headerInfo ? { fields: m.headerInfo.fields, logo: m.headerInfo.logo } : {}) }),
    put('footer', m.footer),
    db.prepare('UPDATE site_menu_revision SET revision = ?, claim = NULL WHERE id = 1 AND claim = ?').bind(next, next),
  ]);
  if (!results[0].meta.changes) return null;
  resetMenusCache();
  return next;
}

/**
 * Keeps the menus pointing at a page when its address changes (`to` = the new path), or drops its
 * links when the page is deleted or unpublished (`to` = null). Only menus the owner has saved can
 * link to his own pages, so the built-in ones are left alone.
 */
/** Moves one header link from one place to another (the page editor's preview). */
export async function moveHeaderLink(db: D1Database, from: number, to: number, expected: string): Promise<string | null> {
  const menus = await getEditableMenus(db);
  if (menus.revision !== expected) return 'The menus changed in another tab. Reload the page and try again.';
  const n = menus.header.length;
  if (from < 0 || to < 0 || from >= n || to >= n) return 'The header menu has changed. Reload the page and try again.';
  if (from === to) return null;
  const header = [...menus.header];
  const [l] = header.splice(from, 1);
  header.splice(to, 0, l);
  return (await saveMenusIfCurrent(db, { ...menus, header }, expected)) ? null : 'The menus changed in another tab. Reload the page and try again.';
}

/** Puts a page into the header menu, or takes it out (Page settings → Show in the header menu). */
export async function setHeaderLink(db: D1Database, href: string, label: string, on: boolean): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const menus = await getEditableMenus(db);
    const has = menus.header.some((l) => l.href === href);
    if (on === has) return null;
    const shown = headerCounts(menus.header);
    if (on && (shown.home >= MAX_HEADER_LINKS || shown.others >= MAX_HEADER_LINKS)) return `The header menu is full (${MAX_HEADER_LINKS} links show on ${shown.home >= MAX_HEADER_LINKS ? 'the home page' : 'the other pages'}). Take one out under Pages → Header and footer menus first.`;
    const header = on ? [...menus.header, { href, label: label.trim().slice(0, 30) || 'Page' }] : menus.header.filter((l) => l.href !== href);
    if (!header.length) return 'The header menu needs at least one link.';
    if (await saveMenusIfCurrent(db, { ...menus, header }, menus.revision)) return null;
  }
  return 'The menus are changing. Try again.';
}

export async function relinkMenus(db: D1Database, from: string, to: string | null): Promise<void> {
  const { results } = await db.prepare('SELECT key, data FROM site_menus').all<{ key: string; data: string }>();
  const matches = (href: string) => href === from || href.startsWith(`${from}#`) || href.startsWith(`${from}?`);
  const fix = (items: MenuLink[]) =>
    items.flatMap((l) => (!matches(l.href) ? [l] : to ? [{ ...l, href: to + l.href.slice(from.length) }] : []));
  // A header note's link follows too; to a page that is gone, the note stays as plain words.
  const fixFields = (fields: HeaderField[]) =>
    fields.map((f) => {
      if (typeof f.href !== 'string' || !matches(f.href)) return f;
      const { href, ...rest } = f;
      return to ? { ...rest, href: to + href.slice(from.length) } : rest;
    });
  for (const initial of results ?? []) {
    let r = initial;
    let done = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const d = parse(r.data) as { items?: MenuLink[]; fields?: unknown } | null;
      if (!d || !Array.isArray(d.items)) { done = true; break; }
      const fields = Array.isArray(d.fields) ? (d.fields as HeaderField[]) : null;
      const fieldHit = !!fields?.some((f) => f && typeof f.href === 'string' && matches(f.href));
      if (!d.items.some((l) => matches(l.href)) && !fieldHit) { done = true; break; }
      const result = await db
        .prepare('UPDATE site_menus SET data = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ? AND data = ?')
        .bind(JSON.stringify({ ...d, items: fix(d.items), ...(fields && fieldHit ? { fields: fixFields(fields) } : {}) }), r.key, r.data)
        .run();
      if (result.meta.changes) { done = true; break; }
      const next = await db.prepare('SELECT key, data FROM site_menus WHERE key = ?').bind(r.key).first<{ key: string; data: string }>();
      if (!next) { done = true; break; }
      r = next;
    }
    if (!done) throw new Error('Menus changed while updating page links. Try again.');
  }
  resetMenusCache();
}

function logoOrThrow(raw: unknown): PageLogo | null {
  if (raw == null) return null;
  const l = (typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (typeof l.src !== 'string' || !LOGO_SRC.test(l.src) || l.src.split('/').includes('..')) throw new Error('The header logo must be a picture uploaded to this site.');
  const h = l.height ?? 32;
  if (typeof h !== 'number' || !Number.isInteger(h) || h < LOGO_HEIGHT.min || h > LOGO_HEIGHT.max) throw new Error(`The logo height is ${LOGO_HEIGHT.min} to ${LOGO_HEIGHT.max} pixels.`);
  return { src: l.src, height: h, ...(l.name === true ? { name: true } : {}) };
}

/** A page draft's logo (PageDoc.logo), by the same rules as the menus form's. */
export function checkLogo(raw: unknown): { ok: true; value: PageLogo | null } | { ok: false; error: string } {
  try {
    return { ok: true, value: logoOrThrow(raw) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Pick the logo again.' };
  }
}

/** The header's logo and notes, checked; null when there are none. Throws a message the owner can act on. */
function headerInfoOrThrow(raw: unknown): SiteMenus['headerInfo'] | null {
  if (raw == null) return null;
  const o = (typeof raw === 'object' ? raw : {}) as { fields?: unknown; logo?: unknown };
  const fields: HeaderField[] = [];
  if (o.fields != null) {
    if (!Array.isArray(o.fields)) throw new Error('The header notes are missing.');
    if (o.fields.length > MAX_HEADER_FIELDS) throw new Error(`The header can show at most ${MAX_HEADER_FIELDS} notes.`);
    o.fields.forEach((x, i) => {
      const f = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      const label = typeof f.label === 'string' ? f.label.trim().replace(/\s+/g, ' ') : '';
      const value = typeof f.value === 'string' ? f.value.trim().replace(/\s+/g, ' ') : '';
      const href = typeof f.href === 'string' ? f.href.trim() : '';
      if (!label && !value) return;
      if (label.length > MAX_FIELD_LABEL) throw new Error(`Header note ${i + 1}: the label can be at most ${MAX_FIELD_LABEL} characters.`);
      if (value.length > MAX_FIELD_VALUE) throw new Error(`Header note ${i + 1}: the words can be at most ${MAX_FIELD_VALUE} characters.`);
      if (href && !value) throw new Error(`Header note ${i + 1}: give the link some words.`);
      if (href && !safeHref(href)) throw new Error(`Header note ${i + 1}: "${href.slice(0, 60)}" is not a link we can use. Start it with / for a page here, or https://.`);
      fields.push({ label, value, ...(href ? { href } : {}) });
    });
  }
  const logo = logoOrThrow(o.logo);
  return fields.length || logo ? { logo, fields } : null;
}

/** headerInfoOrThrow for a stored row: a row that fails shows no logo or notes rather than an error. */
function cleanHeaderInfo(raw: unknown): SiteMenus['headerInfo'] | null {
  try {
    return headerInfoOrThrow(raw);
  } catch {
    return null;
  }
}

/** The footer's note and layout from a stored row, each only when it is one the owner could have saved. */
function footerExtras(f: { note?: unknown; layout?: unknown }): Pick<SiteMenus['footer'], 'note' | 'layout'> {
  const note = typeof f.note === 'string' ? f.note.trim().slice(0, MAX_FOOTER_NOTE) : '';
  return { ...(note ? { note } : {}), ...(f.layout === 'line' ? { layout: 'line' as const } : {}) };
}

/**
 * A header note's words with `{today}` (the visitor's date, written like "Dec 11, 2026") and `{year}` marked, for
 * the header to fill in. Anything else in braces stays as typed.
 */
export function fieldParts(value: string): { text?: string; date?: 'today' | 'year' }[] {
  const out: { text?: string; date?: 'today' | 'year' }[] = [];
  for (const piece of value.split(/(\{today\}|\{year\})/)) {
    if (piece === '{today}') out.push({ date: 'today' });
    else if (piece === '{year}') out.push({ date: 'year' });
    else if (piece) out.push({ text: piece });
  }
  return out;
}
