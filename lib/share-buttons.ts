// Share buttons (social tools 1, 2026-12-12): plain links that open Facebook, Pinterest, X, Bluesky or an email
// with this page's address filled in, plus the phone's own Share sheet where the browser has one. No script,
// tracker, pixel or share count from any network is ever loaded: each button is an ordinary link, built here.
//
// The switch is one row of site_menus (key 'share', data { on, products, classes }), so no migration is needed
// and the site export already carries it. Off until the owner turns it on in Admin → Settings.
//
// Every link is built with encodeURIComponent and checked with safeHref (lib/builder/rich-text.ts), except the
// email one: safeHref's mailto rule wants an address, and a share email has none (the visitor picks who to send
// it to). That one shape is checked exactly here instead.
import { cutChars } from './well-formed';
import { safeHref } from './builder/rich-text';

export type ShareNetwork = 'facebook' | 'pinterest' | 'x' | 'bluesky' | 'email';

export interface ShareLink {
  network: ShareNetwork;
  label: string;
  href: string;
}

/** What a page shares: its address (no query string), its name, and a photo for Pinterest. */
export interface ShareTarget {
  url: string;
  title: string;
  /** An absolute https photo address; Pinterest is left out without one. */
  image?: string;
}

const MAX_TITLE = 200;
/** An address a share may point at: https, a host name, a path, nothing else (no query, fragment, login or port). */
const PAGE_URL = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,63}(\/[A-Za-z0-9._~\-/%]*)?$/;
const IMAGE = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,63}\/[^\s"'<>\\]*$/;
/** mailto with no address, a subject and a body, every value already encoded. */
const SHARE_MAILTO = /^mailto:\?subject=[A-Za-z0-9%._~-]*&body=[A-Za-z0-9%._~-]*$/;

/** encodeURIComponent, plus the five marks it leaves alone (! ' ( ) *), so no quote is ever left in a link. */
const enc = (v: string) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** A page address fit to share, or null: https on a real host name, a path only. */
export function shareableUrl(raw: string): string | null {
  const u = raw.trim();
  return PAGE_URL.test(u) && !u.includes('//', 8) ? u : null;
}

/** The share links for a page, in the order they show. Empty when the address isn't one to share. */
export function shareLinks(t: ShareTarget): ShareLink[] {
  const url = shareableUrl(t.url);
  if (!url) return [];
  // Cut by characters, never through an emoji: a lone half would make encodeURIComponent throw (lib/well-formed.ts).
  const title = cutChars(t.title.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(), MAX_TITLE).trim();
  const image = t.image && IMAGE.test(t.image) ? t.image : '';
  const text = title ? `${title} ${url}` : url;
  let links: ShareLink[];
  // A backstop: if an address can't be made for any reason, the page shows no share row rather than failing.
  try {
    links = [
      { network: 'facebook', label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}` },
      ...(image
        ? [{ network: 'pinterest' as const, label: 'Pinterest', href: `https://www.pinterest.com/pin/create/button/?url=${enc(url)}&media=${enc(image)}&description=${enc(title)}` }]
        : []),
      { network: 'x', label: 'X', href: `https://x.com/intent/post?text=${enc(title)}&url=${enc(url)}` },
      { network: 'bluesky', label: 'Bluesky', href: `https://bsky.app/intent/compose?text=${enc(text)}` },
      { network: 'email', label: 'Email', href: `mailto:?subject=${enc(title || url)}&body=${enc(text)}` },
    ];
  } catch {
    return [];
  }
  return links.filter(shareHrefOk);
}

/** The last check on every link before it reaches a page: safeHref unchanged, or the one share-email shape. */
export function shareHrefOk(l: Pick<ShareLink, 'network' | 'href'>): boolean {
  return l.network === 'email' ? SHARE_MAILTO.test(l.href) : /^https:\/\//.test(l.href) && safeHref(l.href) === l.href;
}

// ── The switch ───────────────────────────────────────────────────────────────────────────────

export interface ShareSettings {
  /** Share buttons anywhere on the site. Off until the owner turns them on. */
  on: boolean;
  /** Under Add to cart on every product page. */
  products: boolean;
  /** On every class's booking page. */
  classes: boolean;
}

export const SHARE_OFF: ShareSettings = { on: false, products: true, classes: true };

export function validateShareSettings(body: unknown): { ok: true; value: ShareSettings } | { ok: false; error: string } {
  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  for (const k of ['on', 'products', 'classes'] as const) {
    if (o[k] !== undefined && typeof o[k] !== 'boolean') return { ok: false, error: 'Tick or untick the boxes, then save.' };
  }
  return { ok: true, value: { on: o.on === true, products: o.products !== false, classes: o.classes !== false } };
}

const TTL_MS = 15_000;
let cached: { settings: ShareSettings; at: number } | null = null;

export function resetShareCache() {
  cached = null;
}

/** The site's switch. Cached per isolate for a few seconds; a database error reads as off. */
export async function getShareSettings(db: D1Database, now = Date.now()): Promise<ShareSettings> {
  if (cached && now - cached.at < TTL_MS) return cached.settings;
  let settings = SHARE_OFF;
  try {
    const row = await db.prepare("SELECT data FROM site_menus WHERE key = 'share'").first<{ data: string }>();
    if (row?.data) {
      const v = validateShareSettings(JSON.parse(row.data));
      if (v.ok) settings = v.value;
    }
  } catch (err) {
    console.error('[share] read failed; share buttons off', err);
  }
  cached = { settings, at: now };
  return settings;
}

export async function saveShareSettings(db: D1Database, s: ShareSettings): Promise<void> {
  await db
    .prepare(`INSERT INTO site_menus (key, data, updated_at) VALUES ('share', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`)
    .bind(JSON.stringify(s))
    .run();
  resetShareCache();
}
