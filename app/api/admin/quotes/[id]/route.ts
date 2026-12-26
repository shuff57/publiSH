import { getD1 } from '@/lib/db';
import { fail, idParam, ok } from '@/lib/admin-api';
import { tagWrite } from '@/lib/contact-tags-api';
import { cancelQuote } from '@/lib/quotes';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';

// DELETE /api/admin/quotes/<id>: cancels an open quote. Its link stops working and any payment started on it is stopped
// (lib/quotes.ts cancelQuote), so a pay form left open can't complete.
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const w = await tagWrite(req);
  if (!w.ok) return w.res;
  if (site().noShop) return fail('No such quote.', 404);
  const id = await idParam(params);
  if (!id || !(await cancelQuote(getD1(), id))) return fail('Only an open quote can be cancelled.', 409);
  return ok({ cancelled: true });
}
