import Link from 'next/link';
import LegalPage from '@/components/LegalPage';
import { LEGAL } from '@/lib/legal';
import { MAIL_PART_UPDATED, OWN_MAIL_SERVER, PASS_PART_UPDATED, RESTOCK_PART_UPDATED, CONTACT_PART_UPDATED, PRODUCT_REVIEWS_PART_UPDATED, TRY_PART_UPDATED, policyUpdated, policyWording, type PolicyWording } from '@/lib/privacy-kinds';
import { ADD_ON_READY } from '@/lib/hosting-plans';
import { campaignSender, sendsViaOurServer } from '@/lib/campaign-sender';
import { getServiceEmail } from '@/lib/service-emails';
import { NEWSLETTER_CONFIRM_TTL_DAYS, ORDER_RECORD_YEARS, RATE_LIMIT_PURGE_HOURS, RETENTION_DAYS } from '@/lib/retention';
import { VIEWS_KEEP_DAYS } from '@/lib/page-views';
import { TRY_KEEP_DAYS } from '@/lib/try-tests';
import { isDropStore } from '@/lib/storefront';
import { site } from '@/lib/site';
import { isLhdAuthEnabled } from '@/lib/auth/lefthanddev';
import { listPolicy } from '@/lib/newsletter';
import { classesPolicy } from '@/lib/classes-policy';
import { CLASS_PASSES_SELLABLE } from '@/lib/class-pass-flag';
import { PASS_HOLDER_KEEP_YEARS, PASS_UNPAID_KEEP_DAYS, STOCK_CONFIRM_TTL_DAYS } from '@/lib/retention';
import type { BusinessKind } from '@/lib/privacy-kinds';
import type { SitePolicy } from '@/lib/privacy-policy';
import { giftCardsOffered } from '@/lib/gift-cards';

// A site's privacy policy (wording: lib/privacy-kinds.ts), with the parts it really has: the contact form, its
// copy in Admin → Contacts, Google sign-in, the email list, class bookings. Moved out of app/privacy/page.tsx so the
// policy picker can turn it into an editable copy (lib/policy-convert.ts): the page reads the database once
// (loadPrivacyData); the body is a plain synchronous function that returns markup and reads LEGAL when called.

/** Google sign-in is on only with both settings (lib/auth/config.ts reads the same two). */
const googleSignIn = () => Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);

export interface PrivacyData {
  w: PolicyWording;
  /** "December 10, 2026". */
  updated: string;
  /** An admin reading another pack's wording (?pack=): a note shows at the top. */
  preview: boolean;
  mail: boolean;
  /**
   * The site sends its list's emails itself: the Email newsletters add-on is for sale and a sender is set up (the same
   * sender check the campaign locks make, read locally: no call to publiSH on a public page).
   */
  sends: boolean;
  /** …and that sender is our own mail server (MAIL_JMAP_URL's host is OUR_MAIL_HOST): only then is it named. */
  ourServer: boolean;
  /** Send records exist (the site sends, or has ever sent): the 90-day sentence stays while they do. */
  records: boolean;
  booking: boolean;
  /**
   * Class passes (lib/class-passes.ts): sold here, or held. Off until passes can be sold at all (CLASS_PASSES_SELLABLE).
   * Optional, so older callers read as no passes.
   */
  passes?: boolean;
  /** "Email me when it's back" on sold-out pieces (drop stores only, lib/stock-notifications.ts). */
  restock?: boolean;
  form: boolean;
  /** Signed-in customers review products on their pages (lib/reviews.ts): a drop shop. */
  productReviews?: boolean;
  /** A drop store's own contact form (app/api/contact). Optional, so older callers read as none. */
  ownForm?: boolean;
  copy: boolean;
  /** The contact form auto-reply is on (lib/form-autoreply.ts); only where copies of messages reach this site. */
  autoReply: boolean;
  /** lhd-contact sends the visitor its own fixed note for this form (lib/sites.ts contactServiceNote). */
  serviceNote: boolean;
  /** The site takes payments, so it can send quotes with a pay link (lib/quotes.ts). */
  quotes: boolean;
  /** The abandoned-cart reminder is on (lib/cart-reminders.ts): checkout offers the "remind me" box. */
  cartReminder: boolean;
  /** The site sells gift cards, or holds any (lib/gift-cards.ts). */
  giftCards: boolean;
  /** The review email after an order (lib/review-requests.ts): on, and how many days after delivery. */
  reviewAsk: { on: boolean; days: number };
  google: boolean;
  lhd: boolean;
  /** Where a sign-in sends you away and back, for the cookie line: '' on a site with neither. */
  elsewhere: string;
}

