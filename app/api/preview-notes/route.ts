import { auth } from '@/lib/auth/config';
import { getD1 } from '@/lib/db';
import { readNewNote } from '@/lib/preview-notes';
import { addNote, listNotes, notesOpen, removeNote } from '@/lib/preview-notes-store';

// /api/preview-notes, on a client site: the client's own notes on their preview (lib/preview-notes.ts).
// GET lists them; POST { action: "add", path, place, anchor, screen, body } leaves one and
// POST { action: "remove", id } takes back one that isn't done yet. Only for someone signed in to this
// site's admin (on a preview: the client's preview login), only from this site's own pages, and only while
// the site is a preview by the board's own word (notesOpen). Visitors get nothing.
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/**
 * From one of this site's own pages: the browser's Origin names this site, whether the app sees its own address
 * as the request URL or only in the Host header (a proxy or local run can rewrite the URL's host). A page on any
 * other site can set neither.
 */
function fromThisSite(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  if (origin === new URL(req.url).origin) return true;
  try {
    return new URL(origin).host === req.headers.get('host');
  } catch {
    return false;
  }
}

async function who(): Promise<string | null> {
  const session = await auth();
  return session?.user?.role === 'admin' ? String(session.user.email ?? '') : null;
}

export async function GET() {
  const author = await who();
  if (author === null) return json({ error: 'signed_out' }, 401);
  const db = getD1();
  if (!(await notesOpen(db))) return json({ error: 'not_a_preview' }, 403);
  return json({ notes: await listNotes(db) });
}

export async function POST(req: Request) {
  if (!fromThisSite(req)) return json({ error: 'not_allowed' }, 403);
  const author = await who();
  if (author === null) return json({ error: 'signed_out' }, 401);
  const db = getD1();
  if (!(await notesOpen(db))) return json({ error: 'not_a_preview' }, 403);
  const text = await req.text().catch(() => '');
  if (text.length > 8000) return json({ error: 'too_long' }, 413);
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {}
  if (raw?.action === 'remove') {
    const id = raw.id;
    if (!Number.isSafeInteger(id) || (id as number) < 1) return json({ error: 'bad' }, 400);
    return (await removeNote(db, id as number)) ? json({ ok: true }) : json({ error: 'no_note' }, 404);
  }
  if (raw?.action !== 'add') return json({ error: 'bad' }, 400);
  const read = readNewNote(raw);
  if (!read.ok) return json({ error: read.why }, 400);
  const added = await addNote(db, read.note, author);
  if (!added.ok) return json({ error: 'full' }, 429);
  return json({ ok: true, id: added.id, notes: await listNotes(db) });
}
