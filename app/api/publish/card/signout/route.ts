import { getD1 } from '@/lib/db';
import { clearedCookie, endSession } from '@/lib/market-cards';
import { refuse, see } from '../_shared';

// POST /api/publish/card/signout: ends this browser's card session.
export async function POST(req: Request) {
  const no = refuse(req);
  if (no) return no;
  await endSession(getD1(), req.headers.get('cookie'));
  return see(new URL(req.url).origin, '/makers/new?out=1', clearedCookie());
}
