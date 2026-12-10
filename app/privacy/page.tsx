import Link from 'next/link';
import LegalPage from '@/components/LegalPage';
import BuiltPage from '@/components/site-sections/BuiltPage';
import PublishChrome from '@/components/showcase/PublishChrome';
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

export const metadata = { title: 'Privacy' };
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
        <PublishChrome current="/privacy">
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
        Our own staff can open the admin of any site we host, and the data behind it, to build, run and support it, so
        they can see what that site&rsquo;s own admin shows, such as its orders and customer records. Staff sign in for
        this on our <Link href="/admin">staff page</Link> with a LeftHandDev account in a group kept for the platform&rsquo;s
        owners, and a cookie holds that sign-in for up to 8 hours.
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
        site, to run it. Answers to an invite page, and the invite itself, are deleted 90 days after they were made
        (sooner, once your site is built), whether or not we went ahead. The security counters are deleted after about
        two days, the sign-in cookie after 10 minutes, and our staff&rsquo;s sign-in cookie after 8 hours. The cleanup runs once a day; if a run fails, data can stay a little longer.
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
