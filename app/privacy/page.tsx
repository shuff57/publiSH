import Link from 'next/link';
import LegalPage from '@/components/LegalPage';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { LEGAL } from '@/lib/legal';
import { ORDER_RECORD_YEARS, RETENTION_DAYS } from '@/lib/retention';

export const metadata = { title: 'Privacy' };
// Laid out in Admin → Pages; the policy text itself stays as written here.
export const dynamic = 'force-dynamic';

export default function PrivacyPage() {
  return (
    <BuiltPage pageKey="privacy" title="Privacy">
      <LegalPage title="Privacy" updated={LEGAL.privacyUpdated}>
        <p>
          This explains what {LEGAL.businessName} collects when you use this site and what we do with it. We do not
          sell or share your personal information for advertising.
        </p>

        <h2>What we collect</h2>
        <ul>
          <li>
            <strong>Orders:</strong> your name, email, phone number (optional), shipping address or the name an order is
            held under for pickup, the pieces you chose (finish, size and any personalized text you typed), your note to
            the maker, and the order history.
          </li>
          <li>
            <strong>Payments:</strong> card details go straight to Stripe; we never see or store your card number. We
            keep Stripe&rsquo;s payment reference with your order. If you choose to save your details with Link
            (Stripe&rsquo;s fast checkout), Link stores them under Stripe&rsquo;s own privacy policy, and the next time
            you pay on any Link-enabled site Stripe can fill them in after a one-time code.
          </li>
          <li>
            <strong>Accounts (optional):</strong> name, email and a securely hashed password, or your Google account email
            if you sign in with Google.
          </li>
          <li>
            <strong>Bespoke and repair requests:</strong> the form on <Link href="/custom">Bespoke</Link> is run by our web
            developer&rsquo;s shared contact service (Left Hand Dev, on Cloudflare). It emails your name, email, message,
            answers (topic, budget, date) and the page you were on to us, and emails you a short note that it arrived. It
            does not keep a copy; the conversation then lives in our mailbox and yours.
          </li>
          <li>
            <strong>Reviews (the Guest Book):</strong> about a week after your order is delivered or picked up, we email
            you once with a private link to review it. If you do, we keep your star ratings, your comments, and whether
            you said we may quote you. Your review is public on the site with your first name and last initial (for
            example &ldquo;Avery R.&rdquo;) and &ldquo;verified buyer&rdquo;, never your email or full name. We feature a
            review on the home page or social media only if you ticked &ldquo;You may quote me&rdquo;. You can change
            your review from the same link for 90 days after delivery, and ask us to delete it at any time.
          </li>
          <li>
            <strong>Data requests:</strong> if you ask for a copy, correction or deletion of your data, we log your email,
            the request type, any details you gave, the dates and our note on how we answered it, so we can meet the 45-day
            response time.
            If you use the form at /privacy/request, what you typed is stored while we wait for you to click the confirmation link we email you, and is deleted by our daily cleanup once the link has expired after 24 hours (so an unclicked request can be kept for up to about two days; see Retention).
            Anyone can type an address into this form, so you may receive a link you did not ask for: ignore it and nothing is done.
          </li>
          <li>
            <strong>Security records:</strong> to slow down abuse, sign-in, sign-up, password-reset, data-request,
            account-deletion and checkout requests are counted per IP address (sign-in attempts also per email, stored only
            as a one-way hash); these counters are deleted once they are more than 2 hours old.
            If many people share one network (for example a school), the limits can briefly block requests such as checkout; the form then tells you roughly how long to wait.
            If you request a password reset, we also store the full IP address of the request with the reset record.
          </li>
          <li>
            <strong>Your cart</strong> is kept in your own browser (local storage), not on our servers, until you check out.
          </li>
        </ul>

        <h2 id="cookies">Cookies and tracking</h2>
        <p>
          We do not use analytics, advertising or tracking cookies, and we do not track you across other sites. The only
          cookies are the ones the site needs to work:
        </p>
        <ul>
          <li><strong>Sign-in:</strong> if you sign in (or open the sign-in page), cookies that keep you signed in and protect the form. They are not set if you never sign in.</li>
          <li><strong>Payment:</strong> on the checkout page, Stripe sets cookies to prevent fraud, and Link uses its own if you choose it. These are covered by Stripe&rsquo;s privacy policy.</li>
          <li><strong>Security:</strong> our host, Cloudflare, may set a short-lived cookie to tell people from bots.</li>
          <li><strong>Videos:</strong> a page may show a video from YouTube or Vimeo. Nothing is loaded from them until you press play. Pressing play loads their player (YouTube&rsquo;s privacy-enhanced mode, or Vimeo with &ldquo;do not track&rdquo;), which then receives your IP address and may store data in your browser under their own privacy policies.</li>
          <li><strong>Maps:</strong> a page may show where a place is. Nothing is loaded for the map until you press &ldquo;Show map&rdquo;. Pressing it loads the map pictures from OpenFreeMap, which then receives your IP address; it sets no cookies. The &ldquo;Open the map&rdquo; link goes to OpenStreetMap only if you follow it.</li>
        </ul>
        <p>Your cart is kept in your browser&rsquo;s local storage, not in a cookie, and never leaves your device until you check out.</p>

        <h2>How we use it</h2>
        <p>
          To make, ship or hand over your order, email you about it, answer bespoke and repair requests and questions, run
          accounts, prevent fraud, and meet tax and legal obligations.
        </p>

        <h2>Who we share it with</h2>
        <ul>
          <li><strong>Stripe</strong>: payment processing and, if you use it, Link.</li>
          <li><strong>Cloudflare</strong>: hosting, database, image storage, security and sending our emails.</li>
          <li><strong>Left Hand Dev</strong>, our web developer: runs the site and the contact form service for us.</li>
          <li><strong>YouTube (Google) and Vimeo</strong>: only if you press play on a video.</li>
          <li><strong>OpenFreeMap</strong>: only if you press &ldquo;Show map&rdquo; on a map.</li>
          <li><strong>Google</strong>: optional sign-in only. Our fonts are hosted on our own servers, so loading them does not send your IP address to Google.</li>
          <li><strong>Shipping carriers</strong>: your name and address, to deliver your order.</li>
          <li>Authorities, where the law requires it.</li>
        </ul>

        <h2>Retention</h2>
        <p>
          We keep order records (pieces, options, totals, dates, payment reference) for about {ORDER_RECORD_YEARS} years
          for tax and accounting; after that, our daily cleanup clears the shipping address, notes and order link from
          them, but the order rows themselves are not deleted.
          The cleanup also deletes email log entries older than 90 days, password-reset records one day after they expire, abuse counters once they are more than 2 hours old, and data requests made on the form that were never confirmed (the link expires after 24 hours).
          The log of data requests is kept for 2 years after we answer a request, then deleted; requests we have not answered yet are not deleted.
          It runs automatically once a day; if a run fails, data can stay a little longer, so we do not promise exact dates.
          Messages sent through the bespoke request form are kept in our mailbox for as long as we need them to handle your request.
          Reviews stay in the Guest Book until you ask us to delete them or delete your account, which deletes them at once.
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
          it deletes your password, Google sign-in link, phone number, saved address, password-reset records and our email
          log entries for your address, and replaces the account with an empty &ldquo;Deleted customer&rdquo; record so your
          orders stay intact.
        </p>
        <p>
          <strong>What we keep.</strong> Orders and their pieces, totals and dates, tracking and the Stripe payment reference,
          linked to the emptied record (about {ORDER_RECORD_YEARS} years, for tax and accounting). We remove your name, email
          and order notes from them, but the shipping address is free text you typed at checkout and may include your name.
          It is removed immediately from cancelled and fully refunded orders, from orders that were never paid and from orders last updated more than 30 days ago; on more recent orders it stays until 30 days after the order&rsquo;s last update (to cover damage reports and delivery problems), then our daily cleanup removes it.
          Your entry in the data-request log has your email, details and our note removed. Payment
          records are held by Stripe under its own policy.
          Our email provider (Cloudflare) keeps its own record of emails it delivered for us, and emails already delivered stay in your inbox.
          Backups may hold deleted data until they are replaced.
          We can&rsquo;t delete an account while it has an order still in progress or a checkout awaiting payment (started in the last 48 hours); email us and we&rsquo;ll sort it out.
        </p>
        <p>
          <strong>Without an account</strong> (guest orders), use the data request form or email {LEGAL.supportEmail}. We
          delete our email log entries for your address, blank the email, details and note in the data-request log,
          replace the customer record created at checkout (name, email, phone, address) with an empty &ldquo;Deleted customer&rdquo; record, clear order notes and the order link, and clear the shipping address on the same schedule as above.
          As with an account, we can&rsquo;t do this while you have an order still in progress.
        </p>

        <h2>Children</h2>
        <p>This site is not directed to children under 13 and we do not knowingly collect their data.</p>

        <h2>Security</h2>
        <p>We use encryption in transit, hashed passwords and access controls, but no system is perfectly secure.</p>

        <h2>Changes and contact</h2>
        <p>
          We will post updates here with a new date. Contact: {LEGAL.businessName}, {LEGAL.supportEmail}.
        </p>
      </LegalPage>
    </BuiltPage>
  );
}
