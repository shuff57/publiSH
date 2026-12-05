import { type NextRequest } from 'next/server';
import { handlers } from '@/lib/auth/config';
import { limitByIp } from '@/lib/rate-limit';

export const { GET } = handlers;

// Sessions created before AUTH_COOKIE_DOMAIN was introduced (deploy of
// 2026-06-09) carry a HOST-ONLY `__Secure-authjs.session-token`. After the
// change, NextAuth sets a same-named cookie scoped to Domain=.example.com.
// Both can coexist, and NextAuth's own sign-out clear carries the domain
// attribute — so it can't match the host-only orphan, leaving those users
// unable to log out (and new sign-ins shadowed by the stale cookie). On every
// sign-out, append a Domain-less expiry to evict the orphan. No-op for users
// who never had one. Gated on the same env var that scopes the cookie.
export async function POST(request: NextRequest): Promise<Response> {
  // Credential guesses are throttled per attempt inside authorize() (lib/auth/login-limit.ts);
  // everything else under /api/auth (sign-out, provider start, callbacks) shares a coarse per-IP cap.
  if (!new URL(request.url).pathname.includes('/callback/credentials')) {
    const limited = await limitByIp(request, 'authRoutes', 'plain');
    if (limited) return limited;
  }
  const res = await handlers.POST(request);
  if (process.env.AUTH_COOKIE_DOMAIN && new URL(request.url).pathname.endsWith('/signout')) {
    res.headers.append(
      'Set-Cookie',
      '__Secure-authjs.session-token=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0'
    );
  }
  return res;
}
