import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { normEmail } from '@/lib/contacts';
import { listPolicy, listSubscribers, removeFromList, subscribersCsv } from '@/lib/newsletter';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';

// GET /api/admin/contacts/newsletter: everyone confirmed on the email list, as CSV for a mail service.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const day = new Date().toISOString().slice(0, 10);
  return new Response(subscribersCsv(await listSubscribers(getD1())), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${site().key}-email-list-${day}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}

// DELETE /api/admin/contacts/newsletter  body: { email }: takes someone off the email list.
export async function DELETE(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const email = normEmail(String((json.body as { email?: unknown } | null)?.email ?? ''));
  if (!email || email.length > 254) return fail('Missing email.');
  const db = getD1();
  const removed = await removeFromList(db, email);
  await listPolicy(db);
  return ok({ removed });
}
