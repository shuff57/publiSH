import { getD1 } from '@/lib/db';
import { limitByIp } from '@/lib/rate-limit';
import { CLASS_PASSES_SELLABLE, deliverPass, passForLink } from '@/lib/class-passes';
import { passBase, sendPassMail } from '@/lib/class-pass-send';

export const dynamic = 'force-dynamic';

// POST /api/class-passes/<token>/resend: "Send me a new code" on the holder's pass page. A new code and a new link go to
// the holder's email (lib/class-passes.ts deliverPass, reissue); the old ones stop working, this page's link included, so
// it answers on the lost-code page. At most once per 10 minutes per pass.
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!CLASS_PASSES_SELLABLE) return new Response('Not found', { status: 404 });
  const limited = await limitByIp(req, 'passLink', 'plain');
  if (limited) return limited;
  const { token } = await params;
  const db = getD1();
  const go = (where: string) => new Response(null, { status: 303, headers: { Location: where, 'cache-control': 'private, no-store' } });
  const p = await passForLink(db, token);
  if (!p) return go('/classes/passes/lost?gone=1');
  const base = passBase();
  const r = base ? await deliverPass(db, p.id, sendPassMail, { base, reissue: true }) : 'failed';
  if (r === 'sent') return go('/classes/passes/lost?sent=1');
  const back = `/pass/${encodeURIComponent(token)}`;
  if (r === 'frozen') return go(`${back}?error=${encodeURIComponent('This pass can’t get a new code right now. Please contact us.')}`);
  if (r === 'busy') return go(`${back}?error=${encodeURIComponent('A new code went out a few minutes ago. Please check your inbox (and spam), or try again in 10 minutes.')}`);
  return go(`${back}?error=${encodeURIComponent('We couldn’t send a new code just now. Your current code still works. Please try again later.')}`);
}
