import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { approveMaker, hideMaker } from '@/lib/market';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// The Makers tab's Approve and Hide (publiSH's /admin/makers, lib/market.ts): form POST { id, action }. Needs the
// owner session. Approve lists a maker on the directory; Hide takes it off at once and keeps it off whatever its site
// says later, until it is approved again.
const back = (origin: string, query: string, id?: number) =>
  new Response(null, { status: 303, headers: { location: `${origin}/admin/makers?${query}${id ? `#maker-${id}` : ''}`, 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return new Response(null, { status: 303, headers: { location: `${origin}/admin?error=signed_out` } });
  if (siteContactScope(publishLoginEnv()).active) return back(origin, 'error=failed');
  const form = await req.formData().catch(() => null);
  const action = String(form?.get('action') ?? '');
  const id = Number(form?.get('id') ?? '');
  if (!form || (action !== 'approve' && action !== 'hide') || !Number.isSafeInteger(id) || id < 1) return back(origin, 'error=failed');
  const db = getD1();
  const done = action === 'approve' ? await approveMaker(db, id) : await hideMaker(db, id);
  return done ? back(origin, `did=${action}&id=${id}`, id) : back(origin, 'error=failed');
}
