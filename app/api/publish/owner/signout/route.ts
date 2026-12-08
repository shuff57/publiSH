import { clearOwnerCookie, sameOrigin } from '@/lib/publish-owner';
import { site } from '@/lib/site';

// Sign out of publiSH's own /admin (showcase Worker only): drops the owner session cookie. The
// LeftHandDev session stays, as with every LeftHandDev app; hosted sites keep their own sessions.
export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const headers = new Headers({ location: `${new URL(req.url).origin}/admin?signed_out=1`, 'cache-control': 'no-store' });
  headers.append('set-cookie', clearOwnerCookie());
  return new Response(null, { status: 303, headers });
}
