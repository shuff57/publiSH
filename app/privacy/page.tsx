import Link from 'next/link';
import LegalPage from '@/components/LegalPage';
import BuiltPage from '@/components/site-sections/BuiltPage';
import PublishChrome from '@/components/showcase/PublishChrome';
import { getD1 } from '@/lib/db';
import { LEGAL } from '@/lib/legal';
import { PLATFORM_POLICY_UPDATED, POLICY_WORDING, policyDate, policyUpdated } from '@/lib/privacy-kinds';
import { getSitePolicy } from '@/lib/privacy-policy';
import { listPolicy } from '@/lib/newsletter';
import { NEWSLETTER_CONFIRM_TTL_DAYS, ORDER_RECORD_YEARS, RETENTION_DAYS } from '@/lib/retention';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { site } from '@/lib/site';
import { themeCss } from '@/lib/site-theme';
import { passwordLoginAllowed } from '@/lib/auth/grace';

export const metadata = { title: 'Privacy' };
// Laid out in Admin → Pages; the policy text itself stays as written here.
export const dynamic = 'force-dynamic';

// The platform owner writes these policies (decided 2026-12-07). Every hosted site gets the site policy
// below in the wording for its kind of business (lib/privacy-kinds.ts, switched by the Home template it
// publishes), with the parts it really has: the contact form, its copy in Admin → Contacts, Google
// sign-in. Orders, payments, accounts, reviews and data requests are in every site's build, so they are
// in every site's policy. publiSH's own site (showcase) has its own policy, further down.

/** Google sign-in is on only with both settings (lib/auth/config.ts reads the same two). */
const googleSignIn = () => Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);

