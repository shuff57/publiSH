import { fail, guardWrite, ok } from '@/lib/admin-api';
import { askRefresh, marketConnection } from '@/lib/market-listing';
import { site } from '@/lib/site';

// Admin → Settings → Makers market → Refresh now: asks publiSH to read this shop's card again now instead of at the
// next daily pull (lib/market-listing.ts askRefresh). publiSH takes one ask every 10 minutes.
const WHY = {
  no_key: 'This site isn’t connected to publiSH yet, so it can’t ask. Your card is read once a day once it is.',
  too_soon: 'publiSH read your card a few minutes ago. Try again in 10 minutes.',
  refused: 'publiSH didn’t take the request. Your card is still read once a day.',
  unreachable: 'publiSH didn’t answer. Your card is still read once a day.',
} as const;

export async function POST(req: Request) {
  if (site().showcase) return fail('Not here', 404);
  const denied = await guardWrite(req);
  if (denied) return denied;
  const r = await askRefresh(marketConnection());
  return r.ok ? ok({ asked: true }) : fail(WHY[r.why], r.why === 'too_soon' ? 429 : 502);
}
