// The header menu, the footer's "Studio" column and the footer's line under the logo, edited in
// Admin → Pages → Menus. The footer's Shop and Policies columns stay fixed (the cart, the account and the legal pages must always be there).
// Every page shows the menus, so they are cached per Worker isolate for a few seconds.
import { safeHref } from './builder/rich-text';
import { site } from './site';

export interface MenuLink {
  label: string;
  href: string;
}

export interface SiteMenus {
  header: MenuLink[];
  /** `tagline`: the line under the logo in the footer; empty hides it. */
  footer: { heading: string; items: MenuLink[]; tagline: string };
}

export const MAX_TAGLINE = 200;

export const MAX_HEADER_LINKS = 6;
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

/** The menus visitors see. A database error shows the built-in menus rather than breaking every page. */
export async function getSiteMenus(db: D1Database, now = Date.now()): Promise<SiteMenus> {
  if (cached && now - cached.at < TTL_MS) return cached.menus;
  // The built-in footer line is the site's own (lib/sites.ts); the links are the same on every site.
  const builtIn: SiteMenus = { ...DEFAULT_MENUS, footer: { ...DEFAULT_MENUS.footer, tagline: site().footerTagline } };
  let menus = builtIn;
  try {
    const { results } = await db.prepare('SELECT key, data FROM site_menus').all<{ key: string; data: string }>();
    const rows = new Map((results ?? []).map((r) => [r.key, parse(r.data)]));
    const header = rows.get('header') as { items?: MenuLink[] } | null | undefined;
    const footer = rows.get('footer') as { heading?: string; items?: MenuLink[]; tagline?: string } | null | undefined;
    menus = {
      header: Array.isArray(header?.items) ? header.items : builtIn.header,
      footer:
        footer && Array.isArray(footer.items)
          ? {
              heading: footer.heading ?? builtIn.footer.heading,
              items: footer.items,
              // Saved before the line was editable: keep the built-in one.
              tagline: typeof footer.tagline === 'string' ? footer.tagline : builtIn.footer.tagline,
            }
          : builtIn.footer,
    };
  } catch (err) {
    console.error('[menus] read failed; showing the built-in menus', err);
  }
  cached = { menus, at: now };
  return menus;
}

function links(raw: unknown, where: string, max: number): MenuLink[] {
  if (!Array.isArray(raw)) throw new Error(`${where}: the links are missing.`);
  if (raw.length > max) throw new Error(`${where} can have at most ${max} links.`);
  return raw.map((r, i) => {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    const label = typeof o.label === 'string' ? o.label.trim().replace(/\s+/g, ' ') : '';
    const href = typeof o.href === 'string' ? o.href.trim() : '';
    if (!label) throw new Error(`${where}, link ${i + 1}: add the words to show.`);
    if (label.length > 30) throw new Error(`${where}, link ${i + 1}: "${label.slice(0, 40)}" is too long (at most 30 characters).`);
    if (!safeHref(href)) throw new Error(`${where}, link ${i + 1}: "${href.slice(0, 60) || '(empty)'}" is not a link we can use. Start it with / for a page here, or https://.`);
    return { label, href };
  });
}

export function validateMenus(body: unknown): { ok: true; value: SiteMenus } | { ok: false; error: string } {
  try {
    const b = (body && typeof body === 'object' ? body : {}) as { header?: unknown; footer?: { heading?: unknown; items?: unknown; tagline?: unknown } };
    const header = links(b.header, 'The header menu', MAX_HEADER_LINKS);
    if (header.length === 0) throw new Error('The header menu needs at least one link.');
    const heading = typeof b.footer?.heading === 'string' ? b.footer.heading.trim() : '';
    if (!heading || heading.length > 30) throw new Error('The footer column needs a heading of up to 30 characters.');
    const tagline = typeof b.footer?.tagline === 'string' ? b.footer.tagline.trim().replace(/\s+/g, ' ') : DEFAULT_MENUS.footer.tagline;
    if (tagline.length > MAX_TAGLINE) throw new Error(`The footer line can be at most ${MAX_TAGLINE} characters.`);
    return { ok: true, value: { header, footer: { heading, items: links(b.footer?.items, 'The footer column', MAX_FOOTER_LINKS), tagline } } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Invalid menus' };
  }
}

export async function saveSiteMenus(db: D1Database, m: SiteMenus): Promise<void> {
  const put = (key: string, data: unknown) =>
    db
      .prepare(`INSERT INTO site_menus (key, data, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`)
      .bind(key, JSON.stringify(data));
  await db.batch([put('header', { items: m.header }), put('footer', m.footer)]);
  resetMenusCache();
}

/**
 * Keeps the menus pointing at a page when its address changes (`to` = the new path), or drops its
 * links when the page is deleted or unpublished (`to` = null). Only menus the owner has saved can
 * link to his own pages, so the built-in ones are left alone.
 */
/** Moves one header link from one place to another (the page editor's preview). */
export async function moveHeaderLink(db: D1Database, from: number, to: number): Promise<string | null> {
  resetMenusCache();
  const menus = await getSiteMenus(db);
  const n = menus.header.length;
  if (from < 0 || to < 0 || from >= n || to >= n) return 'The header menu has changed. Reload the page and try again.';
  if (from === to) return null;
  const header = [...menus.header];
  const [l] = header.splice(from, 1);
  header.splice(to, 0, l);
  await saveSiteMenus(db, { ...menus, header });
  return null;
}

/** Puts a page into the header menu, or takes it out (Page settings → Show in the header menu). */
export async function setHeaderLink(db: D1Database, href: string, label: string, on: boolean): Promise<string | null> {
  resetMenusCache();
  const menus = await getSiteMenus(db);
  const has = menus.header.some((l) => l.href === href);
  if (on === has) return null;
  if (on && menus.header.length >= MAX_HEADER_LINKS) return `The header menu is full (${MAX_HEADER_LINKS} links). Take one out under Pages → Header and footer menus first.`;
  const header = on ? [...menus.header, { href, label: label.trim().slice(0, 30) || 'Page' }] : menus.header.filter((l) => l.href !== href);
  if (!header.length) return 'The header menu needs at least one link.';
  await saveSiteMenus(db, { ...menus, header });
  return null;
}

export async function relinkMenus(db: D1Database, from: string, to: string | null): Promise<void> {
  const { results } = await db.prepare('SELECT key, data FROM site_menus').all<{ key: string; data: string }>();
  const matches = (href: string) => href === from || href.startsWith(`${from}#`) || href.startsWith(`${from}?`);
  const fix = (items: MenuLink[]) =>
    items.flatMap((l) => (!matches(l.href) ? [l] : to ? [{ ...l, href: to + l.href.slice(from.length) }] : []));
  for (const r of results ?? []) {
    const d = parse(r.data) as { items?: MenuLink[] } | null;
    if (!d || !Array.isArray(d.items) || !d.items.some((l) => matches(l.href))) continue;
    await db.prepare('UPDATE site_menus SET data = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?').bind(JSON.stringify({ ...d, items: fix(d.items) }), r.key).run();
  }
  resetMenusCache();
}
