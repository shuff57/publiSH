import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { checkNotesRequest, H, readMark, signNotesResponse } from '@/lib/preview-notes';
import { claimNotesNonce, listNotes, markNote, notesOpen, ownNotesKey } from '@/lib/preview-notes-store';

// /api/publish/notes, on a client site: publiSH's owner board reads this preview's notes (GET) and marks one
// done or open again (POST { id, done }). Only for a request signed with this site's own notes key
// (lib/preview-notes.ts), over the exact body; the answer is signed too. Only while the site is a preview by the
// board's own word (notesOpen): never a trial, a live site, 4U3D or publiSH itself. Nothing is logged.
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

async function key(): Promise<string | null> {
  let cf: Record<string, unknown> = {};
  try {
    cf = getCloudflareContext().env as unknown as Record<string, unknown>;
  } catch {}
  return (await ownNotesKey(cf)) ?? ownNotesKey(process.env as Record<string, unknown>);
}

async function answer(req: Request, run: (db: ReturnType<typeof getD1>, body: string) => Promise<Response | Record<string, unknown>>) {
  if (site().showcase) return no(404, 'not_here');
  const secret = await key();
  if (!secret) return no(404, 'not_set_up');
  const body = req.method === 'GET' ? '' : await req.text().catch(() => '');
  if (body.length > 200) return no(400, 'bad');
  const check = await checkNotesRequest(req, body, secret, site().key);
  if (!check.ok) return no(401, check.why);
  const db = getD1();
  if (!(await notesOpen(db))) return no(403, 'not_a_preview');
  const claim = await claimNotesNonce(db, check.nonce);
  if (claim === 'replay') return no(409, 'replay');
  if (claim === 'limited') return no(429, 'too_many');
  const out = await run(db, body);
  if (out instanceof Response) return out;
  const text = JSON.stringify(out);
  return new Response(text, {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', [H.sig]: await signNotesResponse(secret, check.nonce, text) },
  });
}

export function GET(req: Request) {
  return answer(req, async (db) => ({ notes: await listNotes(db) }));
}

export function POST(req: Request) {
  return answer(req, async (db, body) => {
    let raw: unknown = null;
    try {
      raw = JSON.parse(body);
    } catch {}
    const mark = readMark(raw);
    if (!mark) return no(400, 'bad');
    if (!(await markNote(db, mark.id, mark.done))) return no(404, 'no_note');
    return { id: mark.id, done: mark.done };
  });
}
