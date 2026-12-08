import { getD1 } from '@/lib/db';
import { siteOrigin } from '@/lib/page-meta';
import { openToSearch, sitemapPaths, sitemapXml } from '@/lib/sitemap';

export const dynamic = 'force-dynamic';

// GET /sitemap.xml: the site's public pages once it is open to search; an empty list before that.
export async function GET() {
  const db = getD1();
  const paths = (await openToSearch(db)) ? await sitemapPaths(db) : [];
  return new Response(sitemapXml(siteOrigin(), paths), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
}
