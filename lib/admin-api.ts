// Shared plumbing for the 4U3D admin JSON routes: admin session, same-origin check,
// JSON body, numeric id param, and the { success, data | error } response shape.
import { NextResponse } from 'next/server';
import { requireAdmin, requirePlatformOwner } from './auth/guards';
import { isSessionOrigin } from './same-origin';
import type { ApiResponse } from './types';

export function fail(error: string, status = 400) {
  return NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });
}

export function ok<T>(data: T) {
  return NextResponse.json<ApiResponse<T>>({ success: true, data });
}

/** Admin + same-origin gate for state-changing requests. Returns a response to send on failure. */
export async function guardWrite(req: Request): Promise<NextResponse | null> {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  if (!isSessionOrigin(req)) return fail('Forbidden', 403);
  return null;
}

/** guardWrite for the platform owner only (lib/auth/guards.ts requirePlatformOwner): a site's own admins get 403. */
export async function guardOwnerWrite(req: Request): Promise<NextResponse | null> {
  const guard = await requirePlatformOwner();
  if (!guard.ok) return guard.res;
  if (!isSessionOrigin(req)) return fail('Forbidden', 403);
  return null;
}

export async function readJson(req: Request): Promise<{ ok: true; body: unknown } | { ok: false; res: NextResponse }> {
  try {
    return { ok: true, body: await req.json() };
  } catch {
    return { ok: false, res: fail('Invalid JSON') };
  }
}

export async function idParam(params: Promise<{ id: string }>): Promise<number | null> {
  const n = Number((await params).id);
  return Number.isInteger(n) && n > 0 ? n : null;
}
