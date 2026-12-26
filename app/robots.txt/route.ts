import { getD1 } from '@/lib/db';
import { siteOrigin } from '@/lib/page-meta';
import { openToSearch, robotsTxt } from '@/lib/sitemap';
import { keepAiCrawlersAway } from '@/lib/ai-crawler-setting';

export const dynamic = 'force-dynamic';

// GET /robots.txt: closed (Disallow everything) until the site is live in production (lib/sitemap.ts). Once open, the
// AI training crawler groups follow the site's own switch (lib/ai-crawler-setting.ts, on by default).
export async function GET() {
  const open = await openToSearch(getD1());
  const keepAiAway = open ? await keepAiCrawlersAway(getD1()) : true;
  return new Response(robotsTxt(open, siteOrigin(), keepAiAway), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
}
