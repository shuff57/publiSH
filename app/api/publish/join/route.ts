import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { inviteState, submitRequest, INVITE_PROBLEM } from '@/lib/join';
import { limitByIp } from '@/lib/rate-limit';
import { sameOrigin } from '@/lib/publish-owner';
import { site } from '@/lib/site';
import { sendJoinRequestAlert } from '@/lib/email/send';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// POST /api/publish/join  (publiSH's own site only: the invite-only intake, app/join)
//   { code, check: true }                 -> { state: 'ok' | 'used' | 'expired' | 'unknown' }
//   { code, answers: { name, email, kind, offer, tone, city, hours, ownsDomain, domain }, website? }
// The invite code arrives in the body: it lives in the link's #fragment, which no server or analytics
// ever sees (app/join strips it from the address bar too). Every call counts against a per-visitor limit.
// `website` is a field people never see: a form that fills it in is a bot, and gets the same answer with
// nothing stored. Nothing here is cached.
const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase || siteContactScope(publishLoginEnv()).active) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return json({ success: false, error: 'Not allowed' }, 403);
  const limited = await limitByIp(req, 'join');
  if (limited) return limited;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ success: false, error: 'Invalid JSON body' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ success: false, error: 'Invalid JSON body' }, 400);
  if (typeof body.website === 'string' && body.website.trim()) return json({ success: true, data: { received: true } }, 201);

  const db = getD1();
  if (body.check === true) return json({ success: true, data: { state: await inviteState(db, body.code) } });

  const result = await submitRequest(db, body.code, body.answers);
  if (!result.ok) return json({ success: false, error: result.reason === 'invite' ? INVITE_PROBLEM : result.error }, result.reason === 'invite' ? 409 : 400);
  // Tell the owner, by name and kind only. The person's answer never depends on it: a failed email is logged.
  const a = result.answers;
  await sendJoinRequestAlert({ name: a.name, kind: a.kind }).catch((err) => console.error('[join] owner email failed', err instanceof Error ? err.name : 'error'));
  return json({ success: true, data: { received: true } }, 201);
}