export async function loadPrivacyData(db: D1Database, real: SitePolicy, preview: BusinessKind | null): Promise<PrivacyData> {
  const [list, classes, sentEver, ask, reply, cart] = await Promise.all([
    listPolicy(db),
    classesPolicy(db, !!site().classes),
    // Any send record, aged or not: the site has sent, so the records the policy describes exist.
    db
      .prepare('SELECT 1 FROM email_sends LIMIT 1')
      .first()
      .then((r) => !!r, () => false),
    getServiceEmail(db, 'review_request', site().name).catch(() => null),
    getServiceEmail(db, 'form_autoreply', site().name).catch(() => null),
    getServiceEmail(db, 'cart_reminder', site().name).catch(() => null),
  ]);
  // Passes: only where they can be sold, while the site offers or holds any (tolerates the tables missing). The part's
  // date stays put: the first pass sold, else the first pass type made (never a settings save: with neither, there is
  // nothing for the part to describe, so it isn't shown), and never before the wording was written.
  const passesAt =
    CLASS_PASSES_SELLABLE && classes.on
      ? await db
          .prepare(
            `SELECT CASE WHEN EXISTS (SELECT 1 FROM class_pass_settings WHERE enabled = 1) OR EXISTS (SELECT 1 FROM class_passes)
                    THEN COALESCE((SELECT MIN(created_at) FROM class_passes), (SELECT MIN(created_at) FROM class_pass_types)) END AS at`
          )
          .first<{ at: string | null }>()
          .then((r) => r?.at ?? null, () => null)
      : null;
  const passes = !!passesAt;
  // Gift cards: while they're on sale, or while any are held (their records stay with the money).
  const giftCards =
    !site().noShop &&
    ((await giftCardsOffered(db).catch(() => false)) || !!(await db.prepare('SELECT 1 AS x FROM gift_card_purchases LIMIT 1').first().catch(() => null)));
  const policy = preview ? { ...real, kind: preview, switchedAt: null } : real;
  const w = policyWording(policy.kind, site().shopWords);
  const restock = isDropStore(site());
  const form = Boolean(site().contactForm);
  const productReviews = isDropStore(site());
  // A drop store's own contact form (app/api/contact), kept and sent by this site, not the shared service.
  const ownForm = isDropStore(site());
  const google = googleSignIn();
  // LeftHandDev sign-in is on where its two secrets are set: the same check the login page makes
  // (app/login/page.tsx), so no site says "sign in with LeftHandDev" where the button is not there.
  const lhd = isLhdAuthEnabled();
  return {
    w,
    // The email list's part last changed on MAIL_PART_UPDATED: only a site showing it takes that date.
    // The part on try-it tests (TRY_PART_UPDATED) is on every site's policy.
    updated: policyUpdated(w, policy.switchedAt, list.changedAt, classes.changedAt, list.on ? MAIL_PART_UPDATED : null, TRY_PART_UPDATED, passes ? PASS_PART_UPDATED : null, passesAt, restock ? RESTOCK_PART_UPDATED : null, productReviews ? PRODUCT_REVIEWS_PART_UPDATED : null, ownForm ? CONTACT_PART_UPDATED : null),
    preview: !!preview,
    // The email list's part shows while a page offers the sign-up or anyone is on it (lib/newsletter.ts).
    mail: list.on,
    sends: list.on && ADD_ON_READY.newsletters && !!campaignSender(undefined, undefined, site().name),
    ourServer: list.on && ADD_ON_READY.newsletters && !!campaignSender(undefined, undefined, site().name) && sendsViaOurServer(),
    records: list.on && (sentEver || (ADD_ON_READY.newsletters && !!campaignSender(undefined, undefined, site().name))),
    // The bookings part shows while the site offers classes or holds bookings (lib/classes-policy.ts).
    booking: classes.on,
    passes,
    restock,
    form,
    productReviews,
    ownForm,
    copy: form && site().contactCopy === true,
    // The same condition the auto-reply is sent under (lib/form-autoreply.ts autoReplyConnected, less the secret).
    autoReply: form && site().contactCopy === true && !site().contactServiceNote && !!reply?.enabled,
    serviceNote: form && site().contactServiceNote === true,
    quotes: !site().noShop,
    cartReminder: !!cart?.enabled,
    giftCards,
    reviewAsk: { on: !!ask?.enabled, days: ask?.days ?? 7 },
    google,
    lhd,
    elsewhere: [lhd && 'LeftHandDev', google && 'Google'].filter(Boolean).join(' or '),
  };
}

