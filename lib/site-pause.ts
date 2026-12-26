// Which requests a Worker should ask publiSH about before it serves them (custom-worker.js), so a paused
// or taken-down site can show a plain notice instead (lib/trial-state.ts). Runs in the Worker entry,
// outside Next.js: relative imports only, no site config.
//
//   trial     a free-trial site (PREVIEW = "open" and TRIAL = "live"): everything but the health check.
//   customer  a paying customer's site (BILLING = "live", design 6a step 4): the PUBLIC PAGES only.
//
// A paying customer's site has things that must keep working while it is paused, or pausing would do
// harm: its payment webhook (money already taken must still be recorded), the admin and sign-in (the
// owner can still reach their own data, and so can publiSH's owner), every /api/ route, the files the
// admin needs, and the order links buyers already hold. Same idea as the Go Live switch's list
// (lib/shop-gate.ts), kept apart so the two can differ.
//
// KNOWN LIMIT: /api/ stays open as a whole, so a paused shop still answers a direct request to its public
// write endpoints (checkout, contact form, newsletter). With no page to call them from, only someone who
// already knows the address can. Closing them one by one is a later hardening, not part of this step.

export type PauseKind = 'trial' | 'customer';

/**
 * HOW TO SWITCH IT ON for a customer site: add `BILLING = "live"` to its wrangler vars and redeploy it. First:
 *  - its ledger row (publiSH's /admin) must say Customer. A row still saying Free trial past its last day is
 *    paused by definition (lib/trials.ts siteState), so the site would go down the moment it is deployed;
 *  - rehearse on a throwaway site first (pause it from the board, see the notice, un-pause it);
 *  - know the cost: every public page waits on one status request to publiSH, cached for 60 seconds at the
 *    edge, with a 1.5 second limit on a cache miss. If it fails, the site stays up and the failure is logged.
 */

type Env = { PREVIEW?: string; TRIAL?: string; BILLING?: string };

// Every top-level route in app/ is classified as paused or still open in __tests__/site-pause.test.ts,
// which fails for a route that is in neither: a new route has to be decided, not forgotten.
const STILL_OPEN = [
  // The owner: the admin, the page editor, and signing in.
  '/admin', '/builder', '/login', '/forgot-password', '/reset-password',
  // Machines: the Stripe webhook, publiSH's owner handoff, images, health.
  '/api/',
  // Buyers who already paid: order links, the page after paying, paid class bookings, review links in
  // emails, and their account with its order history (the Go Live switch keeps all of these open too).
  '/orders/', '/checkout/success/', '/booking/', '/review/', '/account',
  // A class pass already bought: the holder's page (its refund and new-code buttons post to /api/), the page after paying
  // for one, and the lost-code form its new-code button lands on.
  '/pass/', '/classes/passes/thanks/', '/classes/passes/lost',
  // Gift cards already bought: the page after paying, the buyer's link to change one not sent yet, and the balance of a
  // card someone holds (their money). Buying a new one pauses with the shop.
  '/gift-cards/thanks/', '/gift-cards/manage/', '/gift-cards/balance',
  // The privacy policy: its address must keep answering while paused (a client's own Meta app is Live only
  // with a working privacy policy URL, and people may still ask about their data).
  '/privacy',
  // Files the above need.
  '/_next/', '/brand/', '/placeholders/',
];

/** The path as the app will route it: percent-escapes decoded once, any case (/%66eeds/ and /FEEDS/ are /feeds/). */
const routed = (pathname: string) => {
  try {
    return decodeURIComponent(pathname).toLowerCase();
  } catch {
    return pathname.toLowerCase();
  }
};

const isOpen = (pathname: string) =>
  STILL_OPEN.some((p) => (p.endsWith('/') ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`))) ||
  // Files with an extension (favicon.ico, icon.svg, robots.txt, ...) are static assets. Not the product feeds
  // (/feeds/google.xml, lib/product-feeds.ts): they list the shop's products for sale, a public face like its pages.
  // Matched on the decoded path, so an escaped spelling of /feeds/ can't pass as a file.
  (/\.[a-z0-9]{2,5}$/i.test(pathname) && !routed(pathname).startsWith('/feeds/'));

/** Whether this request is one the site must ask publiSH about first, and which kind of site it is. null: serve it as usual. */
export function pauseKind(env: Env, pathname: string): PauseKind | null {
  if (pathname === '/api/health' || pathname === '/api/publish/launch-readiness') return null;
  if (env.PREVIEW === 'open') return env.TRIAL === 'live' ? 'trial' : null;
  return env.BILLING === 'live' && !isOpen(pathname) ? 'customer' : null;
}
