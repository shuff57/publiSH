import { wrapHtml, escapeHtml, type EmailContent } from './_layout';

export interface ReviewReportAlertInput {
  reportId: number;
  reviewId: number;
  replyId: number | null;
  productName: string;
  excerpt: string;
  reason: string | null;
  adminUrl: string;
}

export function reviewReportAlert(input: ReviewReportAlertInput): EmailContent {
  const { reportId, reviewId, replyId, productName, excerpt, reason, adminUrl } = input;
  const what = replyId ? `reply #${replyId} on review #${reviewId}` : `review #${reviewId}`;

  const subject = `Review reported — ${productName}`;

  const html = wrapHtml(
    `
    <p style="margin:0 0 16px 0; font-size:15px;">A customer reported ${escapeHtml(what)} on ${escapeHtml(productName)}.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:16px 0; font-size:13px;">
      <tr><td style="padding:4px 0; color:#666; width:90px; vertical-align:top;">Content</td><td style="white-space:pre-wrap;">${escapeHtml(excerpt)}</td></tr>
      <tr><td style="padding:4px 0; color:#666; vertical-align:top;">Reason</td><td style="white-space:pre-wrap;">${escapeHtml(reason || 'None given')}</td></tr>
    </table>
    <p style="margin:24px 0 0 0; font-size:13px;"><a href="${escapeHtml(adminUrl)}">Review it in the admin (hide or restore)</a></p>
    `,
    `Review report #${reportId} for ${productName}`
  );

  const text = [
    `Review report #${reportId}: ${what} on ${productName}`,
    ``,
    `Content:`,
    excerpt,
    ``,
    `Reason: ${reason || 'None given'}`,
    ``,
    `Hide or restore it (sign in as admin): ${adminUrl}`,
  ].join('\n');

  return { subject, html, text };
}
