// The rate-limit policies (lib/rate-limit.ts counts against them). Kept on their own, with no imports, so the daily
// cleanup (lib/retention.ts, run by custom-worker.js's scheduled handler) can read the windows without pulling in
// Next.js or the database helpers.

export interface RatePolicy {
  /** Requests allowed per window, per client. */
  limit: number;
  /** Window length in seconds. */
  windowSec: number;
}

export const RATE_POLICIES = {
  login: { limit: 20, windowSec: 15 * 60 },
  // login counters count FAILED attempts only (see lib/auth/login-limit.ts)
  loginEmail: { limit: 8, windowSec: 15 * 60 },
  loginEmailAny: { limit: 40, windowSec: 15 * 60 },
  register: { limit: 5, windowSec: 60 * 60 },
  passwordRequest: { limit: 10, windowSec: 60 * 60 },
  passwordReset: { limit: 10, windowSec: 60 * 60 },
  // A drop store's own contact form (app/api/contact): per address, and one message per mailbox (hashed) every 5 minutes.
  contact: { limit: 10, windowSec: 60 * 60 },
  contactMailbox: { limit: 1, windowSec: 5 * 60 },
  // "Email me when it's back" (lib/restock-signup.ts): per address, and per mailbox asked about (hashed), whatever
  // the piece, so nobody can fill someone else's inbox with confirmation links.
  notify: { limit: 10, windowSec: 60 * 60 },
  notifyMailbox: { limit: 5, windowSec: 24 * 60 * 60 },
  notifyConfirm: { limit: 20, windowSec: 60 * 60 },
  privacyRequest: { limit: 5, windowSec: 60 * 60 },
  privacyConfirm: { limit: 20, windowSec: 60 * 60 },
  newsletter: { limit: 5, windowSec: 60 * 60 },
  newsletterLink: { limit: 20, windowSec: 60 * 60 },
  booking: { limit: 10, windowSec: 60 * 60 },
  bookingLink: { limit: 30, windowSec: 60 * 60 },
  reviewReport: { limit: 20, windowSec: 60 * 60 },
  // A product review reported again by the same person after the shop dismissed their report (app/api/reviews): listed
  // each time, emailed to the shop at most once a day for each person and target.
  reviewReportAgain: { limit: 1, windowSec: 24 * 60 * 60 },
  checkout: { limit: 20, windowSec: 60 * 60 },
  // Paying a quote (lib/quote-pay.ts): its own bucket, so a link holder pressing Pay can't use up anyone's checkout.
  quotePay: { limit: 20, windowSec: 60 * 60 },
  // Buying a class pass (lib/class-passes.ts): its own bucket. The site's daily sales cap and the buyer's daily count back it.
  passBuy: { limit: 10, windowSec: 60 * 60 },
  // Purchases started (payment set up, so an unpaid one counts toward the site's daily cap until settled), per address: few
  // enough that one address can't keep the cap full with forms it never pays, enough for a household or a studio's wifi.
  // A purchase that replaces the same page's earlier one doesn't count again (app/api/class-passes/buy).
  passStart: { limit: 6, windowSec: 60 * 60 },
  // The holder's pass page buttons (cancel, send a new code), per address.
  passLink: { limit: 30, windowSec: 60 * 60 },
  // "I lost my pass code", per address and per mailbox asked about (the answer is the same whether a pass exists or not).
  passLost: { limit: 5, windowSec: 60 * 60 },
  passLostMailbox: { limit: 3, windowSec: 24 * 60 * 60 },
  // Booking with a pass code and email that didn't match a pass, per address. Only misses count. Below the booking form's
  // own 10 an hour, so it is what stops guessing.
  passMiss: { limit: 5, windowSec: 60 * 60 },
  // Buying a gift card (lib/gift-cards.ts): its own bucket. The site's daily sales cap and the buyer's daily count back it.
  giftBuy: { limit: 10, windowSec: 60 * 60 },
  // Gift card purchases actually started (each holds part of the site's daily cap until it's paid or stopped), per address:
  // far fewer than the form's own bucket, so one or two addresses can't keep the day's cap full with unpaid ones.
  giftStart: { limit: 3, windowSec: 60 * 60 },
  // Gift card codes that weren't found (the balance page, checkout, bookings, top-ups), per address. Only misses count, so
  // a holder checking a real card never uses it up. No site-wide budget: with 100-bit codes guessing is hopeless anyway,
  // and one would let a stranger lock every holder out.
  giftMiss: { limit: 10, windowSec: 60 * 60 },
  // The buyer's link to change a scheduled card.
  giftManage: { limit: 30, windowSec: 60 * 60 },
  // The cart reminder (lib/cart-reminders.ts): saving and unticking the box as the buyer types, and opening its link back.
  // Its own bucket, so typing never uses up the Pay button's.
  cartRemind: { limit: 60, windowSec: 60 * 60 },
  // A tick with no handle yet, the only kind that can make a row: below the site's 60 new an hour, so one address
  // can't use up a site's hour.
  cartRemindNew: { limit: 10, windowSec: 60 * 60 },
  // Unticking: its own bucket, so typing never leaves an untick refused.
  cartRemindClear: { limit: 60, windowSec: 60 * 60 },
  // Its "Don't send me these" button.
  cartStop: { limit: 20, windowSec: 60 * 60 },
  // Sales tax previews while the buyer fills in their address at checkout.
  taxQuote: { limit: 60, windowSec: 60 * 60 },
  // Discount codes typed at checkout: enough for typos, too few to guess codes.
  discountCode: { limit: 20, windowSec: 60 * 60 },
  // The code check asked again for a code the page holds a pass for (app/api/checkout/code, after a cart change): no code
  // try, as the code already worked, but not free either, since each one prices the cart and looks the code up.
  discountRecheck: { limit: 120, windowSec: 60 * 60 },
  // The checkout page's discount preview (app/api/checkout/discount): asked on every cart and delivery change, so roomy.
  discountPreview: { limit: 120, windowSec: 60 * 60 },
  reviewCreate: { limit: 10, windowSec: 60 * 60 },
  // "Post this" drafts (app/api/admin/post-this): haSHtag takes 30 an hour per workspace; stop here first.
  postThis: { limit: 30, windowSec: 60 * 60 },
  // A photo for a piece's review (app/api/review/[token]/photo): a few tries per piece, never a stream of uploads.
  reviewPhoto: { limit: 20, windowSec: 60 * 60 },
  // The "a review photo is waiting" email to the shop: at most one an hour for each review (subject: the entry).
  reviewPhotoAlert: { limit: 1, windowSec: 60 * 60 },
  reviewReply: { limit: 20, windowSec: 60 * 60 },
  reviewVote: { limit: 60, windowSec: 60 * 60 },
  accountDelete: { limit: 5, windowSec: 60 * 60 },
  // Admin "change your password" (Settings): limits guesses at the current password.
  adminPassword: { limit: 10, windowSec: 60 * 60 },
  // Admin → Settings → Admins: invites sent, and tries at an invite link's password (lib/admin-invites.ts).
  adminInvite: { limit: 10, windowSec: 60 * 60 },
  adminInviteAccept: { limit: 10, windowSec: 60 * 60 },
  // every NextAuth POST (sign-out, provider start, callbacks) except the credentials guesses, which loginAllowed covers
  authRoutes: { limit: 120, windowSec: 60 * 60 },
  // Ask AI in publiSH's public editor sandbox (decided 2026-12-05): 3 a day per visitor, 300 a day in all.
  sandboxAi: { limit: 3, windowSec: 24 * 60 * 60 },
  sandboxAiAll: { limit: 300, windowSec: 24 * 60 * 60 },
  // Ask AI in a site's admin (lib/ai/run.ts), per site: every request that reaches the AI, used or not. Failed answers
  // cost no credits, so this is what bounds them.
  askAi: { limit: 30, windowSec: 60 * 60 },
  // publiSH's one login page (app/api/publish/login): every attempt counts, per visitor.
  publishLogin: { limit: 10, windowSec: 15 * 60 },
  // publiSH's invite-only intake (app/api/publish/join): every call counts, the link check and the submit.
  join: { limit: 20, windowSec: 60 * 60 },
  // Free link cards on the makers directory (lib/market-cards.ts): sign-in links per IP, and per address (hashed);
  // using a link per IP; photo uploads and Etsy files per signed-in card maker.
  cardLink: { limit: 10, windowSec: 60 * 60 },
  cardLinkEmail: { limit: 3, windowSec: 60 * 60 },
  cardSignin: { limit: 30, windowSec: 60 * 60 },
  marketShopCheckout: { limit: 12, windowSec: 60 * 60 },
  marketShopMessages: { limit: 30, windowSec: 60 * 60 },
  cardPhoto: { limit: 60, windowSec: 60 * 60 },
  cardEtsy: { limit: 5, windowSec: 60 * 60 },
  // A maker's posts on publiSH's collab board (lib/collab.ts), per maker id: counts every post made, so deleting
  // one doesn't make room for another the same day. The posts table is counted too, so this failing open still holds.
  collabPost: { limit: 3, windowSec: 24 * 60 * 60 },
  // Reports on the collab board, per reporting maker id: each one hides a post until the owner looks, so a few a day.
  collabReport: { limit: 3, windowSec: 24 * 60 * 60 },
  // A client site asking publiSH for its SEO tracking month (app/api/publish/seo-report), per site, after its signature
  // checked out. The site keeps each answer a minute, so a busy Admin → Report asks far fewer.
  seoReport: { limit: 30, windowSec: 60 * 60 },
  // A client site asking publiSH for its Google Search Console month (app/api/publish/search-report), per site, after its
  // signature checked out. The site keeps each answer a minute.
  searchReport: { limit: 30, windowSec: 60 * 60 },
} as const satisfies Record<string, RatePolicy>;

export type RatePolicyName = keyof typeof RATE_POLICIES;

/** The longest window of any policy, in seconds: no counter is still in use once its window_start is older. */
export const LONGEST_RATE_WINDOW_SEC: number = Math.max(...Object.values(RATE_POLICIES).map((p: RatePolicy) => p.windowSec));
