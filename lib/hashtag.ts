// "Post this" (social tools 4, owner 2026-12-12): one button in the admin makes a DRAFT post in the client's own haSHtag
// workspace (LeftHandDev's Postiz fork, confirmed by 0667b160). It never posts by itself: the client checks and schedules
// the draft in haSHtag. This file is the only code that talks to haSHtag, and only the admin route
// (app/api/admin/post-this) calls it.
//
// The key:
//   - one per site, the Worker secret HASHTAG_API_KEY (0667b160 sets it at add-on setup); read from the Worker's env
//     only, never a NEXT_PUBLIC_ name, never sent to the browser, never logged or put in an error;
//   - never the LeftHandDev workspace's key (SUPERADMIN): nothing here sends `x-postiz-org`, or any header but the
//     ones written below;
//   - sent only to HASHTAG_ORIGIN, pinned here (not a setting), with redirects never followed, so it can't be led off
//     the host; every answer is read with a size cap and a time limit.
// Every post is a draft: `type: "draft"` on the request AND on each post (the fork's top-level type is not enough).
//
// The field names are the fork's, from 0667b160's samples of a live run (2026-12-12): readChannels, readUpload and
// readDraftIds are the only places that read haSHtag's answers.
import { readCapped } from './read-capped';

export const HASHTAG_ORIGIN = 'https://hashtag.lefthanddev.com';
export const HASHTAG_API = `${HASHTAG_ORIGIN}/api/public/v1`;
/** haSHtag's own limit on new posts per workspace. */
export const POSTS_PER_HOUR = 30;
const TIMEOUT_MS = 10_000;
const ANSWER_MAX = 256 * 1024;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export type HashtagFailure = 'key' | 'busy' | 'down' | 'answer';

/** What went wrong, in words for the owner: never haSHtag's own text, never the key. */
export const FAILURE_WORDS: Record<HashtagFailure, string> = {
  key: 'haSHtag did not accept this site’s key. If it was changed in haSHtag, ask us to set it again: “Post this” works once it is.',
  busy: `haSHtag takes ${POSTS_PER_HOUR} posts an hour for each workspace, and that is used up. Try again in an hour.`,
  down: 'haSHtag did not answer. Try again in a few minutes.',
  answer: 'haSHtag answered in a way this site does not understand yet. Nothing was posted; tell us and we’ll look.',
};

export class HashtagError extends Error {
  constructor(public why: HashtagFailure) {
    super(FAILURE_WORDS[why]);
  }
}

type Fetcher = typeof fetch;

/** One call to haSHtag with this site's key: the pinned host, no redirects, a time limit and a size cap. */
async function call(key: string, path: string, init: { method: 'GET' | 'POST'; json?: unknown; form?: FormData }, fetcher: Fetcher): Promise<unknown> {
  const headers: Record<string, string> = { Authorization: key, Accept: 'application/json' };
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetcher(`${HASHTAG_API}${path}`, {
      method: init.method,
      headers,
      body: init.json !== undefined ? JSON.stringify(init.json) : init.form,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new HashtagError('down');
  }
  if (res.status === 401 || res.status === 403) throw new HashtagError('key');
  if (res.status === 429) throw new HashtagError('busy');
  if (res.status >= 300 && res.status < 400) throw new HashtagError('answer'); // a redirect is never followed
  if (res.status >= 500) throw new HashtagError('down');
  const text = await readCapped(res, ANSWER_MAX).catch(() => null);
  if (!res.ok || text === null) throw new HashtagError('answer');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HashtagError('answer');
  }
}

// ── Channels ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Channel {
  id: string;
  name: string;
  /** haSHtag's provider name for it ("bluesky", "x", "instagram"...). */
  provider: string;
  /** The network a visitor came from, for utm_source ("instagram" for both Instagram kinds). */
  network: string;
  /** Whether "Post this" can make a draft for it: every connected one (a draft needs no network's own choices). */
  supported: boolean;
}

/**
 * A draft's settings: only the network's name, for every network. haSHtag skips its settings checks for drafts (0667b160's
 * samples, 2026-12-12); the choices a network needs to publish (X's who can reply, a Pinterest board...) are made in
 * haSHtag when the client schedules the draft.
 */
const NETWORK: Record<string, string> = { 'instagram-standalone': 'instagram', 'linkedin-page': 'linkedin' };

