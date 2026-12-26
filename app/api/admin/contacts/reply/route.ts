import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { getPerson, markRead, normEmail } from '@/lib/contacts';
import { REPLIES_A_DAY, REPLY_MAX, repliesToday, saveReply } from '@/lib/contact-replies';
import { contactReplyEmail } from '@/lib/email/templates/contact-reply';
import { sendContactReply } from '@/lib/email/send';
import { siteTimeZone } from '@/lib/site';
import { formatDay } from '@/lib/zoned-time';

// POST /api/admin/contacts/reply: { email, body } emails the owner's answer to someone who wrote, booked or ordered.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { email?: unknown; body?: unknown };
  const email = normEmail(String(b.email ?? ''));
  const body = typeof b.body === 'string' ? b.body.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim() : '';
  if (!body) return fail('Write your answer first.');
  if (body.length > REPLY_MAX) return fail(`That is too long. Keep it under ${REPLY_MAX.toLocaleString('en-US')} letters.`);
  const db = getD1();
  const detail = email ? await getPerson(db, email) : null;
  const p = detail?.person;
  // Not a mailing tool: only someone who got in touch first.
  if (!detail || !p || !(p.messages || p.bookings || p.orders)) return fail('You can only write to someone who wrote, booked or ordered first.', 404);
  if ((await repliesToday(db)) >= REPLIES_A_DAY) return fail('That is a lot of answers for one day. Try again tomorrow, or write from your own email.', 429);
  const last = detail.timeline.find((t) => t.kind === 'message');
  const sent = await sendContactReply({
    to: p.email,
    ...contactReplyEmail({ body, theirs: last ? { text: last.message, on: formatDay(last.at, siteTimeZone()) } : null }),
  });
  if (!sent.success)
    return fail(sent.attempted ? 'We are not sure your answer was sent. Wait a minute before you try again, or write from your own email.' : 'Your answer was not sent. Try again, or write from your own email.', 502);
  // The email has gone: a failure to keep a copy must not invite a second one.
  await saveReply(db, p.email, body).catch((err) => console.error('[contact-reply] sent but not kept', err instanceof Error ? err.name : 'error'));
  await markRead(db, p.email).catch(() => undefined);
  return ok({ email: p.email });
}
