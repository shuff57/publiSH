import { NextResponse } from 'next/server';
import type { Session } from 'next-auth';
import { auth } from './config';
import { PLATFORM_OWNER_ID } from './handoff';
import type { ApiResponse } from '@/lib/types';

/**
 * Returns either an unauthorized NextResponse (caller should `return` it) or the
 * authenticated admin session. Use at the top of every admin API route.
 *
 * Previous code only checked `if (!session)` which let any logged-in customer
 * (e.g. a self-registered Google account) hit admin endpoints. This guard fixes
 * that by additionally requiring `session.user.role === 'admin'`.
 */
export async function requireAdmin(): Promise<
  { ok: true; session: Session } | { ok: false; res: NextResponse }
> {
  const session = await auth();
  if (!session || session.user?.role !== 'admin') {
    return {
      ok: false,
      res: NextResponse.json<ApiResponse<never>>(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      ),
    };
  }
  return { ok: true, session };
}

/**
 * The publiSH platform owner, signed in to this site through the owner pass (lib/auth/handoff.ts: admin id 0, made
 * only for a member of the owner group, app/api/auth/handoff). A site's own admins have admin_users ids from 1 up.
 * Compared as the exact string '0': an emptied token's id is '', and Number('') is 0 too.
 */
export function isPlatformOwnerSession(session: Session | null | undefined): boolean {
  return session?.user?.role === 'admin' && session.user.id === String(PLATFORM_OWNER_ID);
}

/** requireAdmin, and then the platform owner only (403 for a site's own admins). */
export async function requirePlatformOwner(): Promise<
  { ok: true; session: Session } | { ok: false; res: NextResponse }
> {
  const guard = await requireAdmin();
  if (!guard.ok) return guard;
  if (!isPlatformOwnerSession(guard.session)) {
    return {
      ok: false,
      res: NextResponse.json<ApiResponse<never>>({ success: false, error: 'Only publiSH can change this.' }, { status: 403 }),
    };
  }
  return guard;
}
