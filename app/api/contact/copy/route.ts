// POST /api/contact/copy: the shared contact service (lhd-contact, contact.lefthanddev.com) sends a
// copy of each contact-form message here, server to server, after it has emailed the owner. It lands
// in Admin → Contacts (lib/contacts.ts). Off unless the Worker has CONTACT_COPY_SECRET (32+ characters,
// `wrangler secret put CONTACT_COPY_SECRET`); the service sends the same value in x-lhd-contact-copy.
// Only messages for this site's own form (lib/sites.ts contactForm) are kept.
import { NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { constantTimeEqual } from '@/lib/auth/hex';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { readCopy, saveCopy } from '@/lib/contacts';

// Route files may only export handlers, so the header name lives here unexported.
const COPY_SECRET_HEADER = 'x-lhd-contact-copy';
const MAX_BODY = 16 * 1024;

function copySecret(): string | null {
  let cf: { CONTACT_COPY_SECRET?: string } = {};
  try {
    cf = getCloudflareContext().env as typeof cf;
  } catch {}
  const s = cf?.CONTACT_COPY_SECRET || process.env.CONTACT_COPY_SECRET || '';
  return s.length >= 32 ? s : null;
}

const answer = (status: number, body: object) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  const secret = copySecret();
  const sent = req.headers.get(COPY_SECRET_HEADER) ?? '';
  // Without the secret the route doesn't exist, as far as anyone else can tell.
  if (!secret || !constantTimeEqual(sent, secret)) return answer(404, { ok: false });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return answer(413, { ok: false, error: 'too large' });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return answer(400, { ok: false, error: 'not json' });
  }
  const form = site().contactForm;
  if (!form || (body as { site?: unknown })?.site !== form) return answer(400, { ok: false, error: 'wrong site' });
  const msg = readCopy(body);
  if (!msg) return answer(422, { ok: false, error: 'invalid' });
  const stored = await saveCopy(getD1(), msg);
  return answer(200, { ok: true, stored });
}