/** haSHtag's channel list, as this site uses it: connected and switched on, with a safe id and name. */
export function readChannels(raw: unknown): Channel[] {
  if (!Array.isArray(raw)) throw new HashtagError('answer');
  const out: Channel[] = [];
  for (const c of raw.slice(0, 100)) {
    // The fork's fields (0667b160's samples, 2026-12-12): id, name, identifier (the network), picture, disabled, profile.
    const o = (c ?? {}) as { id?: unknown; name?: unknown; identifier?: unknown; disabled?: unknown };
    const provider = typeof o.identifier === 'string' ? o.identifier : '';
    if (typeof o.id !== 'string' || !ID.test(o.id) || !/^[a-z0-9-]{1,40}$/.test(provider) || o.disabled === true) continue;
    const name = typeof o.name === 'string' ? o.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80) : '';
    out.push({ id: o.id, name: name || provider, provider, network: NETWORK[provider] ?? provider, supported: true });
  }
  return out;
}

export async function listChannels(key: string, fetcher: Fetcher = fetch): Promise<Channel[]> {
  return readChannels(await call(key, '/integrations', { method: 'GET' }, fetcher));
}

// ── The photo ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Uploaded {
  id: string;
  path: string;
}

export function readUpload(raw: unknown): Uploaded {
  const o = (raw ?? {}) as { id?: unknown; path?: unknown };
  // The media's address on haSHtag's own host only (0667b160's samples may name a media host; add it here then).
  if (typeof o.id !== 'string' || !ID.test(o.id) || typeof o.path !== 'string' || !o.path.startsWith(`${HASHTAG_ORIGIN}/`) || !/^https:\/\/[^\s"'<>]{1,500}$/.test(o.path)) throw new HashtagError('answer');
  return { id: o.id, path: o.path };
}

/** Puts the photo in the workspace's media (multipart field `file`, as the API takes it). */
export async function uploadPhoto(key: string, photo: { bytes: Uint8Array; type: string }, fetcher: Fetcher = fetch): Promise<Uploaded> {
  const ext = photo.type === 'image/png' ? 'png' : photo.type === 'image/webp' ? 'webp' : 'jpg';
  const form = new FormData();
  form.set('file', new File([photo.bytes as BlobPart], `photo.${ext}`, { type: photo.type }));
  return readUpload(await call(key, '/upload', { method: 'POST', form }, fetcher));
}

// ── The draft ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The address a post links to: the page's own address, tagged for the monthly report (utm_source is the post's network,
 * utm_medium social, utm_campaign the page's short name).
 */
export function postLink(pageUrl: string, network: string, campaign: string): string {
  const u = new URL(pageUrl);
  u.searchParams.set('utm_source', network);
  u.searchParams.set('utm_medium', 'social');
  u.searchParams.set('utm_campaign', campaign);
  return u.href;
}

export interface DraftPost {
  channel: Channel;
  content: string;
}

/**
 * How far ahead a draft's date is set. A draft has no time to go out; but if a later version of haSHtag ever ignored the
 * draft type, a post dated now would go live within a minute, while one dated a year ahead waits where the client sees it.
 */
export const DRAFT_DATE_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;

/** The request for one draft per channel. Draft on the request and on each post; no short links (they'd lose the tags). */
export function draftBody(posts: DraftPost[], image: Uploaded | null, now = new Date()) {
  return {
    type: 'draft' as const,
    date: new Date(now.getTime() + DRAFT_DATE_AHEAD_MS).toISOString(),
    shortLink: false,
    tags: [] as string[],
    posts: posts.map((p) => ({
      type: 'draft' as const,
      integration: { id: p.channel.id },
      value: [{ content: p.content, image: image ? [{ id: image.id, path: image.path }] : [] }],
      settings: { __type: p.channel.provider },
    })),
  };
}

/** The draft ids haSHtag made, and only those (ids alone go back to the browser). */
export function readDraftIds(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { posts?: unknown }).posts) ? (raw as { posts: unknown[] }).posts : null;
  if (!list) throw new HashtagError('answer');
  const ids = list
    .map((p) => {
      const o = (p ?? {}) as { postId?: unknown; id?: unknown };
      return typeof o.postId === 'string' ? o.postId : typeof o.id === 'string' ? o.id : null;
    })
    .filter((id): id is string => !!id && ID.test(id));
  if (!ids.length) throw new HashtagError('answer');
  return ids;
}

export async function createDraft(key: string, posts: DraftPost[], image: Uploaded | null, fetcher: Fetcher = fetch, now = new Date()): Promise<string[]> {
  if (!posts.length || posts.some((p) => !p.channel.supported)) throw new HashtagError('answer');
  return readDraftIds(await call(key, '/posts', { method: 'POST', json: draftBody(posts, image, now) }, fetcher));
}
