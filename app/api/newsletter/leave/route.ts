import { getD1 } from '@/lib/db';
import { limitByIp } from '@/lib/rate-limit';
import { site } from '@/lib/site';
import { leaveList, listPolicy } from '@/lib/newsletter';
import { buttonPage, linkPage, postedToken, safeToken } from '@/lib/newsletter-pages';

// The "leave the list" link in every email-list confirmation (lib/newsletter.ts). The GET only shows a button.
export async function GET(req: Request) {
  return buttonPage('Leave the email list', `Your address will be deleted from ${site().name}&rsquo;s email list.`, '/api/newsletter/leave', 'Leave the list', safeToken(req));
}

export async function POST(req: Request) {
  const limited = await limitByIp(req, 'newsletterLink', 'plain');
  if (limited) return limited;
  const db = getD1();
  try {
    await leaveList(db, await postedToken(req));
    await listPolicy(db);
  } catch (err) {
    console.error('[newsletter] leave failed', err);
    return linkPage('Something went wrong', '<h1 style="font-size:20px">Something went wrong</h1><p>Please try the link again in a few minutes, or ask us to remove you.</p>', 500);
  }
  // The same answer whether or not the address was still there.
  return linkPage('You have left the list', '<h1 style="font-size:20px">You&rsquo;re off the list</h1><p>Your address has been deleted from the email list.</p><p><a href="/">Back to the site</a></p>');
}
