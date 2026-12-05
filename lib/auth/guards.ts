import { NextResponse } from 'next/server';
import type { Session } from 'next-auth';
import { auth } from './config';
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
