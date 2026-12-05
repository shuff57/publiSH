// The Go Live switch, enforced in the Worker entry (custom-worker.js) before Next.js runs.
// While shop_settings.live = 0, shop pages redirect to /offline; admins (signed in) see everything.
// Runs outside Next.js, so: relative imports only, env from the handler. `next dev` does not use
// custom-worker.js, so the gate is off locally.

/** Reachable while offline: admin and sign-in, the request form, legal pages, order links, APIs, assets. */
const OPEN_PREFIXES = [
  '/admin', '/api/', '/login', '/forgot-password', '/reset-password', '/offline', '/custom',
  '/privacy', '/terms', '/returns', '/shipping', '/accessibility', '/orders/', '/checkout/success/', '/account', '/review/',
  '/_next/', '/brand/', '/placeholders/',
];

export function isGatedPath(pathname: string): boolean {
  const open = OPEN_PREFIXES.some((p) =>
    p.endsWith('/') ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`)
  );
  // Files with an extension (favicon.ico, icon.svg, robots.txt, ...) are static assets.
  return !open && !/\.[a-z0-9]{2,5}$/i.test(pathname);
}

interface GateDb {
  prepare(sql: string): { first<T>(): Promise<T | null> };
}

const TTL_MS = 10_000;
let cached: { live: boolean; at: number } | null = null;

/** Live flag, cached per isolate for 10 seconds. A database error counts as live (fail open). */
export async function shopIsLive(db: GateDb, now = Date.now()): Promise<boolean> {
  if (cached && now - cached.at < TTL_MS) return cached.live;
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
  sessionRole: () => Promise<string | null>
): Promise<Response | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const url = new URL(request.url);
  if (!isGatedPath(url.pathname)) return null;
  if (await shopIsLive(db)) return null;
  if (SESSION_COOKIE.test(request.headers.get('cookie') ?? '') && (await sessionRole().catch(() => null)) === 'admin') return null;
  return new Response(null, {
    status: 307,
    headers: { Location: `${url.origin}/offline`, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
}
