// Guest Book emails: the one review request a buyer gets after delivery, and the maker's "new review"
// alert. Relative imports only: the review request is sent from the Worker's daily cron.
import { wrapHtml, escapeHtml, type EmailContent, textFooter, EMAIL, button } from './_layout';
import { site } from '../../site';

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

/**
 * The order's one review email. `googleUrl`: the site's Google review link (lib/review-links.ts), offered to
 * every buyer in the same words, whatever they think of the order.
 */
export function reviewRequest(input: { firstName: string; orderId: number; reviewUrl: string; googleUrl?: string | null }): EmailContent {
  const { firstName, orderId, reviewUrl, googleUrl } = input;
  const subject = `How was your ${site().name} order?`;
  const html = wrapHtml(
    `
    <h1 style="margin:0 0 14px 0;font-family:${EMAIL.serif};font-weight:400;font-size:28px;line-height:1.2;color:${EMAIL.ink};">How was it${firstName ? `, ${escapeHtml(firstName)}` : ''}?</h1>
    <p style="margin:0 0 22px 0;">Your order #${orderId} arrived a few days ago. If you have a minute, rate each piece and tell us how it went. It goes in our Guest Book, with your first name and last initial.</p>
    <p style="margin:0 0 26px 0;">${button(reviewUrl, 'Leave a review')}</p>
    ${googleUrl ? `<p style="margin:0 0 22px 0;">You can also review us on Google, where it helps other people find us: <a href="${escapeHtml(googleUrl)}" style="color:${EMAIL.ink};">review us on Google</a>.</p>` : ''}
    <p style="margin:0 0 8px 0;color:${EMAIL.muted};font-size:13px;">This is the only time we'll ask. The link works for 90 days after delivery, and you can change your review from it.</p>
    `,
    'Rate your pieces and tell us how it went.'
  );
  const text = [
    `How was it${firstName ? `, ${firstName}` : ''}?`,
    '',
    `Your order #${orderId} arrived a few days ago. If you have a minute, rate each piece and tell us how it went.`,
    'It goes in our Guest Book, with your first name and last initial.',
    '',
    `Leave a review: ${reviewUrl}`,
    '',
    ...(googleUrl ? [`You can also review us on Google, where it helps other people find us: ${googleUrl}`, ''] : []),
    "This is the only time we'll ask. The link works for 90 days after delivery, and you can change your review from it.",
    '',
    textFooter(),
  ].join('\n');
  return { subject, html, text };
}

/**
 * One request for a review on Google (lib/review-links.ts): the day after a class (`what`: its name), or sent
 * from Admin → Contacts. The same words for everyone; it asks nothing first and offers nothing in return.
 */
export function googleReviewRequest(input: { firstName: string; what: string | null; reviewUrl: string }): EmailContent {
  const { firstName, what, reviewUrl } = input;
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
    <p style="margin:0 0 8px 0;color:${EMAIL.muted};font-size:13px;">This is the only time we'll ask. The link opens Google's own review page.</p>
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
    "This is the only time we'll ask. The link opens Google's own review page.",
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
