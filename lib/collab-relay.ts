// "Reply to this idea" on the collab board (lib/collab.ts): a private email relay, not a chat. publiSH emails the
// poster through Cloudflare Email Sending (lib/email/transport.ts) with the replier's maker name, shop link and
// message, and Reply-To set to the replier's own address, so the poster writes back to them directly. The poster's
// address is never shown to the replier, and the message is not kept (only who replied to which post, and when).
//
// Header safety: the only header values built from what people typed are the subject (the post's title) and the
// Reply-To. Every value is cut to one line, and the Reply-To is the replier's address as publiSH holds it (never a
// form field), checked to be exactly one plain address.
import { escapeHtml } from './email/templates/_layout';
import { CONTROL_CHARS, LIMITS, claimReply, makerAddress, oneLine, plainLines, releaseReply, replyLimit, viewPost, type BoardMaker, type ReplyLimit } from './collab';
import { makerPath } from './market-crafts';
import { sendEmail, type SendEmailInput } from './email/transport';

type Db = D1Database;

/** One plain address and nothing else (no name part, no second address, no line breaks), or null. */
export function safeAddress(raw: string): string | null {
  // Any control character anywhere (C0 or C1, a trailing line break too) refuses the whole value; only plain spaces are trimmed.
  if (CONTROL_CHARS.test(raw)) return null;
  const s = raw.replace(/^ +| +$/g, '');
  if (s.length > 254 || /[\s,;<>"'()\\[\]]/.test(s)) return null;
  return /^[^@]+@[^@]+\.[^@]+$/.test(s) ? s : null;
}

/** The message as sent: plain text, line breaks kept, capped. */
export const cleanMessage = (s: string) => plainLines(s).slice(0, LIMITS.reply);

export interface ReplyEmailParts {
  origin: string;
  postId: number;
  postTitle: string;
  posterEmail: string;
  replier: { name: string; slug: string; shopUrl: string; email: string };
  message: string;
}

/** The email the poster gets. Every value that reaches a header is one line; the HTML part is escaped. */
export function replyEmail(p: ReplyEmailParts): SendEmailInput | null {
  const to = safeAddress(p.posterEmail);
  const replyTo = safeAddress(p.replier.email);
  if (!to || !replyTo) return null;
  const name = oneLine(p.replier.name).slice(0, 80) || 'A maker';
  const title = oneLine(p.postTitle).slice(0, LIMITS.title);
  const shop = /^https:\/\//.test(p.replier.shopUrl) ? oneLine(p.replier.shopUrl) : '';
  const page = `${p.origin}${makerPath(p.replier.slug)}`;
  const post = `${p.origin}/makers/collab/p/${p.postId}`;
  const message = cleanMessage(p.message);
  const subject = oneLine(`${name} answered your idea: ${title}`).slice(0, 160);
  const text = [
    `${name} answered your idea “${title}” on the publiSH makers board.`,
    '',
    message,
    '',
    shop ? `Their shop: ${shop}` : '',
    `Their page on the makers market: ${page}`,
    '',
    `Reply to this email to write back to ${name}. It goes straight to them, not through publiSH.`,
    '',
    `Your post: ${post}`,
    'You can close or delete it there. publiSH sent this because you posted on the makers board.',
  ]
    .filter((l, i, all) => l !== '' || all[i - 1] !== '')
    .join('\n');
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;line-height:1.55;color:#1d1b18;max-width:560px">
<p><strong>${escapeHtml(name)}</strong> answered your idea “${escapeHtml(title)}” on the publiSH makers board.</p>
<blockquote style="margin:1em 0;padding:.75em 1em;border-left:3px solid #c9b79c;background:#f7f3ec;white-space:pre-wrap">${escapeHtml(message)}</blockquote>
${shop ? `<p>Their shop: <a href="${escapeHtml(shop)}">${escapeHtml(shop.replace(/^https:\/\//, ''))}</a></p>` : ''}
<p>Their page on the makers market: <a href="${escapeHtml(page)}">${escapeHtml(page.replace(/^https:\/\//, ''))}</a></p>
<p>Reply to this email to write back to ${escapeHtml(name)}. It goes straight to them, not through publiSH.</p>
<p style="color:#6b645b;font-size:.9em">Your post: <a href="${escapeHtml(post)}">${escapeHtml(title)}</a>. You can close or delete it there. publiSH sent this because you posted on the makers board.</p>
</body></html>`;
  return { to, subject, text, html, kind: 'collab_reply', replyTo };
}

/**
 * 'failed': nothing went out, and the reply's place was given back. 'unsure': the send was attempted and reported a
 * failure, so the email may have gone anyway; its place is kept, so a retry can't send it twice.
 */
export type ReplyResult = 'sent' | 'empty' | 'gone' | 'closed' | 'own' | 'no_address' | 'failed' | 'unsure' | ReplyLimit;

/**
 * Sends one reply. The replier is the signed-in, approved maker (lib/collab.ts boardAccess); the post must be one
 * they can see, open, and not their own. Its place in the log (who, which post, when) is claimed before the email
 * goes, atomically against every limit (lib/collab.ts claimReply). It is given back only when the email failed before
 * anything was sent (attempted: false). Once the send was attempted, a reported failure may still have gone out (a
 * timeout after the provider took it), so the place is kept and the replier is told it may not have gone through.
 */
export async function sendReply(
  db: Db,
  replier: BoardMaker,
  postId: number,
  message: string,
  origin: string,
  now = new Date(),
  send: (m: SendEmailInput) => Promise<{ success: boolean; attempted?: boolean }> = sendEmail
): Promise<ReplyResult> {
  const text = cleanMessage(message);
  if (!text) return 'empty';
  const post = await viewPost(db, replier, postId);
  // Hidden by a report shows only to its poster, so a reply to it is "gone" like any post the replier can't see.
  if (!post || post.reportedAt) return 'gone';
  if (post.makerId === replier.id) return 'own';
  if (post.status !== 'open') return 'closed';
  const poster = await db.prepare('SELECT id, kind, site_key FROM makers WHERE id = ?').bind(post.makerId).first<{ id: number; kind: string; site_key: string | null }>();
  const posterEmail = poster ? await makerAddress(db, { id: Number(poster.id), kind: poster.kind, siteKey: poster.site_key }) : null;
  if (!posterEmail) return 'no_address';
  const mail = replyEmail({ origin, postId: post.id, postTitle: post.title, posterEmail, replier: { name: replier.name, slug: replier.slug, shopUrl: replier.shopUrl, email: replier.email }, message: text });
  if (!mail) return 'no_address';
  const claim = await claimReply(db, replier.id, post.id, now);
  // No room: which limit, for the message (a count can only have grown since, so this names one).
  if (claim === null) return (await replyLimit(db, replier.id, post.id, now)) ?? 'rate_maker';
  let res: { success: boolean; attempted?: boolean };
  try {
    res = await send(mail);
  } catch {
    // A send that threw may have reached the provider: kept, like any attempted send.
    res = { success: false, attempted: true };
  }
  if (res.success) return 'sent';
  // Only a failure known to come before the send gives the place back; anything else might have gone out.
  if (res.attempted === false) {
    await releaseReply(db, claim);
    return 'failed';
  }
  return 'unsure';
}