export function PrivacyBody(d: PrivacyData) {
  const { w, mail, sends, ourServer, records, booking, passes, restock, productReviews, form, ownForm, copy, autoReply, serviceNote, cartReminder, quotes, giftCards, reviewAsk, google, lhd, elsewhere } = d;
  return (
  <LegalPage title={isDropStore(site()) ? 'Privacy Policy' : 'Privacy'} updated={d.updated}>
      {d.preview && (
        <p role="note">
          <strong>Preview of the {w.label} wording. Only you can see this.</strong> Your visitors see what is chosen in{' '}
          <Link href="/admin/policies">Admin → Policies</Link>.
        </p>
      )}
      <p>
        This explains what {LEGAL.businessName} collects when you use this site and what we do with it. We do not
        sell or share your personal information for advertising.
      </p>
  
      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Orders:</strong> your name, email, phone number (optional), shipping address or the name an order is
          held under for pickup, {w.orderWhat}, and the order history.
        </li>
        <li>
          <strong>Payments:</strong> card details go straight to Stripe; we never see or store your card number. We
          keep Stripe&rsquo;s payment reference with your order. If you choose to save your details with Link
          (Stripe&rsquo;s fast checkout), Link stores them under Stripe&rsquo;s own privacy policy, and the next time
          you pay on any Link-enabled site Stripe can fill them in after a one-time code.
        </li>
        {quotes && (
          <li>
            <strong>Quotes:</strong> if we send you a quote, we keep your name, email, what it is for and the price. Its
            private link shows only what it is for, the price and until when it can be paid. Once paid it becomes an order
            and is kept like one; a quote never paid is deleted 90 days after it expires or is cancelled.
          </li>
        )}
        {giftCards && (
          <li>
            <strong>Gift cards:</strong> if you buy one (or add to one), we keep your name and email, the amount and how it
            was paid, and who it is for: their name, email, your note and the date to send it. If we give you a promotional
            card, we keep your name and email to send it. The card&rsquo;s code is never kept, only
            a one-way fingerprint of it (and, until the card is sent, the code locked so only our system can read it to
            send it). The balance page shows a card&rsquo;s balance to whoever has its code, and nothing else. The note and
            who it was for are deleted 90 days after it is sent; the card&rsquo;s record and balance stay, because the
            balance is the holder&rsquo;s money.
          </li>
        )}
        <li>
          <strong>Accounts (optional):</strong> name and email, kept in this site&rsquo;s own database.
          {lhd && (
            <> You sign in with a LeftHandDev account (see <a href="#signing-in">Signing in</a>). The first time you do, we make your account here, or take over the record made at checkout for an earlier order under the same email address, so those orders appear in your account.</>
          )}
          {' '}If you set a password on this site, we also keep it as a securely hashed password
          {google ? ', and if you sign in with Google, your Google account email and the link to that Google account' : ''}.
        </li>
        {form && (
          <li>
            <strong>{w.formHeading}:</strong> the form on <Link href="/custom">{w.formLink}</Link> is run by our
            host&rsquo;s shared contact service (Left Hand Dev, on Cloudflare). It emails your name, email, message,
            answers {LEGAL.formAnswers ? `(${LEGAL.formAnswers})` : 'to its questions'} and the page you were on to
            us{serviceNote ? ', and emails you a short note that it arrived. ' : '. '}It does not keep a copy itself
            {copy
              ? '; it also passes one copy to this site, so we see your message in our admin next to any orders under the same email.'
              : '.'}{' '}
            {autoReply &&
              'This site emails you one short note that your message reached us, in our own words and without anything you wrote, at most once a day to the same mailbox. To keep to that limit we hold a keyed fingerprint of your address (not the address itself) for up to 3 days, and our email log records that fingerprint, not your address. The note has a \u201cDon\u2019t send me these\u201d link: if you use it, we keep a keyed fingerprint of your address, with no expiry, so the form never sends it a note again. '}
            The conversation then lives in our mailbox and yours.
          </li>
        )}
        {ownForm && (
          <li>
            <strong>Contact messages:</strong> if you write to us with the form on <Link href="/contact">our contact page</Link>,
            we keep your name, email and message with this site, see them in our admin next to any orders under the same
            email, and email them to ourselves so we can answer you.
          </li>
        )}
        <li>
          <strong>Reviews (the Guest Book):</strong>{' '}
          {reviewAsk.on ? `${reviewAsk.days} days after your order is delivered or picked up, we email you once` : 'if we ask for reviews, we email you once after your order is delivered or picked up,'}{' '}
          with a private link to review it. That email, and every Google review email below, has a &ldquo;Don&rsquo;t
          ask me again&rdquo; link: if you use one, we keep a keyed fingerprint of your address (not the address itself),
          with no expiry, so we never ask you for a review again, in any of these ways. If you review, we keep your star ratings, your comments, and whether
          you said we may quote you. Your review is public on the site with your first name and last initial (for
          example &ldquo;Avery R.&rdquo;) and &ldquo;verified buyer&rdquo;, never your email or full name. We feature a
          review on the home page or social media only if you ticked &ldquo;You may quote me&rdquo;. You can change
          your review from the same link for 90 days after delivery, and ask us to delete it at any time.
          You may add one photo for each of the {w.items} you rate: it shows only after we approve it, with your review
          on that page. Before we keep it, we take out the details a photo file can carry (where and when it was taken, the
          camera); a photo we decline is deleted at once.
          {' '}
          We may also email you a link to review us on Google: with that review request, the day after a class you booked
          (once for each booking), or after you have been in touch with us (at most once a month). Everyone gets the same email, whatever they thought, and
          nothing is offered for a review. A review you write on Google is covered by Google&rsquo;s privacy policy.
        </li>
        {productReviews && (
          <li>
            <strong>Product reviews:</strong> if you are signed in you can review any of the {w.items} on its page. We
            keep your star rating, your words, when you posted or edited them, your replies, your up or down votes, and
            whether you had a paid order for it when you posted (&ldquo;Verified Purchase&rdquo;). Your reviews and replies
            are public with your first name and last initial (never your email or full name), the date, the
            &ldquo;Verified Purchase&rdquo; label where it applies and the vote total; who voted which way is not shown.
            If you report a review or reply, we keep your report and any reason you type, and email the reported words
            and your reason to the shop&rsquo;s owner.
          </li>
        )}
        {mail && (
          <li>
            <strong>Email list:</strong> if you sign up for our emails, your email address, the page you signed up on,
            and when you signed up and confirmed. You join only by clicking the link in the confirmation email we send
            you; an address that is not confirmed within {NEWSLETTER_CONFIRM_TTL_DAYS} days is deleted. We keep a confirmed
            address until you leave the list, with the link in that email or by asking us. When you leave, or we take
            you off the list, your address is deleted; we keep only a one-way fingerprint of it (a keyed code that cannot
            be turned back into the address), with no expiry, so we don&rsquo;t add you back unless you sign up and confirm
            again; confirming deletes the fingerprint.
            {sends && <> Our emails have no tracking: we don&rsquo;t see whether you open them or which links you click.</>}
            {' '}An email may go to only part of the list, chosen from what we already know: whether you have ordered from
            us before, and how recently; whether you booked a class; or a label we gave you in our admin. It still goes only
            to people who joined the list.
          </li>
        )}
        {booking && (
          <li>
            <strong>Class bookings:</strong> your name, email, phone (optional), the class and its dates, how many places,
            and for a booking paid online, Stripe&rsquo;s payment reference. You get a private link to your booking: anyone
            with it can see and cancel the booking, so keep it to yourself. If a class has an online link (for example Zoom
            or a live stream), only people who booked see it, and joining happens on that service, under its own privacy
            policy. If you join a waiting list, we keep your name, email and the date you want until a place frees up or the
            date has begun.
          </li>
        )}
        {passes && (
          <li>
            <strong>Class passes:</strong> your name and email, the pass and its price, the classes you book with it, and
            Stripe&rsquo;s payment reference. Its code is emailed to you once; we keep only a scrambled form of it (a hash) and
            its last 4 characters, so we can&rsquo;t show it again: a lost code is replaced with a new one. Your pass page has
            a private link: anyone with it can see the pass and cancel it within its first 5 business days, so keep it to
            yourself. Booking with the pass needs its code and your email.
          </li>
        )}
        {restock && (
          <li>
            <strong>Back-in-stock alerts:</strong> if you ask to be emailed when a sold-out piece is back, we keep your
            email address and which piece you asked about, and email you a link to confirm. Once you confirm, we send one
            email when the piece is back. Asking does not add you to an email list. We see confirmed requests in our
            admin, next to any orders under the same email. Anyone can type an address into this form, so you may receive
            a link you did not ask for: ignore it and no alert is sent.
          </li>
        )}
        <li>
          <strong>Data requests:</strong> if you ask for a copy, correction or deletion of your data, we log your email,
          the request type, any details you gave, the dates and our note on how we answered it, so we can meet the 45-day
          response time.
          If you use the form at /privacy/request, what you typed is stored while we wait for you to click the confirmation link we email you, and is deleted by our daily cleanup once the link has expired after 24 hours (so an unclicked request can be kept for up to about two days; see Retention).
          Anyone can type an address into this form, so you may receive a link you did not ask for: ignore it and nothing is done.
        </li>
        <li>
          <strong>Security records:</strong> to slow down abuse, sign-in, sign-up, password-reset, data-request,
          account-deletion{restock ? ', back-in-stock' : ''}{mail ? ', email-list' : ''}{booking ? ', class-booking' : ''}{productReviews ? ', product-review (posting, editing, replying, voting and reporting)' : ''}{ownForm ? ', contact-form' : ''} and checkout requests are counted per IP address (sign-in attempts{ownForm ? ', back-in-stock requests and contact messages' : restock ? ' and back-in-stock requests' : ''} also per email, stored only
          as a one-way hash); these counters are deleted by our daily cleanup once they are more than {RATE_LIMIT_PURGE_HOURS} hours old, so one can stay for up to about two days.
          If many people share one network (for example a school), the limits can briefly block requests such as checkout; the form then tells you roughly how long to wait.
          If you request a password reset, we also store the full IP address of the request with the reset record.
        </li>
        <li>
          <strong>Your cart</strong> is kept in your own browser (local storage), not on our servers, until you check out.
          {cartReminder && (
            <>
              {' '}If you tick &ldquo;Email me a reminder if I don&rsquo;t finish&rdquo; at checkout{booking ? ' or when booking a class' : ''}, we keep,
              from the moment you tick it, your email and the pieces and options in your cart{booking ? ' (or the class, date and places)' : ''},
              never your name, address, card or any wording you typed for a piece. We email you once, about 3 hours later, unless you have
              paid by then. What we kept is deleted when that email goes, when you pay, when you untick the box, or after 2 days, whichever
              comes first. To send no more than one reminder a week to the same address, we keep a keyed fingerprint of it (not the address
              itself) for 8 days; if you use the reminder&rsquo;s &ldquo;Don&rsquo;t send me these&rdquo; link, we keep one with no expiry.
            </>
          )}
        </li>
        <li>
          <strong>Visit counts:</strong> how many times each page is loaded each day, and where visits came from: the name of
          the website that linked here (for example instagram.com, never the page you were on) and the campaign words in a link
          we shared (utm_source, utm_medium, utm_campaign). Nothing about you is kept with them: no cookie, IP address, browser
          or device. The counts are deleted after {VIEWS_KEEP_DAYS} days.
        </li>
        <li>
          <strong>Trying two versions:</strong> we may show visitors one of two versions of part of a page, picked at random
          each time the page loads, to see which one gets more clicks on its links and buttons. Nothing is stored in your
          browser for this, and nothing about who you are is kept: only daily totals of page loads and clicks for each
          version. The totals are deleted {TRY_KEEP_DAYS} days after the test ends.
        </li>
      </ul>
  
      <h2 id="signing-in">Signing in</h2>
      <p>
        You never need an account to buy: at checkout we ask only for the name and email you want the order under.
        If you do sign in, this is what each way of signing in leaves with us.
      </p>
      <ul>
        {lhd && (
          <li>
            <strong>LeftHandDev:</strong> a separate service run by Left Hand Dev, our host, with its own{' '}
            <a href="https://lefthanddev.com/terms">terms</a> and <a href="https://lefthanddev.com/privacy">privacy policy</a>;
            read them there, they are not part of this page. When you sign in with it, it tells us your email address (we
            only let you in if LeftHandDev has confirmed it is yours), your name if your account has one (otherwise we use
            your email address as your name), a random account id, and the groups your account belongs to, which we use
            only to tell our own staff from customers. We keep the email address and name in your account record. We do
            not save the account id or the groups in our database. We match you to your record by email address, and a
            later change of name at LeftHandDev does not reach this site. We never see your LeftHandDev password. If
            LeftHandDev is unavailable you may not be able to sign in this way, but you can still order without an
            account. If an older account of yours here had an email address we had never confirmed, signing in with
            LeftHandDev for that address removes its old password.
          </li>
        )}
        <li>
          <strong>Email and password:</strong> for accounts made the older way, and wherever you set a password on this
          site (for example with &ldquo;Forgot password?&rdquo;). We keep a securely hashed password, never the password
          itself, and the date it last changed. If you ask for a password reset, we also keep the reset record, with the
          IP address of the request, until a day after it expires.
        </li>
        {google && (
          <li>
            <strong>Google:</strong> Google tells us your email address (we only let you in if Google has confirmed it is
            yours) and your name. We keep them in your account record, with the link to your Google account.
          </li>
        )}
      </ul>
      <p>
        Whichever way you sign in, we keep one account record per email address: your name and email and, once you give
        them at checkout, your phone number and address, linked to your orders. How long we keep it, and how to delete
        it, is under Retention and Your rights. Closing an account you use to sign in elsewhere does not delete your
        account here.
      </p>
  
      <h2 id="cookies">Cookies and tracking</h2>
      <p>
        We do not use analytics, advertising or tracking cookies, and we do not track you across other sites. The only
        cookies are the ones the site needs to work:
      </p>
      <ul>
        <li>
          <strong>Sign-in:</strong> this site&rsquo;s sign-in system sets two small cookies when you first open any page,
          whether or not you ever sign in: <code>__Host-authjs.csrf-token</code> (protects the sign-in forms) and{' '}
          <code>__Secure-authjs.callback-url</code> (where to send you back after signing in). They hold only a random
          code and an address on this site, and end when you close your browser. If you sign in,{' '}
          <code>__Secure-authjs.session-token</code> keeps you signed in for up to 30 days after you last visit.
          {elsewhere && (
            <>
              {' '}While you are being sent to {elsewhere} and back, short-lived cookies carry the sign-in&rsquo;s security
              checks, for up to 15 minutes:
              {lhd && <> for LeftHandDev, <code>__Secure-authjs.pkce.code_verifier</code>, <code>__Secure-authjs.state</code> and <code>__Secure-authjs.nonce</code></>}
              {lhd && google && ';'}
              {google && <> for Google, <code>__Secure-authjs.pkce.code_verifier</code></>}.
              {' '}{elsewhere} sets its own cookies on its own pages, under its own policy.
            </>
          )}
        </li>
        <li><strong>Payment:</strong> on the checkout page, Stripe sets cookies to prevent fraud, and Link uses its own if you choose it. These are covered by Stripe&rsquo;s privacy policy.</li>
        <li><strong>Security:</strong> our host, Cloudflare, may set a short-lived cookie to tell people from bots.</li>
        <li><strong>Videos:</strong> a page may show a video from YouTube or Vimeo. Nothing is loaded from them until you press play. Pressing play loads their player (YouTube&rsquo;s privacy-enhanced mode, or Vimeo with &ldquo;do not track&rdquo;), which then receives your IP address and may store data in your browser under their own privacy policies.</li>
        <li><strong>Maps:</strong> a page may show where a place is. Nothing is loaded for the map until you press &ldquo;Show map&rdquo;. Pressing it loads the map pictures from OpenFreeMap, which then receives your IP address; it sets no cookies. The &ldquo;Open the map&rdquo; link goes to OpenStreetMap only if you follow it.</li>
      </ul>
      <p>Your cart is kept in your browser&rsquo;s local storage, not in a cookie, and never leaves your device until you check out{cartReminder ? ' or tick “Email me a reminder if I don’t finish”' : ''}.{booking && ' When you book a class, your browser keeps the link to your booking the same way, so you can find it again on the Classes page. It goes when you cancel, or the next time you open the Classes page after the class has begun. You can also take it off your device there.'}</p>
  
      <h2>How we use it</h2>
      <p>
        {w.howWeUse}
        {mail && ' If you join our email list, also to send you the emails you signed up for.'}
        {booking && ' If you book a class, also to hold your places, email you about the booking (including a reminder the day before), and refund you when you cancel in time.'}
      </p>
  
      <h2>Who we share it with</h2>
      <ul>
        <li><strong>Stripe</strong>: payment processing and, if you use it, Link.</li>
        <li><strong>Cloudflare</strong>: hosting, database, image storage, security and sending our emails.</li>
        <li><strong>Left Hand Dev</strong>, our host: runs this site{form ? ' and the contact form service' : ''} for us{lhd ? ', including the LeftHandDev sign-in' : ''}. Its staff can open this site&rsquo;s admin, and the data behind it, to build, run and support the site, so they can see its orders and customer records.</li>
        <li><strong>YouTube (Google) and Vimeo</strong>: only if you press play on a video.</li>
        <li><strong>OpenFreeMap</strong>: only if you press &ldquo;Show map&rdquo; on a map.</li>
        {booking && (
          <li><strong>Online class services</strong> (such as Zoom or Google Meet): only if you join an online class through its link.</li>
        )}
        {mail &&
          (ourServer ? (
            <li><strong>{OWN_MAIL_SERVER}</strong>: only if you join our email list, and only to send you those emails.</li>
          ) : (
            <li><strong>An email service</strong>: only if you join our email list. We may use one to send the emails; it gets your address only for that.</li>
          ))}
        {google && (
          <li><strong>Google</strong>: optional sign-in only. Our fonts are hosted on our own servers, so loading them does not send your IP address to Google.</li>
        )}
        <li><strong>Shipping carriers</strong>: your name and address, to deliver your order.</li>
        <li>Authorities, where the law requires it.</li>
      </ul>
      {!google && <p>Our fonts are hosted on our own servers, so loading them does not send your IP address to Google.</p>}
  
      <h2>Retention</h2>
      <p>
        We keep order records ({w.items}, options, totals, dates, payment reference) for about {ORDER_RECORD_YEARS} years
        for tax and accounting; after that, our daily cleanup clears the shipping address, notes and order link from
        them, but the order rows themselves are not deleted.
        The cleanup also deletes visit counts and email log entries older than 90 days, the totals of a test of two versions 90 days after it ends, password-reset records one day after they expire, abuse counters once they are more than {RATE_LIMIT_PURGE_HOURS} hours old, and data requests made on the form that were never confirmed (the link expires after 24 hours).
        The log of data requests is kept for 2 years after we answer a request, then deleted; requests we have not answered yet are not deleted.
        {' '}
        {booking && <>Class bookings paid at the class lose your name, email and phone {RETENTION_DAYS.bookingsUnpaid} days after the last date; bookings paid online are kept like orders (about {ORDER_RECORD_YEARS} years). A waiting list is deleted once its date has begun. </>}
        {passes && <>A class pass never paid for is deleted {PASS_UNPAID_KEEP_DAYS} days after it was started; if our payment provider can&rsquo;t tell us by then that no payment was made, the purchase is kept without your name and email instead. A pass keeps your name and email while it can be used (a pack&rsquo;s classes never expire) and for {PASS_HOLDER_KEEP_YEARS} years after it is used up, ends or is refunded, or after a payment that came in once it had been cancelled; then they are removed, and the sale itself is kept like an order. </>}
        {restock && <>A back-in-stock request that is never confirmed is deleted by our daily cleanup once it is {STOCK_CONFIRM_TTL_DAYS} days old. A confirmed one is kept, also after we have sent its one email, until you ask us to delete it or delete your account. </>}
        {mail && (
          <>
            Email-list sign-ups that are never confirmed are deleted {NEWSLETTER_CONFIRM_TTL_DAYS} days after the confirmation email; a confirmed address stays until you leave the list.{' '}
            {records && (
              <>
                Each email we send you from the list is recorded with its own leave link; {RETENTION_DAYS.emailSends} days after it was sent, the record keeps the fingerprint of your address instead of the address, so the leave link in that email still works. These records are deleted when you leave.{' '}
              </>
            )}
            When you leave, we keep only the fingerprint of your address described above, with no expiry.{' '}
          </>
        )}
        It runs automatically once a day; if a run fails, data can stay a little longer, so we do not promise exact dates.
        {' '}
        {(copy || ownForm) && (
          <>
            The site&rsquo;s copy of a message sent through {ownForm ? 'our contact form' : w.formName} is deleted after {RETENTION_DAYS.contactMessages} days; the emailed copy stays in our mailbox for as long as we need it to handle your request.{' '}
          </>
        )}
        We may keep short private notes and labels (tags, such as &ldquo;wholesale&rdquo;) about you in our admin (for example, what you asked for and when we replied); they are deleted with the rest of your data if you ask, and {RETENTION_DAYS.orphanContactNotes} days after they were written once we hold nothing else about you.
        Reviews stay in the Guest Book until you ask us to delete them or delete your account, which deletes them at once, with their photos. The fingerprint kept when you say &ldquo;Don&rsquo;t ask me again&rdquo; has no expiry, because it is what keeps that promise{autoReply ? <>, and neither has the one kept when you say &ldquo;Don&rsquo;t send me these&rdquo; to our contact form&rsquo;s note</> : null}.
        {productReviews && <> Product reviews, replies and votes stay until you delete them or your account; one we hide is kept, unshown, until you delete your account or we remove it, and so is a review of yours that holds a hidden reply of yours. A report is kept until what it reports is deleted, or until you delete your account; the email about it stays in the shop owner&rsquo;s mailbox after that.</>}
        {' '}{quotes && <>A quote never paid is deleted 90 days after it expires or is cancelled. </>}
        {cartReminder && <>A ticked &ldquo;Email me a reminder if I don&rsquo;t finish&rdquo; is deleted after 2 days at most. </>}
        {giftCards && <>A gift card&rsquo;s note and who it was for are deleted 90 days after it is sent; a gift card purchase never paid, 30 days after it was started (one the bank was asked to reverse is kept for that case, without the note or who it was for). </>}
        We keep your account until you delete it; we do not delete accounts that have not been used.
      </p>
  
      <h2>Your rights</h2>
      <p>
        You can ask us what we hold about you, and to correct or delete it. California residents have these rights under
        the CCPA/CPRA, and we will not treat you differently for using them. Use the{' '}
        <Link href="/privacy/request">data request form</Link> (it emails a link to prove the address is yours, then we
        carry out the request by hand) or email {LEGAL.supportEmail}. We aim to respond within 45 days.
      </p>
      <p>
        <strong>Deleting your account.</strong> The Delete my account button on your account page does it immediately:
        you type your account email to confirm, and it deletes any password you set here, {google ? 'Google sign-in link, ' : ''}phone number, saved address, password-reset records, {restock ? 'your back-in-stock requests, ' : ''}our email
        log entries for your address, {copy || ownForm ? 'the site’s copies of your messages, ' : ''}{mail ? 'your place on our email list, ' : ''}{booking ? 'the name, email and phone on your class bookings, ' : ''}{productReviews ? 'your product reviews, replies and votes, the reports you filed, ' : ''}and our private notes and labels about you, and replaces the account with an empty &ldquo;Deleted customer&rdquo; record so your
        orders stay intact. You are signed out. This deletes your account on this site only, not any account you use to sign in elsewhere. {elsewhere && <>If you sign in again later with {elsewhere}, we make a new, empty account. </>}
        If you can no longer sign in at all{lhd && <> (for example you only used LeftHandDev and have closed that account)</>}, email {LEGAL.supportEmail}: once we have checked the request comes from that address, we delete the record by hand in the same way, within the 45 days above.
      </p>
      <p>
        <strong>What we keep.</strong> Orders and their {w.items}, totals and dates, tracking and the Stripe payment reference,
        linked to the emptied record (about {ORDER_RECORD_YEARS} years, for tax and accounting). We remove your name, email
        and order notes from them, but the shipping address is free text you typed at checkout and may include your name.
        It is removed immediately from cancelled and fully refunded orders, from orders that were never paid and from orders last updated more than 30 days ago; on more recent orders it stays until 30 days after the order&rsquo;s last update (to cover damage reports and delivery problems), then our daily cleanup removes it.
        Your entry in the data-request log has your email, details and our note removed.{mail && <> If you left our email list, the fingerprint of your address described above stays, so we don&rsquo;t add you back unless you sign up and confirm again.</>} Payment
        records are held by Stripe under its own policy.
        Our email provider (Cloudflare) keeps its own record of emails it delivered for us, and emails already delivered stay in your inbox.
        Backups may hold deleted data until they are replaced.
        We can&rsquo;t delete an account while it has an order still in progress or a checkout awaiting payment (started in the last 48 hours){booking ? ', or a class booked that is still to come' : ''}; email us and we&rsquo;ll sort it out.
      </p>
      <p>
        <strong>Without an account</strong> (guest orders), use the data request form or email {LEGAL.supportEmail}. We
        delete {restock ? 'your back-in-stock requests, ' : ''}our email log entries for your address, {copy || ownForm ? 'the site’s copies of your messages, ' : ''}{mail ? 'your place on our email list, ' : ''}{booking ? 'the name, email and phone on your class bookings, ' : ''}and our private notes and labels about you, blank the email, details and note in the data-request log,
        replace the customer record created at checkout (name, email, phone, address) with an empty &ldquo;Deleted customer&rdquo; record, clear order notes and the order link, and clear the shipping address on the same schedule as above.
        As with an account, we can&rsquo;t do this while you have an order still in progress.
      </p>
  
      <h2>Children</h2>
      <p>
        This site is not directed to children under 13 and we do not knowingly collect their data.
        {lhd && <> LeftHandDev accounts are for people 13 or older (that is LeftHandDev&rsquo;s rule).</>} We do not
        ask your age at sign-in or checkout and cannot check it. If we learn that a record belongs to a child under
        13, we will delete it.
      </p>
  
      <h2>Security</h2>
      <p>We use encryption in transit, hashed passwords and access controls, but no system is perfectly secure.</p>
  
      <h2>Changes and contact</h2>
      <p>
        We will post updates here with a new date. Contact: {LEGAL.businessName}, {LEGAL.supportEmail}.
      </p>
    </LegalPage>
  );
}
