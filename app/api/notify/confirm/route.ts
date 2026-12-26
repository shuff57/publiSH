import { getD1 } from '@/lib/db';
import { escapeHtml } from '@/lib/email/templates/_layout';
import { buttonPage, linkPage, postedToken, safeToken } from '@/lib/newsletter-pages';
import { limitByIp } from '@/lib/rate-limit';
import { site } from '@/lib/site';
import { confirmRestockAlert } from '@/lib/stock-notifications';
import { isDropStore } from '@/lib/storefront';

// The confirmation link from the restock-alert email (lib/stock-notifications.ts). Drop stores only. The GET only shows
// a button, so a mail scanner that opens the link confirms nothing.
const notHere = () => new Response('Not found', { status: 404 });
const heading = (text: string) => `<h1 style="font-size:20px">${text}</h1>`;

export async function GET(req: Request) {
  if (!isDropStore(site())) return notHere();
  return buttonPage('Confirm your restock alert', 'Confirm and we will email you once when this piece is back in stock. No marketing.', '/api/notify/confirm', 'Confirm alert', safeToken(req));
}

export async function POST(req: Request) {
  if (!isDropStore(site())) return notHere();
  const limited = await limitByIp(req, 'notifyConfirm', 'plain');
  if (limited) return limited;
  let found;
  try {
    found = await confirmRestockAlert(getD1(), await postedToken(req));
  } catch (err) {
    console.error('[restock] confirm failed', err);
    return linkPage('Something went wrong', `${heading('Something went wrong')}<p>Please try the link again in a few minutes.</p>`, 500);
  }
  if (!found) {
    return linkPage(
      'Link expired',
      `${heading('This link has expired or was already used')}<p>If you already confirmed, your alert is set. Otherwise, ask for it again on the piece.</p><p><a href="/">Back to the site</a></p>`,
      400
    );
  }
  const link = found.slug ? `<a href="/piece/${encodeURIComponent(found.slug)}">See ${escapeHtml(found.name)}</a>` : '<a href="/">Back to the site</a>';
  return found.available
    ? linkPage('It’s back in stock', `${heading('It’s back already')}<p>${escapeHtml(found.name)} is in stock now, so we won’t email you about it.</p><p>${link}</p>`)
    : linkPage('Alert confirmed', `${heading('Your alert is set')}<p>We will email you once when ${escapeHtml(found.name)} is back in stock. <a href="/privacy">Privacy Policy</a></p><p>${link}</p>`);
}
