// "Post this" (lib/hashtag.ts): whether the button shows, and what it posts about. Server only.
//
// It shows only when all three hold (the same three the admin route checks again):
//   1. the haSHtag add-on is for sale (ADD_ON_READY.hashtag, lib/hosting-plans.ts: the owner flips it once a channel is
//      proven end to end; until then the board can't even switch a client on);
//   2. publiSH's board has it switched on for this site (the signed flags, lib/marketing-todo.ts ownFlags);
//   3. this site has its key (the Worker secret HASHTAG_API_KEY).
//
// What it posts about is worked out here from the database, never from the browser: a piece, a class or a page that
// has a working public page right now (shown, not a private listing, on a menu that isn't a draft; a class shown and not
// archived; a page published). Its photo is only ever the site's own upload, read from the site's own bucket; an
// address elsewhere is never fetched.
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { ADD_ON_READY } from './hosting-plans';
import { ownFlags } from './marketing-todo';
import { getPieceById, getPublicPiece } from './catalog';
import { getPublicClass, adminGetClass } from './classes';
import { getPageInfo, liveDoc } from './site-pages';
import { getPageState } from './builder/store';
import { firstPhoto } from './page-meta-photo';
import { pageWords } from './ai/search-description';
import { siteOrigin } from './page-meta';
import { site } from './site';
import { sniffImage } from './etsy-import';
import type { ImagesBinding } from './photo-copy';
import { SECTION_DEFS } from '@/components/site-sections/defs';

export type PostKind = 'piece' | 'class' | 'page';
export const isPostKind = (v: unknown): v is PostKind => v === 'piece' || v === 'class' || v === 'page';

type Env = Record<string, unknown>;
function workerEnv(): Env {
  try {
    return getCloudflareContext().env as unknown as Env;
  } catch {
    return {};
  }
}

/** This site's haSHtag key, from the Worker's secrets only. */
export function hashtagKey(env: Env = workerEnv()): string | null {
  const k = env.HASHTAG_API_KEY;
  return typeof k === 'string' && k.trim().length >= 8 ? k.trim() : null;
}

/** The key, when all three conditions hold (see the top of this file); else null and the button stays hidden. */
export async function postThisKey(opts: { ready?: boolean; flags?: () => Promise<{ addons: string[] }>; env?: Env } = {}): Promise<string | null> {
  if (!(opts.ready ?? ADD_ON_READY.hashtag)) return null;
  const key = hashtagKey(opts.env);
  if (!key) return null;
  const flags = await (opts.flags ?? ownFlags)().catch(() => ({ addons: [] as string[] }));
  return flags.addons.includes('hashtag') ? key : null;
}

export interface PostTarget {
  title: string;
  /** The page's own public address, without tags. */
  url: string;
  /** Its short name, for utm_campaign. */
  campaign: string;
  /** The photo's key in the site's bucket (products/...), or null when it has no photo of its own. */
  photoKey: string | null;
  /** What the page says, for the caption suggestion. */
  words: string;
}

const UPLOAD = '/api/images/';

/** A photo address that is the site's own upload: its key in the bucket. Anything else (https, a drawing, a template) is null. */
export function ownPhotoKey(src: string | null | undefined): string | null {
  if (typeof src !== 'string' || !src.startsWith(`${UPLOAD}products/`)) return null;
  let key: string;
  try {
    key = decodeURIComponent(src.slice(UPLOAD.length).split(/[?#]/)[0]);
  } catch {
    return null;
  }
  if (!key.startsWith('products/') || key.includes('..') || /[\u0000-\u001f\\]/.test(key) || /\.svg$/i.test(key)) return null;
  return key;
}

const words = (...parts: string[]) => parts.map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n').slice(0, 3000);

/** What a post is about, if it has a working public page now; null otherwise. */
export async function postTarget(db: D1Database, kind: PostKind, ref: string, origin = siteOrigin()): Promise<PostTarget | null> {
  if (kind === 'piece') {
    const id = Number(ref);
    if (!Number.isInteger(id) || id <= 0) return null;
    const piece = await getPieceById(db, id);
    const pub = piece ? await getPublicPiece(db, piece.slug) : null;
    if (!pub || pub.piece.id !== id) return null;
    const p = pub.piece;
    return { title: p.name, url: `${origin}/piece/${p.slug}`, campaign: p.slug, photoKey: ownPhotoKey(p.images[0]), words: words(p.short, p.story) };
  }
  if (kind === 'class') {
    if (!site().classes) return null;
    const id = Number(ref);
    if (!Number.isInteger(id) || id <= 0) return null;
    const own = await adminGetClass(db, id);
    const c = own ? await getPublicClass(db, own.slug) : null;
    if (!c || c.id !== id) return null;
    return { title: c.name, url: `${origin}/classes/${c.slug}`, campaign: c.slug, photoKey: ownPhotoKey(c.image), words: words(c.summary, c.description) };
  }
  const info = await getPageInfo(db, ref);
  if (!info?.shareable || info.offline) return null;
  const state = await getPageState(db, info.key);
  if (!state.published) return null;
  const doc = await liveDoc(db, state.published);
  const campaign = info.path === '/' ? 'home' : info.path.replace(/^\//, '').replace(/[^a-z0-9-]+/gi, '-').toLowerCase() || 'page';
  return {
    title: info.key === 'home' ? site().name : info.name,
    url: `${origin}${info.path === '/' ? '/' : info.path}`,
    campaign,
    photoKey: ownPhotoKey(info.shareImage || firstPhoto(doc)),
    words: words(pageWords(doc, SECTION_DEFS)),
  };
}

/** Most networks take a photo up to about 1 MB (Bluesky's limit is the smallest); this stays under it. */
export const PHOTO_MAX_BYTES = 950_000;
const WIDTHS = [1600, 1200, 900];

export type PhotoResult = { ok: true; bytes: Uint8Array; type: 'image/webp' } | { ok: false; why: 'none' | 'too_big' | 'unprocessed' };

/**
 * The photo from the site's own bucket, small enough for every network, always drawn again as WebP by the Images binding
 * at shrinking widths until it fits: the redrawn copy carries none of the original's hidden details (where it was
 * taken, the camera). The original bytes are NEVER sent: with no binding, or if drawing fails, the draft goes without a
 * photo ('unprocessed') and the owner is told. 'too_big': it can't be made small enough; 'none': there is no photo.
 */
export async function postPhoto(bucket: R2Bucket, key: string, images: ImagesBinding | null): Promise<PhotoResult> {
  const obj = await bucket.get(key);
  if (!obj || !('arrayBuffer' in obj)) return { ok: false, why: 'none' };
  const bytes = new Uint8Array(await obj.arrayBuffer());
  if (!sniffImage(bytes)) return { ok: false, why: 'none' };
  if (!images) return { ok: false, why: 'unprocessed' };
  for (const width of WIDTHS) {
    let made: Uint8Array;
    try {
      const out = await images.input(new Blob([bytes as BlobPart]).stream()).transform({ width, fit: 'scale-down' }).output({ format: 'image/webp', quality: 80 });
      made = new Uint8Array(await out.response().arrayBuffer());
    } catch {
      return { ok: false, why: 'unprocessed' };
    }
    if (sniffImage(made) !== 'image/webp') return { ok: false, why: 'unprocessed' };
    if (made.byteLength <= PHOTO_MAX_BYTES) return { ok: true, bytes: made, type: 'image/webp' };
  }
  return { ok: false, why: 'too_big' };
}
