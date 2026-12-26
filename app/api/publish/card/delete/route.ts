import { getD1 } from '@/lib/db';
import { clearedCookie, deleteCard } from '@/lib/market-cards';
import { marketBucket } from '@/lib/market-bucket';
import { refuse, see, signedIn } from '../_shared';

// POST /api/publish/card/delete (form: confirm=yes): deletes the signed-in maker's own card at once: its row, its
// pieces, its photos in R2 and every session and link of that address. With no saved card it still removes the
// photos they added and their address. Only ever the session's own.
export async function POST(req: Request) {
  const no = refuse(req);
  if (no) return no;
  const origin = new URL(req.url).origin;
  const email = await signedIn(req);
  if (!email) return see(origin, '/makers/new?error=signed_out');
  const form = await req.formData().catch(() => null);
  if (form?.get('confirm') !== 'yes') return see(origin, '/makers/card?error=confirm');
  await deleteCard(getD1(), marketBucket(), email);
  return see(origin, '/makers/new?deleted=1', clearedCookie());
}
