import { sameOrigin } from '@/lib/publish-owner';
import { bodyTooBig } from '@/lib/body-size';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { boardIdentity, collabBucket } from '@/lib/collab-wiring';
import { boardAccess, canPost, createPost, deletePost, editPost, readPostForm, reportPost, setPostOpen, type BoardMaker } from '@/lib/collab';
import { sendReply } from '@/lib/collab-relay';
import { sendCollabReportAlert } from '@/lib/email/send';
import { checkPhoto, dropCollabPhoto, keepCollabPhoto } from '@/lib/collab-photo';
import { MAX_SIZE_BYTES } from '@/lib/r2';

// Everything a maker does on the collab board (lib/collab.ts): plain form POSTs { action, id?, ... }, answered with a
// redirect back to the board or the post. Same-origin only, and only for a signed-in approved maker who isn't
// blocked (read fresh on every request). Anyone else is sent to the board, which shows them the sign-in prompt.
const BOARD = '/makers/collab';
const postPath = (id: number) => `${BOARD}/p/${id}`;

const go = (origin: string, path: string, query: string) =>
  new Response(null, { status: 303, headers: { location: `${origin}${path}${query ? `?${query}` : ''}`, 'cache-control': 'no-store' } });

type Photo = { ok: true; key: string | null } | { ok: false; error: string } | null;

/** The form's photo, stored once it passes the checks: null when none was sent. */
async function takePhoto(form: FormData, maker: BoardMaker): Promise<Photo> {
  const file = form.get('photo');
  if (!(file instanceof File) || file.size === 0) return null;
  const bucket = collabBucket();
  if (!bucket) return { ok: false, error: 'photo_off' };
  const checked = await checkPhoto(file);
  if (!checked.ok) return { ok: false, error: checked.why === 'too_big' ? 'photo_big' : 'photo_type' };
  return { ok: true, key: await keepCollabPhoto(bucket, maker.id, checked) };
}

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  // A post with its one photo and its words, never more.
  const big = bodyTooBig(req, MAX_SIZE_BYTES + 64 * 1024);
  if (big) return big;
  const db = getD1();
  const access = await boardAccess(db, await boardIdentity(db, req.headers.get('cookie')));
  if (access.state !== 'in') return go(origin, BOARD, '');
  const me = access.maker;
  const form = await req.formData().catch(() => null);
  if (!form) return go(origin, BOARD, 'error=failed');
  const action = String(form.get('action') ?? '');
  const id = Number(form.get('id') ?? '');
  const hasId = Number.isSafeInteger(id) && id > 0;

  if (action === 'post') {
    const read = readPostForm(form);
    if (!read.ok) return go(origin, BOARD, `error=${read.error}#new`);
    // The day's limit before anything is stored.
    if (!(await canPost(db, me))) return go(origin, BOARD, 'error=rate#new');
    const photo = await takePhoto(form, me);
    if (photo && !photo.ok) return go(origin, BOARD, `error=${photo.error}#new`);
    const made = await createPost(db, me, read.fields, photo?.key ?? null);
    if (!made.ok) {
      await dropCollabPhoto(collabBucket(), photo?.key);
      return go(origin, BOARD, 'error=rate#new');
    }
    return go(origin, postPath(made.id), 'did=posted');
  }

  if (!hasId) return go(origin, BOARD, 'error=failed');

  if (action === 'edit') {
    const read = readPostForm(form);
    if (!read.ok) return go(origin, postPath(id), `error=${read.error}#edit`);
    const photo = await takePhoto(form, me);
    if (photo && !photo.ok) return go(origin, postPath(id), `error=${photo.error}#edit`);
    const change = photo ? { key: photo.key } : form.get('remove_photo') === 'on' ? { key: null } : undefined;
    const done = await editPost(db, me, id, read.fields, change);
    if (!done) {
      await dropCollabPhoto(collabBucket(), photo?.key);
      return go(origin, BOARD, 'error=gone');
    }
    await dropCollabPhoto(collabBucket(), done.oldPhoto);
    return go(origin, postPath(id), 'did=saved');
  }
  if (action === 'close' || action === 'reopen') {
    return (await setPostOpen(db, me, id, action === 'reopen')) ? go(origin, postPath(id), `did=${action === 'close' ? 'closed' : 'reopened'}`) : go(origin, BOARD, 'error=gone');
  }
  if (action === 'delete') {
    const gone = await deletePost(db, me, id);
    if (!gone) return go(origin, BOARD, 'error=gone');
    await dropCollabPhoto(collabBucket(), gone.photo);
    return go(origin, BOARD, 'did=deleted');
  }
  if (action === 'report') {
    const r = await reportPost(db, me, id);
    if (r === 'ok') {
      // The owner hears of each new report (no names, no post text); a failed email never undoes the report.
      await sendCollabReportAlert().catch((err) => console.error('[collab] report alert failed', err instanceof Error ? err.name : 'error'));
      return go(origin, BOARD, 'did=reported');
    }
    if (r === 'already') return go(origin, BOARD, 'did=already');
    if (r === 'rate') return go(origin, postPath(id), 'error=rate_report');
    return r === 'own' ? go(origin, postPath(id), 'error=own') : go(origin, BOARD, 'error=gone');
  }
  if (action === 'reply') {
    const r = await sendReply(db, me, id, String(form.get('message') ?? ''), origin);
    if (r === 'sent') return go(origin, postPath(id), 'did=sent');
    return go(origin, r === 'gone' ? BOARD : postPath(id), `error=${r}${r === 'gone' ? '' : '#reply'}`);
  }
  return go(origin, BOARD, 'error=failed');
}
