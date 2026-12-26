// POST /api/contact/copy: the shared contact service (lhd-contact, contact.lefthanddev.com) sends a
// copy of each contact-form message here, server to server, after it has emailed the owner. It lands
// in Admin → Contacts (lib/contacts.ts). Off unless the Worker has CONTACT_COPY_SECRET (32+ characters,
// `wrangler secret put CONTACT_COPY_SECRET`); the service sends the same value in x-lhd-contact-copy.
// Only messages for this site's own form (lib/sites.ts contactForm) are kept. A new one may get the client's auto-reply.
import { NextResponse } from 'next/server';
import { constantTimeEqual } from '@/lib/auth/hex';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { readCopy, saveCopy } from '@/lib/contacts';
import { contactCopySecret, maybeAutoReply } from '@/lib/form-autoreply';
import { sendFormAutoReply } from '@/lib/email/send';

// Route files may only export handlers, so the header name lives here unexported.
const COPY_SECRET_HEADER = 'x-lhd-contact-copy';
const MAX_BODY = 16 * 1024;

const answer = (status: number, body: object) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  const secret = contactCopySecret();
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
  const db = getD1();
  const stored = await saveCopy(db, msg);
  // The client's "we have your message" note, if switched on (lib/form-autoreply.ts): only for a new message (a retried
  // copy is not new), only to the address on it, within its limits. It never fails the copy.
  if (stored) await maybeAutoReply(db, msg.email, sendFormAutoReply);
  return answer(200, { ok: true, stored });
}
