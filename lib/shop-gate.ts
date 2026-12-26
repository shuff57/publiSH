// The Go Live switch, enforced in the Worker entry (custom-worker.js) before Next.js runs.
// While shop_settings.live = 0, shop pages redirect to /offline; admins (signed in) see everything.
// Runs outside Next.js, so: relative imports only, env from the handler. `next dev` does not use
// custom-worker.js, so the gate is off locally.
import type { ContactPath } from './contact-path';

/**
 * Reachable while offline: admin and sign-in, the request form, legal pages, order links, APIs, assets. The request
 * form is also open at /contact, but only on a site whose contact page lives there (lib/contact-path.ts): on every
 * other site /contact is gated like any shop page, so an offline site sends it to /offline before the page's own
 * "go to /custom" (app/contact/page.tsx) runs, as it did when that was a next.config redirect.
 */
const OPEN_PREFIXES = [
  '/admin', '/api/', '/login', '/forgot-password', '/reset-password', '/offline', '/custom',
  '/privacy', '/terms', '/returns', '/shipping', '/accessibility', '/orders/', '/checkout/success/', '/account', '/review/',
  // What buyers already hold for classes: a booking's link, a class pass's page, the page after paying for one, and
  // the lost-code form (so a pass bought can still be cancelled in its 5 business days, or its code found again).
  '/booking/', '/pass/', '/classes/passes/thanks/', '/classes/passes/lost',
  '/_next/', '/brand/', '/placeholders/',
];

export function isGatedPath(pathname: string, contactPath: ContactPath = '/custom'): boolean {
  const under = (p: string) => (p.endsWith('/') ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`));
  const open = OPEN_PREFIXES.some(under) || (contactPath === '/contact' && under('/contact'));
  // Files with an extension (favicon.ico, icon.svg, robots.txt, ...) are static assets.
  return !open && !/\.[a-z0-9]{2,5}$/i.test(pathname);
}

interface GateDb {
  prepare(sql: string): { first<T>(): Promise<T | null> };
}

const TTL_MS = 10_000;
let cached: { live: boolean; at: number } | null = null;

/**
 * Live flag, an open shop cached per isolate for 10 seconds. A database error counts as live (fail open). A closed one is
 * read again every time: with "closed" remembered, a visitor just after opening was sent to /offline, which knew it was
 * open and sent them back, round and round.
 */
export async function shopIsLive(db: GateDb, now = Date.now()): Promise<boolean> {
  if (cached?.live && now - cached.at < TTL_MS) return true;
  let live = true;
  try {
    const row = await db.prepare('SELECT live FROM shop_settings WHERE id = 1').first<{ live: number | null }>();
    live = row ? Boolean(row.live) : true;
  } catch (err) {
    console.error('[gate] could not read the live flag; leaving the shop open', err);
  }
  cached = { live, at: now };
  return live;
}

/** Test hook: forget the cached flag. */
export function resetGateCache() {
  cached = null;
}

const SESSION_COOKIE = /(?:^|;\s*)(?:__Secure-)?authjs\.session-token=/;

/**
 * Redirect to /offline when the shop is offline, the path is a shop page, and the visitor is not a
 * signed-in admin. `sessionRole` asks the app (/api/auth/session) for the role; only called when a
 * session cookie is present.
 */
export async function gateResponse(
  request: Request,
  db: GateDb,
  sessionRole: () => Promise<string | null>,
  /** Where this site's contact page lives (lib/contact-path.ts contactPathOf(site())). */
  contactPath: ContactPath = '/custom'
): Promise<Response | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const url = new URL(request.url);
  if (!isGatedPath(url.pathname, contactPath)) return null;
  if (await shopIsLive(db)) return null;
  if (SESSION_COOKIE.test(request.headers.get('cookie') ?? '') && (await sessionRole().catch(() => null)) === 'admin') return null;
  return new Response(null, {
    status: 307,
    headers: { Location: `${url.origin}/offline`, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
}
