import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { createInvite, decideRequest } from '@/lib/join';
import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { site } from '@/lib/site';

// The owner's side of the invite-only intake (publiSH's /admin, showcase Worker only). JSON in, JSON out;
// nothing goes into an address, so an invite link is only ever in this response and on the page that asked
// for it. Needs the owner session (lib/publish-owner.ts).
//   { action: 'invite', note? }                  -> { link, expiresAt }
//   { action: 'approve', id, template }          -> { siteKey }
//   { action: 'decline' | 'built', id }          -> {}
const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return json({ ok: false, error: 'Not allowed' }, 403);
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return json({ ok: false, error: 'Signed out. Sign in again.' }, 401);
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'Invalid JSON body' }, 400);
  }
  const db = getD1();
  if (body.action === 'invite') {
    const { code, expiresAt } = await createInvite(db, typeof body.note === 'string' ? body.note : '');
    return json({ ok: true, link: `${new URL(req.url).origin}/join#${code}`, expiresAt });
  }
  const id = typeof body.id === 'number' && Number.isInteger(body.id) ? body.id : NaN;
  if (!Number.isFinite(id)) return json({ ok: false, error: 'No such request.' }, 400);
  if (body.action === 'approve' || body.action === 'decline' || body.action === 'built') {
    const r = await decideRequest(db, id, body.action, { template: typeof body.template === 'string' ? body.template : undefined });
    return r.ok ? json({ ok: true, ...(r.siteKey ? { siteKey: r.siteKey } : {}) }) : json({ ok: false, error: r.error }, 409);
  }
  return json({ ok: false, error: 'Unknown action.' }, 400);
}
