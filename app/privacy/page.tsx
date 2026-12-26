import Link from 'next/link';
import LegalPage from '@/components/LegalPage';
import { isDropStore } from '@/lib/storefront';
import BuiltPage from '@/components/site-sections/BuiltPage';
import PublishChrome from '@/components/showcase/PublishChrome';
import { makersLink } from '@/lib/makers-menu';
import { getD1 } from '@/lib/db';
import { LEGAL } from '@/lib/legal';
import { PLATFORM_POLICY_UPDATED, policyDate } from '@/lib/privacy-kinds';
import { getSitePolicy, previewKind } from '@/lib/privacy-policy';
import { editedPolicy } from '@/components/policies/EditedPolicy';
import { PrivacyBody, loadPrivacyData } from '@/components/policies/PrivacyBody';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { site } from '@/lib/site';
import { themeCss } from '@/lib/site-theme';
import { passwordLoginAllowed } from '@/lib/auth/grace';
import { canonicalAlternates } from '@/lib/canonical';

export async function generateMetadata() {
  return { title: isDropStore(site()) ? 'Privacy Policy' : 'Privacy', ...(await canonicalAlternates('/privacy')) };
}
// Laid out in Admin → Pages; the policy text itself stays as written here.
export const dynamic = 'force-dynamic';

// The platform owner writes these policies (decided 2026-12-07). Every hosted site gets the site policy
// below in the wording for its kind of business (lib/privacy-kinds.ts, switched by the Home template it
// publishes), with the parts it really has: the contact form, its copy in Admin → Contacts, Google
// sign-in. Orders, payments, accounts, reviews and data requests are in every site's build, so they are
// in every site's policy. publiSH's own site (showcase) has its own policy, further down.

