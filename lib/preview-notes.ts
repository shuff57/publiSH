// Notes on previews (decided 2026-12-09, multiple choice; docs/research/ai-builders-vs-publish.md section 9):
// on a client's PREVIEW, the client signed in with the preview login clicks any part of a page and leaves a
// note ("wrong photo", "make this bigger"). Notes are kept in the client site's own database (table
// preview_notes). publiSH's owner board reads them and marks them done over a SIGNED request; the client sees
// "Done" and the date on their own list. Only while the site is a preview by the board's own word: never on a
// trial, a live site or 4U3D (lib/preview-notes-store.ts notesOpen).
//
// Keys: no new secret. A preview already holds its own preview-password key (PREVIEW_PASSWORD_KEY =
// HMAC(PUBLISH_HANDOFF_SECRET, "preview-password:" + key), lib/preview-password.ts). The notes key is derived
// from it: HMAC(that key, "preview-notes"). publiSH derives the password key and then this one; the site
// derives this one from what it holds. Either key alone opens nothing on any other site.
//
// The request signs method, path, site key, a SHA-256 of the exact body, time and a one-time nonce; the site
// refuses a bad signature (constant time), a time more than 60 seconds off, a nonce it has seen and more than
// PER_HOUR a hour (its own table, notes_requests, so it never uses up the password's or the report's quota).
// The answer is signed too, bound to the request's nonce and the exact body.
//
// Relative imports only: also used by the tests and the board without Next's aliases mattering.
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { stableSiteKey } from './sites';

export const NOTES_PATH = '/api/publish/notes';
export const SKEW_SEC = 60;
/** Board reads and done/reopen presses a site answers in an hour. */
export const PER_HOUR = 120;
export const H = { ts: 'x-publish-ts', nonce: 'x-publish-nonce', sig: 'x-publish-sig' } as const;

/** What a client may write. */
export const NOTE_MAX = 1000;
export const PLACE_MAX = 160;
export const ANCHOR_MAX = 300;
export const PATH_MAX = 200;
/** Open notes a site keeps at most, and notes a client adds in an hour. */
export const OPEN_MAX = 200;
export const ADDS_PER_HOUR = 40;

const enc = new TextEncoder();

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bufferToHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

export async function sha256Hex(text: string): Promise<string> {
  return bufferToHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

/** A site's notes key, from its own preview-password key (both publiSH and the site compute it). */
export const notesKeyFrom = (passwordKey: string) => hmac(passwordKey, 'preview-notes');

export const requestMessage = (method: string, path: string, siteKey: string, bodyHash: string, ts: string, nonce: string) =>
  ['publiSH preview-notes request', method.toUpperCase(), path, stableSiteKey(siteKey), bodyHash, ts, nonce].join('\n');
export const responseMessage = (nonce: string, body: string) => ['publiSH preview-notes answer', nonce, body].join('\n');

/** Headers for publiSH's signed request to site `siteKey` (GET: body ''). */
export async function signNotesRequest(key: string, method: 'GET' | 'POST', siteKey: string, body: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Record<string, string>> {
  const ts = String(nowSec);
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, requestMessage(method, NOTES_PATH, siteKey, await sha256Hex(body), ts, nonce)) };
}

export type Check = { ok: true; nonce: string } | { ok: false; why: 'unsigned' | 'stale' | 'bad_signature' };

