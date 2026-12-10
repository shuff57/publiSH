import Link from 'next/link';
import LegalPage from '@/components/LegalPage';
import { LEGAL } from '@/lib/legal';
import { policyUpdated, policyWording, type PolicyWording } from '@/lib/privacy-kinds';
import { NEWSLETTER_CONFIRM_TTL_DAYS, ORDER_RECORD_YEARS, RETENTION_DAYS } from '@/lib/retention';
import { VIEWS_KEEP_DAYS } from '@/lib/page-views';
import { site } from '@/lib/site';
import { isLhdAuthEnabled } from '@/lib/auth/lefthanddev';
import { listPolicy } from '@/lib/newsletter';
import { classesPolicy } from '@/lib/classes-policy';
import type { BusinessKind } from '@/lib/privacy-kinds';
import type { SitePolicy } from '@/lib/privacy-policy';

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
  booking: boolean;
  form: boolean;
  copy: boolean;
  google: boolean;
  lhd: boolean;
  /** Where a sign-in sends you away and back, for the cookie line: '' on a site with neither. */
  elsewhere: string;
}

export async function loadPrivacyData(db: D1Database, real: SitePolicy, preview: BusinessKind | null): Promise<PrivacyData> {
  const [list, classes] = await Promise.all([listPolicy(db), classesPolicy(db, !!site().classes)]);
  const policy = preview ? { ...real, kind: preview, switchedAt: null } : real;
  const w = policyWording(policy.kind, site().shopWords);
  const form = Boolean(site().contactForm);
  const google = googleSignIn();
  // LeftHandDev sign-in is on where its two secrets are set: the same check the login page makes
  // (app/login/page.tsx), so no site says "sign in with LeftHandDev" where the button is not there.
  const lhd = isLhdAuthEnabled();
  return {
    w,
    updated: policyUpdated(w, policy.switchedAt, list.changedAt, classes.changedAt),
    preview: !!preview,
    // The email list's part shows while a page offers the sign-up or anyone is on it (lib/newsletter.ts).
    mail: list.on,
    // The bookings part shows while the site offers classes or holds bookings (lib/classes-policy.ts).
    booking: classes.on,
    form,
    copy: form && site().contactCopy === true,
    google,
    lhd,
    elsewhere: [lhd && 'LeftHandDev', google && 'Google'].filter(Boolean).join(' or '),
  };
}

