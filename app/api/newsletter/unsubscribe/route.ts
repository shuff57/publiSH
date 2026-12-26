import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { leaveBySend, listPolicy } from '@/lib/newsletter';
import { buttonPage, linkPage, postedToken, safeToken } from '@/lib/newsletter-pages';

// A campaign email's own leave link (lib/newsletter.ts leaveBySend, migration 0087), the address in its
// List-Unsubscribe header. Two ways in:
// - One-click (RFC 8058): the mail app POSTs `List-Unsubscribe=One-Click` to this address, token in the query string,
//   with no cookie, no Origin and no page. So there is no same-origin check and no per-IP limit (mail providers post
//   from shared addresses); the token is 64+ random characters, stored only as its hash.
// - A person opening the link: the GET only shows a button that POSTs (mail scanners follow GETs), token in the form.
// Both answer 200 whatever the token, so the answer says nothing about whether it was known.
// On publiSH's demos this is a redirect like every /api route (lib/showcase.ts); it stays open while a site is paused
// or before it goes live (lib/site-pause.ts, lib/shop-gate.ts), so leaving always works.
export async function GET(req: Request) {
  return buttonPage('Leave the email list', `Your address will be deleted from ${site().name}&rsquo;s email list.`, '/api/newsletter/unsubscribe', 'Leave the list', safeToken(req));
}

export async function POST(req: Request) {
  const fromQuery = safeToken(req);
  const token = fromQuery || (await postedToken(req));
  const db = getD1();
  try {
    if (await leaveBySend(db, token)) await listPolicy(db);
  } catch (err) {
    console.error('[newsletter] one-click leave failed', err);
    return linkPage('Something went wrong', '<h1 style="font-size:20px">Something went wrong</h1><p>Please try the link again in a few minutes, or ask us to remove you.</p>', 500);
  }
  return linkPage('You have left the list', '<h1 style="font-size:20px">You&rsquo;re off the list</h1><p>Your address has been deleted from the email list.</p><p><a href="/">Back to the site</a></p>');
}
