import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { addNote, normEmail, NOTE_MAX } from '@/lib/contacts';

// POST /api/admin/contacts/notes: { email, body } adds a private note to a person in Admin → Contacts.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { email?: unknown; body?: unknown };
  const email = normEmail(String(b.email ?? ''));
  const body = typeof b.body === 'string' ? b.body.replace(/\r\n?/g, '\n').trim() : '';
  if (!email || email.length > 254) return fail('Missing email.');
  if (!body) return fail('Write something first.');
  if (body.length > NOTE_MAX) return fail(`A note can be at most ${NOTE_MAX.toLocaleString('en-US')} characters.`);
  const id = await addNote(getD1(), email, body);
  return ok({ id });
}