export default async function PrivacyPage() {
  if (site().showcase) {
    return (
      <>
        {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
        <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
        <PublishChrome current="/privacy">
          <PlatformPrivacy />
        </PublishChrome>
      </>
    );
  }
  const db = getD1();
  const [policy, list] = await Promise.all([getSitePolicy(db), listPolicy(db)]);
  const w = POLICY_WORDING[policy.kind];
  // The email list's part shows while a page offers the sign-up or anyone is on it (lib/newsletter.ts).
  const mail = list.on;
  const form = Boolean(site().contactForm);
  const copy = form && site().contactCopy === true;
  const google = googleSignIn();
  return (
    <BuiltPage pageKey="privacy" title="Privacy">
      <LegalPage title="Privacy" updated={policyUpdated(policy.kind, policy.switchedAt, list.changedAt)}>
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
            <strong>Accounts (optional):</strong> name, email and a securely hashed password
            {google ? ', or your Google account email if you sign in with Google' : ''}.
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
          </li>
          {mail && (
            <li>
              <strong>Email list:</strong> if you sign up for our emails, your email address, the page you signed up on,
              and when you signed up and confirmed. You join only by clicking the link in the confirmation email we send
              you; an address that is not confirmed within {NEWSLETTER_CONFIRM_TTL_DAYS} days is deleted. We keep a confirmed
              address until you leave the list, with the link in that email or by asking us.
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
            account-deletion{mail ? ', email-list' : ''} and checkout requests are counted per IP address (sign-in attempts also per email, stored only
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
          {w.howWeUse}
          {mail && ' If you join our email list, also to send you the emails you signed up for.'}
        </p>

        <h2>Who we share it with</h2>
        <ul>
          <li><strong>Stripe</strong>: payment processing and, if you use it, Link.</li>
          <li><strong>Cloudflare</strong>: hosting, database, image storage, security and sending our emails.</li>
          <li><strong>Left Hand Dev</strong>, our host: runs this site{form ? ' and the contact form service' : ''} for us.</li>
          <li><strong>YouTube (Google) and Vimeo</strong>: only if you press play on a video.</li>
          <li><strong>OpenFreeMap</strong>: only if you press &ldquo;Show map&rdquo; on a map.</li>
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
          We keep order records (pieces, options, totals, dates, payment reference) for about {ORDER_RECORD_YEARS} years
          for tax and accounting; after that, our daily cleanup clears the shipping address, notes and order link from
          them, but the order rows themselves are not deleted.
          The cleanup also deletes email log entries older than 90 days, password-reset records one day after they expire, abuse counters once they are more than 2 hours old, and data requests made on the form that were never confirmed (the link expires after 24 hours).
          The log of data requests is kept for 2 years after we answer a request, then deleted; requests we have not answered yet are not deleted.
          {' '}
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
          it deletes your password, {google ? 'Google sign-in link, ' : ''}phone number, saved address, password-reset records, our email
          log entries for your address, {copy ? 'the site’s copies of your messages ' : ''}{mail ? 'your place on our email list ' : ''}and our private notes about you, and replaces the account with an empty &ldquo;Deleted customer&rdquo; record so your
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
          delete our email log entries for your address, {copy ? 'the site’s copies of your messages ' : ''}{mail ? 'your place on our email list ' : ''}and our private notes about you, blank the email, details and note in the data-request log,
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

/**
 * publiSH's own site (publish.lefthanddev.com, the showcase Worker): what its pages really do. Its
 * request form (lhd-contact "publish"), the one login page for hosted sites' owners
 * (lib/publish-login.ts, lib/publish-lhd.ts), the editor sandbox and its Ask AI (app/api/sandbox/ai),
 * and Cloudflare's visitor counts, which only this site allows (lib/showcase.ts withShowcaseAnalytics).
 */
function PlatformPrivacy() {
  return (
    <LegalPage title="Privacy" updated={policyDate(PLATFORM_POLICY_UPDATED)}>
      <p>
        publiSH is made and run by {LEGAL.businessName}. This explains what we collect on this site and what we do with
        it, and our part in the websites we host for other businesses. We do not sell or share personal information for
        advertising.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Website requests:</strong> the form on <Link href="/start">Start your site</Link> is run by our shared
          contact service (on Cloudflare). It emails us your name, email, message, your answers (the kind of site, a
          template you liked, budget and timing) and the page you were on, and emails you a short note that it arrived.
          It does not keep a copy itself. The conversation then lives in our mailbox and yours.
        </li>
        <li>
          <strong>Signing in:</strong> the <Link href="/login">Log in</Link> page is for the owners of the sites we host.
          With a LeftHandDev account you sign in on our own sign-in service, which tells this site your verified email
          and which sites you may manage; a cookie holds the sign-in in progress for up to 10 minutes.
          {passwordLoginAllowed()
            ? ' While sites move to LeftHandDev accounts you may sign in with an email and password instead: they are checked by each site we host that uses this page, and are never kept or logged here.'
            : ''}{' '}
          Each of those sites is asked who you are, and the one you manage then signs you in with its own cookie.
        </li>
        <li>
          <strong>Trying the editor:</strong> the Try it panel and the sample editor run in your browser. What you
          change is kept in your browser&rsquo;s local storage, not on our servers. If you use Ask AI there, the sample
          page and the instruction you typed are sent to our AI provider to make the change, so please don&rsquo;t type
          personal details into it.
        </li>
        <li>
          <strong>Security records:</strong> to slow down abuse, sign-in attempts and Ask AI requests are counted per IP
          address. Our daily cleanup deletes these counters once they are more than two days old.
        </li>
      </ul>

      <h2 id="cookies">Cookies and tracking</h2>
      <p>
        We do not use advertising or tracking cookies, and we do not track you across other sites. What this site does
        use:
      </p>
      <ul>
        <li><strong>Visitor counts:</strong> Cloudflare Web Analytics counts visits to these pages. It sets no cookies and does not build a profile of you. The sites we host don&rsquo;t use it.</li>
        <li><strong>Sign-in:</strong> the short-lived cookie above, only if you start signing in with LeftHandDev.</li>
        <li><strong>Security:</strong> our host, Cloudflare, may set a short-lived cookie to tell people from bots.</li>
      </ul>

      <h2>Sites we host</h2>
      <p>
        publiSH hosts websites for other businesses. Each one has its own privacy policy, linked at the foot of its
        pages, and that business decides how the information its customers give it is used. We run those sites for them
        as their service provider: we store and handle their customers&rsquo; information only to run the site, and we
        don&rsquo;t use it for anything of our own. To ask about your data on one of those sites, contact that
        business; its policy says how.
      </p>

      <h2>Who we share it with</h2>
      <ul>
        <li><strong>Cloudflare</strong>: hosting, security, visitor counts, and the email the contact service sends.</li>
        <li><strong>Our AI provider</strong>: only what you send with Ask AI in the sample editor.</li>
        <li><strong>The sites we host that use this sign-in page</strong>: who you are, so the one you manage can let you in.</li>
        <li>Authorities, where the law requires it.</li>
      </ul>

      <h2>Retention</h2>
      <p>
        Emails from the request form stay in our mailbox for as long as we need them to answer you and, if we build your
        site, to run it. The security counters are deleted after about two days, and the sign-in cookie after 10
        minutes. The cleanup runs once a day; if a run fails, data can stay a little longer.
      </p>

      <h2>Your rights</h2>
      <p>
        You can ask us what we hold about you, and to correct or delete it. California residents have these rights under
        the CCPA/CPRA, and we will not treat you differently for using them. Email {LEGAL.supportEmail}. We aim to
        respond within 45 days.
      </p>

      <h2>Children</h2>
      <p>This site is not directed to children under 13 and we do not knowingly collect their data.</p>

      <h2>Security</h2>
      <p>We use encryption in transit and access controls, but no system is perfectly secure.</p>

      <h2>Changes and contact</h2>
      <p>
        We will post updates here with a new date. Contact: {LEGAL.businessName}, {LEGAL.supportEmail}.
      </p>
    </LegalPage>
  );
}
