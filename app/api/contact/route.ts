// POST /api/contact  body: { name, email, message, website? }
// A drop store's own contact form (lib/storefront.ts, app/contact): the message is kept where copied-in ones are
// (lib/contacts.ts, Admin → Contacts) and emailed to the shop with Reply-To set to the sender. Every other site uses
// the shared contact service (components/ContactEmbed.tsx) and has no such route: 404. `website` is a field people
// never see: a form that fills it in is a bot, and gets the same answer with nothing stored.
import { NextResponse } from 'next/server';
import { readCapped } from '@/lib/body-size';
import { CONTACT_LIMITS } from '@/lib/contact-limits';
import { readCopy, saveCopy } from '@/lib/contacts';
import { getD1 } from '@/lib/db';
import { sendContactMessageAlert } from '@/lib/email/send';
import { mailboxKey } from '@/lib/norm-email';
import { isOpenPreview } from '@/lib/preview';
import { checkRateLimit, limitByIp, returnRateLimitHit, tooManyRequests } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/same-origin';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';
import { hashToken } from '@/lib/token-hash';
import type { ApiResponse } from '@/lib/types';

// Room for the longest message once it is JSON (an escaped character can take six bytes).
const MAX_BODY = 32 * 1024;

const no = (error: string, status: number) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });
const sent = () => NextResponse.json<ApiResponse<{ sent: true }>>({ success: true, data: { sent: true } }, { status: 201 });

export async function POST(req: Request) {
  if (!isDropStore(site())) return no('Not found', 404);
  if (!isSameOrigin(req)) return no('Forbidden', 403);
  // A message left on a preview would outlive it, and nobody is reading it yet.
  if (isOpenPreview() || site().showcase) return no('This is a preview: messages start working when the site launches.', 409);
  const limited = await limitByIp(req, 'contact');
  if (limited) return limited;

  const raw = await readCapped(req, MAX_BODY);
  if (!raw.ok) return raw.why === 'too_big' ? no('That message is too long.', 413) : no('We couldn’t read that. Please try again.', 400);
  let body: Record<string, unknown>;
  try {
    body = (JSON.parse(raw.text) ?? {}) as Record<string, unknown>;
  } catch {
    return no('Invalid JSON body', 400);
  }
  if (typeof body.website === 'string' && body.website.trim()) return sent();

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const message = typeof body.message === 'string' ? body.message.replace(/\r\n?/g, '\n').trim() : '';
  if (!name) return no('Name is required', 400);
  if (name.length > CONTACT_LIMITS.name) return no(`Name can be at most ${CONTACT_LIMITS.name} characters`, 400);
  if (!message) return no('Message is required', 400);
  if (message.length > CONTACT_LIMITS.message) return no(`Message can be at most ${CONTACT_LIMITS.message} characters`, 400);
  // The same second check a copied-in message gets; with name and message settled above, only the address can fail it.
  const msg = readCopy({ id: crypto.randomUUID(), name, email, message, page: '/contact' });
  if (!msg) return no('A valid email is required', 400);

  const db = getD1();
  // One message per mailbox every few minutes. The counter holds a hash, not the address. Counted before the message is
  // kept, so two sent at once can't both pass, and given back if it can't be kept: the sender is asked to try again.
  const sender = await hashToken(mailboxKey(msg.email));
  const mailbox = await checkRateLimit(db, 'contactMailbox', sender);
  if (!mailbox.allowed) return tooManyRequests(mailbox.retryAfterSec);

  try {
    await saveCopy(db, msg);
  } catch (err) {
    console.error('[contact] message not stored', err instanceof Error ? err.name : 'error');
    await returnRateLimitHit(db, 'contactMailbox', sender);
    return no('We couldn’t send your message right now. Please try again later.', 500);
  }
  // Stored first: a failed email never loses the message, and the sender isn't asked to send it twice.
  try {
    await sendContactMessageAlert({ name: msg.name, email: msg.email, message: msg.message });
  } catch (err) {
    console.error('[contact] owner not emailed', err instanceof Error ? err.name : 'error');
  }
  return sent();
}