export default async function PrivacyPage({ searchParams }: { searchParams?: Promise<{ pack?: string }> }) {
  if (site().showcase) {
    return (
      <>
        {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
        <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
        <PublishChrome current="/privacy" makers={await makersLink()}>
          <PlatformPrivacy />
        </PublishChrome>
      </>
    );
  }
  const db = getD1();
  // Admin → Policies: an admin can read any pack's wording here (?pack=food) before choosing it.
  const preview = await previewKind((await searchParams)?.pack);
  if (!preview) {
    const edited = await editedPolicy(db, 'privacy');
    if (edited) return edited;
  }
  const data = await loadPrivacyData(db, await getSitePolicy(db), preview);
  return (
    <BuiltPage pageKey="privacy" title="Privacy">
      <PrivacyBody {...data} />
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
          <strong>Invited sign-ups:</strong> if we send you a private invite link, the page it opens asks for your
          business name, email, the kind of business, what you sell or offer, a tone you like, your city, opening hours
          and whether you own a domain. We store your answers on our own database (on Cloudflare) so we can read them
          and build your site. Only we see them. Once your site exists they are moved into your site&rsquo;s own set of
          answers and removed from here; only your business name stays, in our list of hosted sites, as the name of your site. We get an email saying a request arrived (your business name and kind, nothing else). The invite code is kept only as a one-way scramble, and works once.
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
          <strong>Free cards on the makers market:</strong> to make a card on <Link href="/makers">the makers market</Link>,
          you give your email, the card&rsquo;s words (your name or shop&rsquo;s name, craft, town, a few lines, how
          it&rsquo;s made and the links to your shop and pieces) and photos of your pieces. Your email is only for
          sending you sign-in links: it is never shown on the market, and only we see it, next to your card on our
          staff page. We send each link by email (through Cloudflare) and keep a record that it was sent for a day. The
          link is kept only as a one-way scramble, works once, and runs out after 15 minutes. The card&rsquo;s words and
          photos are stored on our own database and storage (on Cloudflare) and kept until you delete the card. They are
          shown on the market only while we have approved the card; until then, only you and we (on our staff page, to
          check them before approving) can see the card&rsquo;s photos, and a photo the card doesn&rsquo;t use only you
          can see. If you add photos but never save a card, they and your email are deleted
          within about two days. Deleting (on your card&rsquo;s page, saved or not) removes the card, its photos and your
          email at once; a photo that was on the market may still show from a browser&rsquo;s cache for up to an
          hour after it is removed. Nothing on a card is ever sent to an AI.
        </li>
        <li>
          <strong>The makers&rsquo; collab board:</strong> makers listed in our directory can sign in to a private board
          and post ideas for pieces to make together. They sign in with the same emailed link as a free card, sent to the
          address on their card or, for a shop we host, the address we keep for the shop. We keep each post (its title, a few lines, the crafts wanted, an
          optional photo, whether it is open, and who posted it). Only makers signed in to the board see posts, and only
          while the poster is listed; nothing about them is public or shown to search engines. When a maker answers a post,
          we email the poster their message, their shop&rsquo;s name and link, and their email address (so the poster can
          write back). We don&rsquo;t keep the message itself, only who answered which post and when, to stop abuse. If a
          maker reports a post, we keep who reported it so we can look at it, and we get an email saying a post was
          reported (no names and nothing from the post). Our email log keeps the poster&rsquo;s address and the time
          each answer was emailed.
        </li>
        <li>
          <strong>&ldquo;Made together&rdquo; credits:</strong> when a listed maker credits another on a piece, we keep the two makers and the piece (its name, link and, for a hosted shop, a copy of its main photo, taken from that shop&rsquo;s own site), and email the partner (from us, without showing either address to the other) to say yes or no; nothing shows until they do. Our email log keeps the partner&rsquo;s address for 30 days. A request nobody answers, or that is declined, is deleted after 30 days, and so is a credit the partner removes (kept that long only so the same piece can&rsquo;t be asked again at once); a credit is hidden while either maker is off the market, and deleted with its photo when the seller removes it, when either maker deletes their card, or when either has been off the market for 90 days. When the seller takes the piece off their shop, the credit is hidden at once and deleted with its photo once it has been gone from their shop for 7 days in a row (we check each shop daily, in case its own message doesn&rsquo;t reach us); if the piece comes back before then, so does the credit. Each hosted shop keeps a copy of the credits&rsquo; names and pieces that concern it, to show on its own pages; that copy is refreshed from us at most hourly and emptied once it is three days old.
        </li>
        <li>
          <strong>Trying the editor:</strong> the Try it panel and the sample editor run in your browser. What you
          change is kept in your browser&rsquo;s local storage, not on our servers. If you use Ask AI there, the sample
          page and the instruction you typed are sent to our AI provider to make the change, so please don&rsquo;t type
          personal details into it. Since December 11, 2026 we send it with a zero-data-retention setting: the provider
          uses it only for that answer, doesn&rsquo;t keep what you sent and doesn&rsquo;t train on it.
        </li>
        <li>
          <strong>Security records:</strong> to slow down abuse, sign-in attempts, card sign-in links and Ask AI requests
          are counted per IP address, and card sign-in links also per email address (kept as a one-way scramble). Our daily cleanup deletes these counters once they are more than two days old.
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
        <li><strong>Card sign-in:</strong> if you use a sign-in link for a free card, a cookie keeps you signed in to your card for up to 2 hours.</li>
        <li><strong>Staff sign-in:</strong> a cookie holds our staff&rsquo;s sign-in on the staff page for up to 8 hours. Visitors never get it.</li>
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
      <p>
        A site we host may show its visitors one of two versions of part of a page, picked at random each time the page
        loads, to see which one gets more clicks. Nothing is stored in the visitor&rsquo;s browser for this and nothing
        about who they are is kept: only daily totals of page loads and clicks for each version, deleted 90 days after
        the test ends.
      </p>
      <p>
        We don&rsquo;t train AI on the work of the businesses we host, and we don&rsquo;t sell or license it to anyone
        for that. Every site we host asks known AI training crawlers to stay away in its robots.txt file, and turns away
        the ones that say who they are, unless the site&rsquo;s owner switches that off. This site always does the same
        on its makers pages. A robots.txt file is a request the big AI companies say they follow; a scraper that hides
        what it is can still copy a public page. If a
        site&rsquo;s owner uses Ask AI in their admin, what they send goes to our AI provider only to do that task, with
        the same zero-data-retention setting (since December 11, 2026).
      </p>
      <p>
        Our own staff can open the admin of any site we host, and the data behind it, to build, run and support it, so
        they can see what that site&rsquo;s own admin shows, such as its orders and customer records. Staff sign in for
        this on our <Link href="/admin">staff page</Link> with a LeftHandDev account in a group kept for the platform&rsquo;s
        owners, and a cookie holds that sign-in for up to 8 hours.
      </p>

      <h2>Who we share it with</h2>
      <ul>
        <li><strong>Cloudflare</strong>: hosting, security, visitor counts, and the email the contact service sends.</li>
        <li><strong>Our AI provider</strong>: only what is sent with Ask AI, in the sample editor or a site&rsquo;s admin, to do that task. Since December 11, 2026 it doesn&rsquo;t keep what is sent or train on it.</li>
        <li><strong>DataForSEO</strong>: for sites with SEO tracking, the site&rsquo;s address, its search phrases and a competitor&rsquo;s address, to check where they rank on Google. These are business details only: nothing about the site&rsquo;s visitors or customers.</li>
        <li><strong>Other makers on the collab board</strong>: your posts, and when you answer one, your message, your shop&rsquo;s name and link, and your email address go to that post&rsquo;s maker.</li>
        <li><strong>The sites we host that use this sign-in page</strong>: who you are, so the one you manage can let you in.</li>
        <li>Authorities, where the law requires it.</li>
      </ul>

      <h2>Retention</h2>
      <p>
        Emails from the request form stay in our mailbox for as long as we need them to answer you and, if we build your
        site, to run it. Answers to an invite page, and the invite itself, are deleted 90 days after they were made
        (sooner, once your site is built), whether or not we went ahead. A free card, its photos and your email are kept
        until you delete the card (photos added to no saved card, and the email with them, about a day); its sign-in links are deleted a day after they run out, and its sign-in cookie after
        2 hours. The security counters are deleted after about
        two days, the sign-in cookie after 10 minutes, and our staff&rsquo;s sign-in cookie after 8 hours. On the collab
        board, a post stays until its maker deletes it or until 90 days after they close it, and is deleted with its
        photo, its reports and its record of who answered; the record of who answered a post, and our email log&rsquo;s
        record of each answer, are also deleted 90 days after each answer. A maker whose listing is waiting for approval
        or hidden can&rsquo;t use the board, and their posts stop showing at once; once they have been off the directory
        for 90 days in a row, we delete their posts with their photos. Deleting a free card deletes its posts, their
        photos and our email log&rsquo;s record of answers sent to it at once.
        The cleanup runs once a day; if a run fails, data can stay a little longer.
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
