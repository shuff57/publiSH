// publiSH's owner board asks a preview for its notes, or marks one done (lib/preview-notes.ts): signed with that
// site's own notes key, derived from PUBLISH_HANDOFF_SECRET through the site's preview-password key; an answer
// counts only if the site signed it for this request. Runs on publiSH's Worker: relative imports only.
import { sitePasswordKey } from './preview-password';
import { checkNotesResponse, H, notesKeyFrom, NOTES_PATH, readNoteList, signNotesRequest, type PreviewNote } from './preview-notes';

export type NotesWhy = 'no_secret' | 'not_a_preview' | 'refused' | 'busy' | 'unsigned' | 'unreadable' | 'unreachable' | 'no_note' | 'skipped';
export type Fetched = { ok: true; notes: PreviewNote[] } | { ok: false; why: NotesWhy };

/** The site's notes key, as publiSH derives it. */
export const siteNotesKey = async (master: string, siteKey: string) => notesKeyFrom(await sitePasswordKey(master, siteKey));

async function ask(baseUrl: string, siteKey: string, master: string | null, method: 'GET' | 'POST', body: string, fetcher: typeof fetch): Promise<{ ok: true; body: string } | { ok: false; why: NotesWhy }> {
  if (!master) return { ok: false, why: 'no_secret' };
  try {
    const key = await siteNotesKey(master, siteKey);
    const headers = await signNotesRequest(key, method, siteKey, body);
    const res = await fetcher(`${baseUrl.replace(/\/$/, '')}${NOTES_PATH}`, {
      method,
      headers: method === 'POST' ? { ...headers, 'content-type': 'application/json' } : headers,
      body: method === 'POST' ? body : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    if (res.status === 429) return { ok: false, why: 'busy' };
    if (res.status === 403) return { ok: false, why: 'not_a_preview' };
    if (res.status === 404 && text.includes('no_note')) return { ok: false, why: 'no_note' };
    if (!res.ok) return { ok: false, why: 'refused' };
    if (!(await checkNotesResponse(key, headers[H.nonce], text, res.headers.get(H.sig) ?? ''))) return { ok: false, why: 'unsigned' };
    return { ok: true, body: text };
  } catch {
    return { ok: false, why: 'unreachable' };
  }
}

export async function fetchSiteNotes(baseUrl: string, siteKey: string, master: string | null, fetcher: typeof fetch = fetch): Promise<Fetched> {
  const got = await ask(baseUrl, siteKey, master, 'GET', '', fetcher);
  if (!got.ok) return got;
  try {
    const notes = readNoteList(JSON.parse(got.body));
    return notes ? { ok: true, notes } : { ok: false, why: 'unreadable' };
  } catch {
    return { ok: false, why: 'unreadable' };
  }
}

export async function markSiteNote(baseUrl: string, siteKey: string, master: string | null, id: number, done: boolean, fetcher: typeof fetch = fetch): Promise<{ ok: true } | { ok: false; why: NotesWhy }> {
  const got = await ask(baseUrl, siteKey, master, 'POST', JSON.stringify({ id, done }), fetcher);
  if (!got.ok) return got;
  try {
    const r = JSON.parse(got.body) as { id?: unknown; done?: unknown };
    return r.id === id && r.done === done ? { ok: true } : { ok: false, why: 'unreadable' };
  } catch {
    return { ok: false, why: 'unreadable' };
  }
}

export const NOTES_WHY: Record<NotesWhy, string> = {
  skipped: 'This site is outside the configured test scope. Nothing changed.',
  no_secret: 'Notes are off: PUBLISH_HANDOFF_SECRET is not set on publiSH.',
  not_a_preview: 'Notes are only on previews. This site isn’t one by its own record, or it hasn’t had the notes update yet.',
  refused: 'The site refused (its PREVIEW_PASSWORD_KEY may not be set yet).',
  busy: 'The site has answered its hourly number of note requests. Try again in an hour.',
  unsigned: 'The site’s answer was not signed with its key.',
  unreadable: 'The site’s answer could not be read.',
  unreachable: 'The site did not answer.',
  no_note: 'That note isn’t on the site any more (the client may have taken it back).',
};