/** Checks a request's signature over the exact body it carries, and its time (the nonce is the caller's: claimNotesNonce). */
export async function checkNotesRequest(req: Request, body: string, key: string, siteKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Check> {
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  if (!/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, why: 'unsigned' };
  if (Math.abs(nowSec - Number(ts)) > SKEW_SEC) return { ok: false, why: 'stale' };
  const url = new URL(req.url);
  if (url.search) return { ok: false, why: 'unsigned' };
  const expected = await hmac(key, requestMessage(req.method, url.pathname, siteKey, await sha256Hex(body), ts, nonce));
  return constantTimeEqual(sig, expected) ? { ok: true, nonce } : { ok: false, why: 'bad_signature' };
}

export const signNotesResponse = (key: string, nonce: string, body: string) => hmac(key, responseMessage(nonce, body));

export async function checkNotesResponse(key: string, nonce: string, body: string, sig: string): Promise<boolean> {
  return /^[0-9a-f]{64}$/.test(sig) && constantTimeEqual(sig, await signNotesResponse(key, nonce, body));
}

// ── What a note is ───────────────────────────────────────────────────────────────────────────────

export interface PreviewNote {
  id: number;
  /** The page it was left on, e.g. "/menu". */
  path: string;
  /** Where on the page, in words: "Photo in “Fresh every morning”". */
  place: string;
  /** Where on the page, for the client's own "Show me" (a short CSS path from <main>, the header or the footer). */
  anchor: string;
  /** Phone or desktop: the page is laid out differently on each. */
  screen: 'phone' | 'desktop';
  body: string;
  author: string;
  createdAt: string;
  doneAt: string | null;
}

export type NewNote = Pick<PreviewNote, 'path' | 'place' | 'anchor' | 'screen' | 'body'>;

/** Control characters out, runs of spaces to one, trimmed, cut to `max` characters. */
const clean = (v: unknown, max: number) =>
  typeof v === 'string'
    ? [...v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[ \t]+/g, ' ').trim()].slice(0, max).join('')
    : '';

/** One line: `clean`, with every line break a space. */
const line = (v: unknown, max: number) => clean(typeof v === 'string' ? v.replace(/\s+/g, ' ') : v, max);

/** A page path on this site: starts with one slash, no scheme or host, no query or hash. */
export const isNotePath = (p: unknown): p is string => typeof p === 'string' && p.length <= PATH_MAX && /^\/(?!\/)[A-Za-z0-9\-._~/%]*$/.test(p);

/** A CSS path the client's own page wrote, from <main>, the site header or footer: tags, nth-of-type and child combinators only. */
export const isAnchor = (a: unknown): a is string =>
  typeof a === 'string' && (a === '' || (a.length <= ANCHOR_MAX && /^(?:main|header|footer)(?:>[a-z][a-z0-9]{0,15}(?::nth-of-type\([1-9][0-9]{0,2}\))?)*$/.test(a)));

/** A new note from the client's request, or why it was refused. */
export function readNewNote(raw: unknown): { ok: true; note: NewNote } | { ok: false; why: 'body' | 'path' | 'bad' } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: 'bad' };
  const r = raw as Record<string, unknown>;
  const body = clean(typeof r.body === 'string' ? r.body.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n') : '', NOTE_MAX);
  if (!body) return { ok: false, why: 'body' };
  if (!isNotePath(r.path)) return { ok: false, why: 'path' };
  const anchor = isAnchor(r.anchor) ? r.anchor : '';
  return { ok: true, note: { path: r.path, place: line(r.place, PLACE_MAX) || 'Somewhere on the page', anchor, screen: r.screen === 'phone' ? 'phone' : 'desktop', body } };
}

/** The board's mark-done / reopen request body, or null. */
export function readMark(raw: unknown): { id: number; done: boolean } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!Number.isSafeInteger(r.id) || (r.id as number) < 1 || typeof r.done !== 'boolean' || Object.keys(r).length !== 2) return null;
  return { id: r.id as number, done: r.done };
}

/** A list of notes as a site sends it, checked field by field (the board never trusts a shape). */
export function readNoteList(raw: unknown): PreviewNote[] | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { notes?: unknown }).notes)) return null;
  const out: PreviewNote[] = [];
  for (const n of (raw as { notes: unknown[] }).notes.slice(0, OPEN_MAX + 100)) {
    if (!n || typeof n !== 'object') return null;
    const r = n as Record<string, unknown>;
    if (!Number.isSafeInteger(r.id) || typeof r.createdAt !== 'string' || (r.doneAt !== null && typeof r.doneAt !== 'string')) return null;
    out.push({
      id: r.id as number,
      path: isNotePath(r.path) ? r.path : '/',
      place: line(r.place, PLACE_MAX),
      anchor: isAnchor(r.anchor) ? r.anchor : '',
      screen: r.screen === 'phone' ? 'phone' : 'desktop',
      body: clean(r.body, NOTE_MAX),
      author: line(r.author, 120),
      createdAt: r.createdAt,
      doneAt: r.doneAt as string | null,
    });
  }
  return out;
}
