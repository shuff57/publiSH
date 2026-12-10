import { readDomains } from '@/lib/custom-domains';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';

// GET /api/publish/domain-site?host=<hostname> (publiSH's Worker only): which site a client's own domain belongs to, for
// the publish-domains forwarder (workers/publish-domains). Only a domain Cloudflare verified is named; anything else, or
// any trouble, answers { site: null } and the forwarder serves nothing. Public on purpose: a site key and its domain are
// both public addresses. The site itself still decides what the host may do (lib/site-domain.ts).
const reply = (key: string | null, maxAge = 60) => Response.json({ site: key }, { headers: { 'cache-control': `public, max-age=${maxAge}` } });

export async function GET(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  const host = (new URL(req.url).searchParams.get('host') ?? '').toLowerCase();
  try {
    for (const d of (await readDomains(getD1())).values()) if (d.hostname === host && d.status === 'verified') return reply(d.site);
    return reply(null);
  } catch {
    return reply(null, 10);
  }
}
