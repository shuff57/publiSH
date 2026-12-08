import { getD1 } from '@/lib/db';
import { siteOrigin } from '@/lib/page-meta';
import { openToSearch, robotsTxt } from '@/lib/sitemap';

export const dynamic = 'force-dynamic';

// GET /robots.txt: closed (Disallow everything) until the site is live in production (lib/sitemap.ts).
export async function GET() {
  const open = await openToSearch(getD1());
  return new Response(robotsTxt(open, siteOrigin()), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
}