export function PrivacyBody(d: PrivacyData) {
  const { w, mail, booking, form, copy, google, lhd, elsewhere } = d;
  return (
  <LegalPage title="Privacy" updated={d.updated}>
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
            answers {LEGAL.formAnswers ? `(${LEGAL.formAnswers})` : 'to its questions'} and the page you were on to us,
            and emails you a short note that it arrived. It does not keep a copy itself
            {copy
              ? '; it also passes one copy to this site, so we see your message in our admin next to any orders under the same email.'
              : '.'}{' '}
            The conversation then lives in our mailbox and yours.
          </li>
        )}
        <li>
          <strong>Reviews (the Guest Book):</strong> about a week after your order is delivered or picked up, we email
          you once with a private link to review it. If you do, we keep your star ratings, your comments, and whether
          you said we may quote you. Your review is public on the site with your first name and last initial (for
          example &ldquo;Avery R.&rdquo;) and &ldquo;verified buyer&rdquo;, never your email or full name. We feature a
          review on the home page or social media only if you ticked &ldquo;You may quote me&rdquo;. You can change
          your review from the same link for 90 days after delivery, and ask us to delete it at any time.
          We may also email you once with a link to review us on Google: with that review request, the day after a class
          you booked, or after you have been in touch with us. Everyone gets the same email, whatever they thought, and
          nothing is offered for a review. A review you write on Google is covered by Google&rsquo;s privacy policy.
        </li>
        {mail && (
          <li>
            <strong>Email list:</strong> if you sign up for our emails, your email address, the page you signed up on,
            and when you signed up and confirmed. You join only by clicking the link in the confirmation email we send
            you; an address that is not confirmed within {NEWSLETTER_CONFIRM_TTL_DAYS} days is deleted. We keep a confirmed
            address until you leave the list, with the link in that email or by asking us.
          </li>
        )}
        {booking && (
          <li>
            <strong>Class bookings:</strong> your name, email, phone (optional), the class and its dates, how many seats,
            and for a booking paid online, Stripe&rsquo;s payment reference. You get a private link to your booking: anyone
            with it can see and cancel the booking, so keep it to yourself. If a class has an online link (for example Zoom
            or a live stream), only people who booked see it, and joining happens on that service, under its own privacy
            policy. If you join a waiting list, we keep your name, email and the date you want until a seat frees up or the
            date has begun.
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
          account-deletion{mail ? ', email-list' : ''}{booking ? ', class-booking' : ''} and checkout requests are counted per IP address (sign-in attempts also per email, stored only
          as a one-way hash); these counters are deleted by our daily cleanup once they are more than 2 hours old, so one can stay for up to about a day.
          If many people share one network (for example a school), the limits can briefly block requests such as checkout; the form then tells you roughly how long to wait.
          If you request a password reset, we also store the full IP address of the request with the reset record.
        </li>
        <li>
          <strong>Your cart</strong> is kept in your own browser (local storage), not on our servers, until you check out.
        </li>
        <li>
          <strong>Visit counts:</strong> how many times each page is loaded each day, and where visits came from: the name of
          the website that linked here (for example instagram.com, never the page you were on) and the campaign words in a link
          we shared (utm_source, utm_medium, utm_campaign). Nothing about you is kept with them: no cookie, IP address, browser
          or device. The counts are deleted after {VIEWS_KEEP_DAYS} days.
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
      <p>Your cart is kept in your browser&rsquo;s local storage, not in a cookie, and never leaves your device until you check out.</p>
  
      <h2>How we use it</h2>
      <p>
        {w.howWeUse}
        {mail && ' If you join our email list, also to send you the emails you signed up for.'}
        {booking && ' If you book a class, also to hold your seats, email you about the booking (including a reminder the day before), and refund you when you cancel in time.'}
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
        {mail && (
          <li><strong>An email service</strong>: only if you join our email list. We may use one to send the emails; it gets your address only for that.</li>
        )}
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
        The cleanup also deletes visit counts and email log entries older than 90 days, password-reset records one day after they expire, abuse counters once they are more than 2 hours old, and data requests made on the form that were never confirmed (the link expires after 24 hours).
        The log of data requests is kept for 2 years after we answer a request, then deleted; requests we have not answered yet are not deleted.
        {' '}
        {booking && <>Class bookings paid at the class lose your name, email and phone {RETENTION_DAYS.bookingsUnpaid} days after the last date; bookings paid online are kept like orders (about {ORDER_RECORD_YEARS} years). A waiting list is deleted once its date has begun. </>}
        {mail && <>Email-list sign-ups that are never confirmed are deleted {NEWSLETTER_CONFIRM_TTL_DAYS} days after the confirmation email; a confirmed address stays until you leave the list. </>}
        It runs automatically once a day; if a run fails, data can stay a little longer, so we do not promise exact dates.
        {' '}
        {copy && (
          <>
            The site&rsquo;s copy of a message sent through {w.formName} is deleted after {RETENTION_DAYS.contactMessages} days; the emailed copy stays in our mailbox for as long as we need it to handle your request.{' '}
          </>
        )}
        We may keep short private notes about you in our admin (for example, what you asked for and when we replied); they are deleted with the rest of your data if you ask, and {RETENTION_DAYS.orphanContactNotes} days after they were written once we hold nothing else about you.
        Reviews stay in the Guest Book until you ask us to delete them or delete your account, which deletes them at once.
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
        you type your account email to confirm, and it deletes any password you set here, {google ? 'Google sign-in link, ' : ''}phone number, saved address, password-reset records, our email
        log entries for your address, {copy ? 'the site’s copies of your messages ' : ''}{mail ? 'your place on our email list ' : ''}{booking ? 'the name, email and phone on your class bookings ' : ''}and our private notes about you, and replaces the account with an empty &ldquo;Deleted customer&rdquo; record so your
        orders stay intact. You are signed out. This deletes your account on this site only, not any account you use to sign in elsewhere. {elsewhere && <>If you sign in again later with {elsewhere}, we make a new, empty account. </>}
        If you can no longer sign in at all{lhd && <> (for example you only used LeftHandDev and have closed that account)</>}, email {LEGAL.supportEmail}: once we have checked the request comes from that address, we delete the record by hand in the same way, within the 45 days above.
      </p>
      <p>
        <strong>What we keep.</strong> Orders and their {w.items}, totals and dates, tracking and the Stripe payment reference,
        linked to the emptied record (about {ORDER_RECORD_YEARS} years, for tax and accounting). We remove your name, email
        and order notes from them, but the shipping address is free text you typed at checkout and may include your name.
        It is removed immediately from cancelled and fully refunded orders, from orders that were never paid and from orders last updated more than 30 days ago; on more recent orders it stays until 30 days after the order&rsquo;s last update (to cover damage reports and delivery problems), then our daily cleanup removes it.
        Your entry in the data-request log has your email, details and our note removed. Payment
        records are held by Stripe under its own policy.
        Our email provider (Cloudflare) keeps its own record of emails it delivered for us, and emails already delivered stay in your inbox.
        Backups may hold deleted data until they are replaced.
        We can&rsquo;t delete an account while it has an order still in progress or a checkout awaiting payment (started in the last 48 hours){booking ? ', or a class booked that is still to come' : ''}; email us and we&rsquo;ll sort it out.
      </p>
      <p>
        <strong>Without an account</strong> (guest orders), use the data request form or email {LEGAL.supportEmail}. We
        delete our email log entries for your address, {copy ? 'the site’s copies of your messages ' : ''}{mail ? 'your place on our email list ' : ''}{booking ? 'the name, email and phone on your class bookings ' : ''}and our private notes about you, blank the email, details and note in the data-request log,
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
