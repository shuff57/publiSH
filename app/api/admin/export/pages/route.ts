import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { hasOrderPolicies } from '@/lib/legal';
import { site } from '@/lib/site';
import { sitemapPaths } from '@/lib/sitemap';
import { contactPathOf } from '@/lib/contact-path';

export const dynamic = 'force-dynamic';

// GET /api/admin/export/pages: the public pages the website copy (lib/static-export.ts) should take, for the
// owner's browser to fetch one by one. The same list the sitemap uses, but whether or not the site is live
// yet, so a preview can be copied too, and with pages hidden from search (the copy drops their robots meta,
// lib/static-export.ts). Owner only. The policy pages are left out by the copy itself.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const paths = await sitemapPaths(getD1(), { classes: !!site().classes, orderPolicies: hasOrderPolicies(), contactPath: contactPathOf(site()), storefront: site().storefront, includeHidden: true });
  return NextResponse.json({ siteName: site().name, key: site().key, paths }, { headers: { 'cache-control': 'no-store' } });
}
