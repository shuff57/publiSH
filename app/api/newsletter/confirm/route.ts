import { getD1 } from '@/lib/db';
import { limitByIp } from '@/lib/rate-limit';
import { site } from '@/lib/site';
import { confirmJoin } from '@/lib/newsletter';
import { buttonPage, linkPage, postedToken, safeToken } from '@/lib/newsletter-pages';

// The confirmation link from the email-list email (lib/newsletter.ts). The GET only shows a button.
export async function GET(req: Request) {
  return buttonPage('Join the email list', `Confirm that you want emails from ${site().name}.`, '/api/newsletter/confirm', 'Join the list', safeToken(req));
}

export async function POST(req: Request) {
  const limited = await limitByIp(req, 'newsletterLink', 'plain');
  if (limited) return limited;
  let email: string | null = null;
  try {
    email = await confirmJoin(getD1(), await postedToken(req));
  } catch (err) {
    console.error('[newsletter] confirm failed', err);
    return linkPage('Something went wrong', '<h1 style="font-size:20px">Something went wrong</h1><p>Please try the link again in a few minutes.</p>', 500);
  }
  if (!email) {
    return linkPage(
      'Link expired',
      '<h1 style="font-size:20px">This link has expired or was already used</h1><p>If you already confirmed, you are on the list. Otherwise, sign up again on the site.</p><p><a href="/">Back to the site</a></p>',
      400
    );
  }
  return linkPage(
    'You are on the list',
    `<h1 style="font-size:20px">You&rsquo;re on the list</h1><p>Thank you. To leave later, use the link in the confirmation email, or ask us. <a href="/privacy">Privacy Policy</a></p><p><a href="/">Back to the site</a></p>`
  );
}
