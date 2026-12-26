import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { blockMaker, ownerDeletePost, restorePost, unblockMaker } from '@/lib/collab';
import { collabBucket } from '@/lib/collab-wiring';
import { dropCollabPhoto } from '@/lib/collab-photo';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// The Collab tab's actions (publiSH's /admin/collab, lib/collab.ts): form POST { action, id }. Needs the owner
// session and a same-origin request. Restore shows a reported post again; Delete removes it with its photo; Block
// hides every post of that maker and stops them using the board (their directory listing stays); Unblock undoes it.
const ACTIONS = ['restore', 'delete', 'block', 'unblock'] as const;
type Action = (typeof ACTIONS)[number];

const back = (origin: string, query: string) => new Response(null, { status: 303, headers: { location: `${origin}/admin/collab?${query}`, 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return new Response(null, { status: 303, headers: { location: `${origin}/admin?error=signed_out` } });
  if (siteContactScope(publishLoginEnv()).active) return back(origin, 'error=failed');
  const form = await req.formData().catch(() => null);
  const action = String(form?.get('action') ?? '') as Action;
  const id = Number(form?.get('id') ?? '');
  if (!form || !ACTIONS.includes(action) || !Number.isSafeInteger(id) || id < 1) return back(origin, 'error=failed');
  const db = getD1();
  let done = false;
  if (action === 'restore') done = await restorePost(db, id);
  else if (action === 'delete') {
    const gone = await ownerDeletePost(db, id);
    if (gone) await dropCollabPhoto(collabBucket(), gone.photo);
    done = !!gone;
  } else if (action === 'block') done = await blockMaker(db, id);
  else done = await unblockMaker(db, id);
  return done ? back(origin, `did=${action}`) : back(origin, 'error=failed');
}
