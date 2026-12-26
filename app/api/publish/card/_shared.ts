// Shared by the free card's routes (lib/market-cards.ts): publiSH's Worker only, same-origin POSTs, the session.
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { sameOrigin } from '@/lib/publish-owner';
import { sessionEmail } from '@/lib/market-cards';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

export const see = (origin: string, path: string, setCookie?: string) =>
  new Response(null, { status: 303, headers: { location: `${origin}${path}`, 'cache-control': 'no-store', ...(setCookie ? { 'set-cookie': setCookie } : {}) } });

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** null: go on. Otherwise the answer to send: not publiSH (404) or another site's form (403). */
export function refuse(req: Request): Response | null {
  if (!site().showcase || siteContactScope(publishLoginEnv()).active) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  return null;
}

/** The signed-in card maker's address, or null. */
export async function signedIn(req: Request): Promise<string | null> {
  return sessionEmail(getD1(), req.headers.get('cookie'));
}
