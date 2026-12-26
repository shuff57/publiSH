import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getD1 } from '@/lib/db';
import { getR2Bucket } from '@/lib/r2';
import { requireAdmin } from '@/lib/auth/guards';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { bodyTooBig } from '@/lib/body-size';
import { checkRateLimit, tooManyRequests } from '@/lib/rate-limit';
import { createDraft, HashtagError, listChannels, postLink, uploadPhoto, type Channel, type Uploaded } from '@/lib/hashtag';
import { isPostKind, postPhoto, postTarget, postThisKey } from '@/lib/post-this';
import type { ImagesBinding } from '@/lib/photo-copy';

// "Post this" (lib/hashtag.ts, lib/post-this.ts): the only route that uses this site's haSHtag key.
//   GET  ?kind=piece|class|page&ref=<id or page key>  → the workspace's channels, and what would be posted
//   POST { kind, ref, caption, channels: [id] }        → one DRAFT per channel; answers the draft ids and nothing else
// Hidden (404) unless haSHtag is for sale, on for this site, and its key is set. What is posted is worked out on the
// server: a thing with a working public page, its own photo from the site's bucket, and its address tagged for the
// report. The caption is the owner's words. Nothing is ever scheduled or posted: the client does that in haSHtag.

const BODY_MAX = 8 * 1024;
const CAPTION_MAX = 2000;
const hidden = () => fail('Not found', 404);

function imagesBinding(): ImagesBinding | null {
  try {
    return ((getCloudflareContext().env as unknown as { IMG?: ImagesBinding }).IMG) ?? null;
  } catch {
    return null;
  }
}

const failed = (e: unknown) => (e instanceof HashtagError ? fail(e.message, e.why === 'busy' ? 429 : 502) : fail('Making the draft failed. Nothing was posted.', 500));

export async function GET(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const key = await postThisKey();
  if (!key) return hidden();
  const q = new URL(req.url).searchParams;
  const kind = q.get('kind');
  if (!isPostKind(kind)) return fail('Unknown kind');
  const target = await postTarget(getD1(), kind, q.get('ref') ?? '');
  if (!target) return fail('Only something on the site now can be posted: publish or show it first.', 409);
  try {
    const channels = await listChannels(key);
    return ok({
      channels: channels.map((c) => ({ id: c.id, name: c.name, network: c.network, supported: c.supported })),
      target: { title: target.title, url: target.url, photo: !!target.photoKey },
    });
  } catch (e) {
    return failed(e);
  }
}

export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const key = await postThisKey();
  if (!key) return hidden();
  const big = bodyTooBig(req, BODY_MAX);
  if (big) return big;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { kind?: unknown; ref?: unknown; caption?: unknown; channels?: unknown };
  if (!isPostKind(b.kind) || typeof b.ref !== 'string') return fail('Unknown kind');
  const caption = typeof b.caption === 'string' ? b.caption.replace(/\r\n?/g, '\n').trim() : '';
  if (caption.length > CAPTION_MAX) return fail(`A caption can be at most ${CAPTION_MAX} characters.`);
  const picked = Array.isArray(b.channels) ? [...new Set(b.channels.filter((c): c is string => typeof c === 'string'))].slice(0, 20) : [];
  if (!picked.length) return fail('Choose at least one channel.');

  const db = getD1();
  const target = await postTarget(db, b.kind, b.ref);
  if (!target) return fail('Only something on the site now can be posted: publish or show it first.', 409);
  const rate = await checkRateLimit(db, 'postThis', 'site');
  if (!rate.allowed) return tooManyRequests(rate.retryAfterSec);

  try {
    // The channels the workspace has now: only those, and only ones this button can post to.
    const known = new Map((await listChannels(key)).map((c) => [c.id, c]));
    const channels = picked.map((id) => known.get(id)).filter((c): c is Channel => !!c && c.supported);
    if (channels.length !== picked.length) return fail('One of those channels is not connected in haSHtag any more. Open “Post this” again.', 409);
    let image: Uploaded | null = null;
    let photo: 'attached' | 'none' | 'too_big' | 'unprocessed' = 'none';
    if (target.photoKey) {
      const fitted = await postPhoto(getR2Bucket(), target.photoKey, imagesBinding());
      if (fitted.ok) {
        image = await uploadPhoto(key, fitted);
        photo = 'attached';
      } else photo = fitted.why;
    }
    const posts = channels.map((channel) => ({ channel, content: [caption, postLink(target.url, channel.network, target.campaign)].filter(Boolean).join('\n\n') }));
    const drafts = await createDraft(key, posts, image);
    return ok({ drafts, photo });
  } catch (e) {
    return failed(e);
  }
}
