// publiSH client-domain forwarder (Cloudflare for SaaS, docs/custom-domains-design.md). It holds the */* route on the
// lefthanddev.com zone; the lefthanddev.com/* and *.lefthanddev.com/* routes have no Worker, so only client domains
// reach it. Its own wrangler.toml has NO routes on purpose: `wrangler deploy` would replace the zone's routes.
//
// For each request it asks publiSH which site the host belongs to (GET /api/publish/domain-site, only verified domains
// are named), keeps the answer a minute in memory, and hands the request, host and path unchanged, to that site's Worker
// through a service binding named SITE_<KEY> (scripts/forwarder-config.ts writes one per client site at deploy time).
// It never redirects: the site decides what each host may do (lib/site-domain.ts), so the two can't disagree.
//
// When publiSH can't be asked, the last answer is used: from memory, else from the data center's cache, where every
// answer is kept 30 days, so a Worker that just started still routes a connected domain during an outage.
// A host publiSH doesn't name passes straight through, as before, and so do certificate checks on any host: Cloudflare
// renews each domain's certificate over HTTP every few months, exactly the path the 2026-12-09 spike proved.

const LOOKUP = 'https://publish.lefthanddev.com/api/publish/domain-site';
export const FRESH_MS = 60_000;
const KEEP_S = 30 * 24 * 60 * 60;
const SITE_KEY = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The service binding a site's Worker is reached through: SITE_ and its key in capitals, hyphens as underscores. */
export const bindingName = (key) => `SITE_${key.toUpperCase().replace(/-/g, '_')}`;

const memo = new Map();
/** For tests. */
export const resetMemo = () => memo.clear();

const cacheKey = (host) => `https://publish-domains.cache/host/${encodeURIComponent(host)}`;
const store = () => (typeof caches !== 'undefined' ? caches.default : null);

/** The site key for this host, or null (not a verified client domain, or nothing known). */
export async function siteFor(host, env, ctx, now = Date.now(), fetchImpl = fetch) {
  const hit = memo.get(host);
  if (hit && now - hit.at < FRESH_MS) return hit.site;
  try {
    const res = await fetchImpl(`${env.LOOKUP_URL || LOOKUP}?host=${encodeURIComponent(host)}`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) throw new Error(`lookup ${res.status}`);
    const body = await res.json();
    const site = typeof body?.site === 'string' && SITE_KEY.test(body.site) ? body.site : null;
    memo.set(host, { site, at: now });
    const cache = store();
    if (cache) ctx?.waitUntil?.(cache.put(cacheKey(host), new Response(JSON.stringify({ site }), { headers: { 'cache-control': `max-age=${KEEP_S}` } })).catch(() => {}));
    return site;
  } catch (err) {
    console.error('[publish-domains] publiSH not answering; using the last answer', err?.name ?? 'error');
    if (hit) return hit.site;
    try {
      const kept = await store()?.match(cacheKey(host));
      const site = kept ? (await kept.json())?.site : null;
      return typeof site === 'string' && SITE_KEY.test(site) ? site : null;
    } catch {
      return null;
    }
  }
}

/** Cloudflare's certificate and hostname checks: never sent to a site (its pages would answer 404). */
export const isCertificateCheck = (path) => /^\/\.well-known\/(acme-challenge|cf-custom-hostname-challenge)\//.test(path);

const forwarder = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (isCertificateCheck(url.pathname)) return fetch(request);
    const host = url.host.toLowerCase();
    const site = await siteFor(host, env, ctx);
    if (!site) return fetch(request);
    const binding = env[bindingName(site)];
    if (!binding) {
      // A site connected on the board whose binding this deploy doesn't have: the forwarder needs a deploy.
      console.error('[publish-domains] no service binding for', site);
      return new Response('This site is being connected. Try again in a few minutes.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '300', 'cache-control': 'no-store' } });
    }
    return binding.fetch(request);
  },
};

export default forwarder;
