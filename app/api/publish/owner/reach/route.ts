import { resolveSiteKey } from '@/lib/sites';
import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { boardRows, reachability } from '@/lib/publish-owner-sites';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// The board's "Check again" beside a card's "Couldn't check" (components/owner/ReachStatus.tsx): form POST { site }.
// Owner only. Asks that one site again, the same cheap look the board takes on every load (lib/publish-owner-sites.ts
// reachability). The address is the board's own row for the key, never one sent by the page. Asked with
// `accept: application/json` (the button's script) it answers { reach, checkedAt }; a plain form post (no script)
// goes back to the card, where the board's reload asks every site again.
const back = (origin: string, hash = '') => new Response(null, { status: 303, headers: { location: `${origin}/admin${hash}`, 'cache-control': 'no-store' } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const wantsJson = (req.headers.get('accept') ?? '').includes('application/json');
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return wantsJson ? json({ error: 'signed_out' }, 401) : back(origin, '?error=signed_out');
  const form = await req.formData().catch(() => null);
  const key = resolveSiteKey(String(form?.get('site') ?? ''));
  // The card's address is the first row for its key (the live one when it has one), as the board builds its cards.
  const row = (await boardRows(getD1())).find((r) => r.key === key);
  if (!row) return wantsJson ? json({ error: 'unknown_site' }, 404) : back(origin);
  if (!wantsJson) return back(origin, `#site-${encodeURIComponent(key)}`);
  const [reach] = await reachability([row], fetch, siteContactScope(publishLoginEnv()));
  return json({ reach, checkedAt: new Date().toISOString() });
}
