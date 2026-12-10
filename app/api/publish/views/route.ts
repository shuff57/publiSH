import { getD1 } from '@/lib/db';
import { isTrial } from '@/lib/preview';
import { readViews } from '@/lib/page-views';

// GET /api/publish/views (free-trial sites only): the last 30 days as ONE number, for the owner's board on
// publiSH's /admin (lib/publish-owner-sites.ts). Public on purpose and total only: no pages, no days, no
// visitors. Any other site answers 404, so a customer's site never reports a count.
export async function GET() {
  if (!isTrial()) return new Response('Not found', { status: 404 });
  try {
    const { total, days } = await readViews(getD1(), 30);
    return Response.json({ total, days }, { headers: { 'cache-control': 'public, max-age=60' } });
  } catch {
    return Response.json({ total: null, days: 30 }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
}
