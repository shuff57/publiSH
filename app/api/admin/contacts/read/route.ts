import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { markRead, normEmail } from '@/lib/contacts';

// POST /api/admin/contacts/read: { email } marks that person's messages read (their page was opened).
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const email = normEmail(String((json.body as { email?: unknown })?.email ?? ''));
  if (!email || email.length > 254) return fail('Missing email.');
  await markRead(getD1(), email);
  return ok({ email });
}
