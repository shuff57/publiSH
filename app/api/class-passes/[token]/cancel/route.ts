import { getD1 } from '@/lib/db';
import { limitByIp } from '@/lib/rate-limit';
import { CLASS_PASSES_SELLABLE, passForLink } from '@/lib/class-passes';
import { refundPass } from '@/lib/class-pass-refund';
import { sendPassMail } from '@/lib/class-pass-send';

export const dynamic = 'force-dynamic';

// POST /api/class-passes/<token>/cancel: the Cancel button on the holder's pass page (the 5-business-day cancel right:
// unused, in full, to the card it was paid with; lib/class-pass-refund.ts). A plain form post, back to the page. The
// token is the pass's own link (lib/class-passes.ts passLinkToken).
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!CLASS_PASSES_SELLABLE) return new Response('Not found', { status: 404 });
  const limited = await limitByIp(req, 'passLink', 'plain');
  if (limited) return limited;
  const { token } = await params;
  const back = (q: string) => new Response(null, { status: 303, headers: { Location: `/pass/${encodeURIComponent(token)}?${q}`, 'cache-control': 'private, no-store' } });
  const db = getD1();
  const p = await passForLink(db, token);
  if (!p) return new Response(null, { status: 303, headers: { Location: '/classes/passes/lost?gone=1' } });
  const r = await refundPass(db, p.id, { by: 'holder', send: sendPassMail });
  return back(r.ok ? 'cancelled=1' : `error=${encodeURIComponent(r.error)}`);
}
