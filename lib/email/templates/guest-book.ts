// Guest Book emails: the one review request a buyer gets after delivery, and the maker's "new review"
// alert. Relative imports only: the review request is sent from the Worker's daily cron.
import { wrapHtml, escapeHtml, type EmailContent, textFooter, EMAIL, button } from './_layout';
import { site } from '../../site';

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

/**
 * The order's one review email (lib/review-requests.ts), in the client's own words (lib/service-emails.ts: plain text,
 * no links), then what every review email carries: the review button, the site's Google review link (offered to every
 * buyer in the same words, whatever they think of the order) and "don't ask me again" (`stopUrl`). A service message
 * about their own order: no offers.
 */
export function reviewRequest(input: {
  firstName: string;
  orderId: number;
  reviewUrl: string;
  stopUrl: string;
  googleUrl?: string | null;
  words: { subject: string; heading: string; body: string };
}): EmailContent {
  const { firstName, orderId, reviewUrl, stopUrl, googleUrl, words } = input;
  const paras = words.body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const html = wrapHtml(
    `
    <h1 style="margin:0 0 14px 0;font-family:${EMAIL.serif};font-weight:400;font-size:28px;line-height:1.2;color:${EMAIL.ink};">${escapeHtml(words.heading)}</h1>
    ${firstName ? `<p style="margin:0 0 14px 0;">Hi ${escapeHtml(firstName)},</p>` : ''}
    ${paras.map((p) => `<p style="margin:0 0 14px 0;">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('\n    ')}
    <p style="margin:8px 0 26px 0;">${button(reviewUrl, 'Leave a review')}</p>
    ${googleUrl ? `<p style="margin:0 0 22px 0;">You can also review us on Google, where it helps other people find us: <a href="${escapeHtml(googleUrl)}" style="color:${EMAIL.ink};">review us on Google</a>.</p>` : ''}
    <p style="margin:0 0 8px 0;color:${EMAIL.muted};font-size:13px;">This is the only time we'll ask about order #${orderId}. The link works for 90 days after delivery, and you can change your review from it.</p>
    <p style="margin:0 0 8px 0;color:${EMAIL.muted};font-size:13px;">Rather not be asked for reviews again? <a href="${escapeHtml(stopUrl)}" style="color:${EMAIL.muted};">Don't ask me again</a>.</p>
    `,
    paras[0]?.slice(0, 120) ?? ''
  );
  const text = [
    words.heading,
    '',
    ...(firstName ? [`Hi ${firstName},`, ''] : []),
    ...paras.flatMap((p) => [p, '']),
    `Leave a review: ${reviewUrl}`,
    '',
    ...(googleUrl ? [`You can also review us on Google, where it helps other people find us: ${googleUrl}`, ''] : []),
    `This is the only time we'll ask about order #${orderId}. The link works for 90 days after delivery, and you can change your review from it.`,
    '',
    `Rather not be asked for reviews again? Don't ask me again: ${stopUrl}`,
    '',
    textFooter(),
  ].join('\n');
  return { subject: words.subject, html, text };
}

/**
 * One request for a review on Google (lib/review-links.ts): the day after a class (`what`: its name), or sent
 * from Admin → Contacts. The same words for everyone; it asks nothing first and offers nothing in return.
 */
/**
 * The Google review ask: the day after a class (`what` is the class) or "Send a review link" from Contacts. `stopUrl` is
 * the address's signed "Don't ask me again" link (lib/review-optout.ts stopToken).
 */
