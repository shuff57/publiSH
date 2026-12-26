import { getD1 } from '@/lib/db';
import { siteOrigin } from '@/lib/page-meta';
import { site } from '@/lib/site';
import { hasOrderPolicies } from '@/lib/legal';
import { feedNetwork, feedPieces, feedsOpen, feedXml } from '@/lib/product-feeds';

export const dynamic = 'force-dynamic';

/**
 * How long the edge keeps a feed: a piece hidden now leaves the feed within this. Only the edge keeps it (s-maxage); a
 * network's fetcher or any cache past us is told max-age=0, so the 15 minutes never stack into 30.
 */
const TTL_SECONDS = 900;

interface EdgeCache {
  match(req: Request): Promise<Response | undefined>;
  put(req: Request, res: Response): Promise<void>;
}

// GET /feeds/google.xml, /feeds/pinterest.xml, /feeds/meta.xml: the shop's products for that network (lib/product-feeds.ts).
// Only on a site that sells through its own checkout: not publiSH's own site, a site with nothing for sale, or one
// that takes orders by message. Empty until the shop takes real orders. The networks fetch it once a day or so; a copy
// is kept at the edge for 15 minutes (one per site and feed, whatever the query string), so repeated fetches don't
// each read the database. A database error is a 503 the networks retry, never a 500 or a feed made from half an answer.
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const network = feedNetwork((await params).file);
  if (!network || site().showcase || !hasOrderPolicies(site())) return new Response('Not found', { status: 404 });
  const origin = siteOrigin();
  const store = (globalThis as { caches?: { default?: EdgeCache } }).caches?.default;
  const key = new Request(`${origin}/feeds/${network}.xml`, { method: 'GET' });
  if (store) {
    const hit = await store.match(key).catch(() => undefined);
    if (hit) return hit;
  }
  let xml: string;
  try {
    const db = getD1();
    const pieces = (await feedsOpen(db)) ? await feedPieces(db) : [];
    xml = feedXml(network, { pieces, origin, shopName: site().name, storefront: site().storefront });
  } catch (err) {
    console.error('[feeds] could not build the feed', err instanceof Error ? err.name : 'error');
    return new Response('Try again later', { status: 503, headers: { 'Retry-After': '600', 'Cache-Control': 'no-store' } });
  }
  const res = new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': `public, max-age=0, s-maxage=${TTL_SECONDS}`, 'X-Robots-Tag': 'noindex' },
  });
  if (store) await store.put(key, res.clone()).catch(() => undefined);
  return res;
}
