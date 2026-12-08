import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { CONTACT_STATUSES, normEmail, setStatus, type ContactStatus } from '@/lib/contacts';

// PUT /api/admin/contacts: { email, status } sets a person's status in Admin → Contacts.
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { email?: unknown; status?: unknown };
  const email = normEmail(String(b.email ?? ''));
  if (!email || email.length > 254) return fail('Missing email.');
  if (!(CONTACT_STATUSES as readonly string[]).includes(String(b.status))) return fail('Pick one of the statuses.');
  await setStatus(getD1(), email, b.status as ContactStatus);
  return ok({ email, status: b.status });
}
