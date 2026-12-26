import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { HANDOFF_VISITOR_HEADER, adminByPassword, createHandoff, createPlatformOwnerHandoff, handoffSecret, hasHandoffSecret } from '@/lib/auth/handoff';
import { releaseLoginAttempt, reserveLoginAttempt } from '@/lib/auth/login-limit';
import { isLhdAuthEnabled, lhdAdminFor, lhdPlatformOwnerFor } from '@/lib/auth/lefthanddev';
import { PASSWORD_LOGIN_ENDED, passwordLoginAllowed } from '@/lib/auth/grace';
import { site, takesHandoff } from '@/lib/site';

// publiSH's one login page asks this site whether someone is one of its admins (lib/auth/handoff.ts).
// Only publiSH can ask: without the shared secret this is a 404, as it is on a site without
// `publishLogin`. Never logs the request body.
//
//   POST { lhd: { email, groups } }  publiSH verified the person's LeftHandDev id token (signature, issuer,
//                                    audience, expiry, nonce, email_verified) before asking, and sends only
//                                    the email and groups from it. The site applies its OWN gate, the same as
//                                    its /login: the site's admin group in `groups` AND the email on its
//                                    admin_users list. Never an admin made, never a customer: a pass is for admins.
//                                   Also accepted: a member of the platform-owner group (default `publish-owner`,
//                                   lib/auth/lefthanddev.ts), with NO admin_users row; their pass carries admin_id 0
//                                   and their email (lib/auth/handoff.ts, migration 0055).
//   POST { email, password }         the old password step. Only while the grace period lasts
//                                    (lib/auth/grace.ts), with the same sign-in throttle as /login, by the
//                                    visitor's address, trusted only from publiSH.
// Answer: { ok: true, path: '/login#handoff=<pass>', name } | { ok: false } (401: no match).
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

/**
 * GET: which ways this site can be signed in to, for publiSH's owner board (lib/sign-in-status.ts). The same gate as
 * POST: without `publishLogin` and the shared secret this is a 404, so an answer itself proves the handoff works.
 * Two booleans, nothing about anyone. Answer: { ok: true, signIn: { lhdOwn, password } }.
 */
export async function GET(req: Request) {
  const secret = handoffSecret();
  if (!takesHandoff() || !secret || !hasHandoffSecret(req, secret)) return json({ ok: false }, 404);
  return json({ ok: true, signIn: { lhdOwn: isLhdAuthEnabled(), password: passwordLoginAllowed() } });
}

export async function POST(req: Request) {
  const secret = handoffSecret();
  if (!takesHandoff() || !secret || !hasHandoffSecret(req, secret)) return json({ ok: false }, 404);
  let body: { email?: unknown; password?: unknown; lhd?: { email?: unknown; groups?: unknown } };
  try {
    body = await req.json();
  } catch {
    return json({ ok: false }, 400);
  }
  const db = getD1();

  if (body.lhd && typeof body.lhd === 'object') {
    const email = typeof body.lhd.email === 'string' ? body.lhd.email : '';
    const groups = Array.isArray(body.lhd.groups) ? body.lhd.groups.filter((g): g is string => typeof g === 'string') : [];
    if (!email || email.length > 254) return json({ ok: false }, 400);
    // email_verified is true because publiSH checked it in the id token; nothing from this body can say otherwise.
    const profile = { email, email_verified: true, groups };
    const admin = await lhdAdminFor(db, profile, { AUTH_LHD_ADMIN_GROUP: process.env.AUTH_LHD_ADMIN_GROUP, SITE: site().key }).catch(() => null);
    if (admin) {
      const token = await createHandoff(db, admin.id);
      return json({ ok: true, path: `/login#handoff=${token}`, name: site().name });
    }
    // The platform owner: a member of the one owner group opens every site's admin with no admin_users row.
    const owner = lhdPlatformOwnerFor(profile, { PUBLISH_OWNER_GROUP: process.env.PUBLISH_OWNER_GROUP });
    const ownerToken = owner ? await createPlatformOwnerHandoff(db, owner.email).catch(() => null) : null;
    if (!ownerToken) return json({ ok: false }, 401);
    return json({ ok: true, path: `/login#handoff=${ownerToken}`, name: site().name });
  }

  // The password step ends with the grace period (lib/auth/grace.ts).
  if (!passwordLoginAllowed()) return json({ ok: false, error: PASSWORD_LOGIN_ENDED }, 403);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password || password.length > 128) return json({ ok: false }, 400);
  // The throttle reads the visitor's address the way /login does (lib/rate-limit.ts clientIp).
  const visitor = req.headers.get(HANDOFF_VISITOR_HEADER)?.trim();
  const asVisitor = new Request(req.url, { headers: visitor ? { 'cf-connecting-ip': visitor } : {} });
  if (!(await reserveLoginAttempt(db, asVisitor, email))) return json({ ok: false, throttled: true }, 429);
  const admin = await adminByPassword(db, email, password).catch(() => null);
  if (!admin) return json({ ok: false }, 401);
  await releaseLoginAttempt(db, asVisitor, email);
  const token = await createHandoff(db, admin.id);
  return json({ ok: true, path: `/login#handoff=${token}`, name: site().name });
}