export function googleReviewRequest(input: { firstName: string; what: string | null; reviewUrl: string; stopUrl: string }): EmailContent {
  const { firstName, what, reviewUrl, stopUrl } = input;
  const name = site().name;
  const subject = what ? `How was ${what}?` : `Would you review ${name}?`;
  const lead = what
    ? `Thank you for coming to ${what}. If you have a minute, a review on Google helps other people find ${name}.`
    : `Thank you for being in touch with ${name}. If you have a minute, a review on Google helps other people find us.`;
  const html = wrapHtml(
    `
    <h1 style="margin:0 0 14px 0;font-family:${EMAIL.serif};font-weight:400;font-size:28px;line-height:1.2;color:${EMAIL.ink};">${what ? 'How was it' : 'A quick favour'}${firstName ? `, ${escapeHtml(firstName)}` : ''}?</h1>
    <p style="margin:0 0 22px 0;">${escapeHtml(lead)} Say whatever you think, good or bad.</p>
    <p style="margin:0 0 26px 0;">${button(reviewUrl, 'Review us on Google')}</p>
    <p style="margin:0 0 8px 0;color:${EMAIL.muted};font-size:13px;">The button opens Google's own review page.</p>
    <p style="margin:0 0 8px 0;color:${EMAIL.muted};font-size:13px;">Rather not be asked for reviews again? <a href="${escapeHtml(stopUrl)}" style="color:${EMAIL.muted};">Don't ask me again</a>.</p>
    `,
    'A review on Google helps other people find us.'
  );
  const text = [
    `${what ? 'How was it' : 'A quick favour'}${firstName ? `, ${firstName}` : ''}?`,
    '',
    `${lead} Say whatever you think, good or bad.`,
    '',
    `Review us on Google: ${reviewUrl}`,
    '',
    "The link opens Google's own review page.",
    '',
    `Rather not be asked for reviews again? Don't ask me again: ${stopUrl}`,
    '',
    textFooter(),
  ].join('\n');
  return { subject, html, text };
}

export function reviewAlert(input: { orderId: number; name: string; rating: number; comment: string; adminUrl: string }): EmailContent {
  const { orderId, name, rating, comment, adminUrl } = input;
  const subject = `New review: ${rating} star${rating === 1 ? '' : 's'} from ${name} (order #${orderId})`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 6px 0;font-family:${EMAIL.sans};font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:${EMAIL.bronze};">Guest Book</p>
    <h1 style="margin:0 0 10px 0;font-family:${EMAIL.serif};font-weight:400;font-size:26px;color:${EMAIL.ink};">${escapeHtml(name)} left ${rating} star${rating === 1 ? '' : 's'}</h1>
    <p style="margin:0 0 6px 0;font-size:20px;color:${EMAIL.bronze};letter-spacing:2px;">${stars(rating)}</p>
    ${comment ? `<p style="margin:0 0 22px 0;font-family:${EMAIL.serif};font-style:italic;font-size:17px;white-space:pre-wrap;">&ldquo;${escapeHtml(comment)}&rdquo;</p>` : ''}
    <p style="margin:0 0 8px 0;">It is already on the site. You can reply to it publicly from the admin.</p>
    <p style="margin:0;">${button(adminUrl, 'See it in Reviews')}</p>
    `,
    `${rating} stars from ${name}`
  );
  const text = [subject, '', stars(rating), comment ? `"${comment}"` : '', '', 'It is already on the site. Reply to it from the admin:', adminUrl].join('\n');
  return { subject, html, text };
}

/** To the shop: a buyer added a photo to a piece's review; it shows once approved (lib/review-photos.ts). */
export function reviewPhotoAlert(input: { orderId: number; name: string; piece: string; adminUrl: string }): EmailContent {
  const { orderId, name, piece, adminUrl } = input;
  const subject = `A review photo is waiting: ${piece} (order #${orderId})`;
  const html = wrapHtml(
    `
    <p style="margin:0 0 6px 0;font-family:${EMAIL.sans};font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:${EMAIL.bronze};">Guest Book</p>
    <h1 style="margin:0 0 10px 0;font-family:${EMAIL.serif};font-weight:400;font-size:26px;color:${EMAIL.ink};">${escapeHtml(name)} added a photo of ${escapeHtml(piece)}</h1>
    <p style="margin:0 0 8px 0;">It shows on the piece's page once you approve it. Approve any photo that follows the review rules, whatever the stars.</p>
    <p style="margin:0;">${button(adminUrl, 'See it in Reviews')}</p>
    `,
    `A photo of ${piece} from ${name}`
  );
  const text = [subject, '', "It shows on the piece's page once you approve it. Approve any photo that follows the review rules, whatever the stars.", '', adminUrl].join('\n');
  return { subject, html, text };
}

