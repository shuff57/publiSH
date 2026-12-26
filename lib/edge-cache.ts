// Edge cache for the anonymous home page. The page is force-dynamic (it reads D1 on every render),
// which is the likeliest CPU-limit hotspot on the free plan. Cloudflare's Cache API is per data
// centre and cannot be purged globally, so entries simply expire: an admin edit to the home content
// shows up within TTL_SECONDS.
//
// Only cached when it is safe: a plain HTML GET of "/" from a visitor with no auth session cookie, never
// Next.js RSC/prefetch requests, and only 200 responses that set no cookies.

export const HOME_CACHE_TTL_SECONDS = 60;

const SESSION_COOKIE = /(?:^|;\s*)(?:__Secure-)?(?:authjs|next-auth)\.session-token/;

export function isCacheableHomeRequest(req: Request): boolean {
  if (req.method !== 'GET') return false;
  const url = new URL(req.url);
  if (url.pathname !== '/') return false;
  if (url.searchParams.has('_rsc')) return false;
  const h = req.headers;
  if (h.has('rsc') || h.has('next-router-prefetch') || h.has('next-router-state-tree') || h.has('x-middleware-prefetch')) {
    return false;
  }
  if (!(h.get('accept') ?? '').includes('text/html')) return false;
  if (SESSION_COOKIE.test(h.get('cookie') ?? '')) return false;
  return true;
}

// One entry for "/" no matter the query string (utm tags etc. do not change the page). `variant`: a site whose
// page differs by its stage (lib/site-stage.ts) keeps one copy per stage, so a switch shows at once; a try-it test on
// the home page (lib/try-tests.ts) keeps one copy per version, picked at random by the Worker before this cache.
function cacheKey(req: Request, variant = ''): Request {
  const url = new URL(req.url);
  return new Request(`${url.origin}/${variant ? `?stage=${encodeURIComponent(variant)}` : ''}`, { method: 'GET' });
}

interface EdgeCacheStore {
  match(req: Request): Promise<Response | undefined>;
  put(req: Request, res: Response): Promise<void>;
}

export async function withHomeCache(
  req: Request,
  ctx: { waitUntil(p: Promise<unknown>): void },
  render: () => Promise<Response>,
  store: EdgeCacheStore | undefined = (globalThis as { caches?: { default?: EdgeCacheStore } }).caches?.default,
  variant = '',
  bypass = false
): Promise<Response> {
  if (bypass || !store || !isCacheableHomeRequest(req)) return render();

  const key = cacheKey(req, variant);
  try {
    const hit = await store.match(key);
    if (hit) {
      const res = new Response(hit.body, hit);
      // Browsers must always revalidate: only the edge may keep this copy. Mirrors the header Next sends
      // for a dynamic page (Cloudflare's Browser Cache TTL would otherwise stamp max-age=14400 on a cacheable one).
      res.headers.set('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
      res.headers.set('x-edge-cache', 'HIT');
      return res;
    }
  } catch {
    // a broken cache must never break the page
  }

  const res = await render();
  const html = (res.headers.get('content-type') ?? '').includes('text/html');
  if (res.status === 200 && html && !res.headers.has('set-cookie')) {
    const copy = new Response(res.clone().body, res);
    copy.headers.set('Cache-Control', `public, max-age=0, s-maxage=${HOME_CACHE_TTL_SECONDS}`);
    ctx.waitUntil(store.put(key, copy).catch(() => undefined));
    const out = new Response(res.body, res);
    out.headers.set('x-edge-cache', 'MISS');
    return out;
  }
  return res;
}
