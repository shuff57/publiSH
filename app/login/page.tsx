import type { Metadata } from 'next';
import BuiltPage from '@/components/site-sections/BuiltPage';
import PublishChrome from '@/components/showcase/PublishChrome';
import { makersLink } from '@/lib/makers-menu';
import PublishLogin from '@/components/showcase/PublishLogin';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { configuredSite, site, takesHandoff } from '@/lib/site';
import { themeCss } from '@/lib/site-theme';
import { passwordLoginAllowed } from '@/lib/auth/grace';
import { isLhdAuthEnabled } from '@/lib/auth/lefthanddev';
import { handoffSecret } from '@/lib/auth/handoff';
import { hasCustomers, publishLoginUrlFor } from '@/lib/sign-in-status';
import { publishLhdConfig } from '@/lib/publish-lhd';
import { publishLoginEnv } from '@/lib/publish-login';
import LoginClient from './LoginClient';
import { CHOICES_COOKIE, loginSiteOrigins, readChoices, readProvisioned } from '@/lib/publish-login-sites';
import { cookies } from 'next/headers';
import { getD1 } from '@/lib/db';

// Laid out in Admin → Pages → Sign in; the form itself is fixed.
export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  // publiSH's one login page (lib/publish-login.ts): out of search results and the sitemap.
  if (site().showcase) return { title: 'Log in', robots: { index: false, follow: true } };
  return { title: 'Sign in' };
}

/** publiSH's login page: the sites to choose from (a short cookie from LeftHandDev's way back), each checked here. */
async function serverChoices() {
  const value = (await cookies()).get(CHOICES_COOKIE)?.value;
  if (!value) return null;
  const list = readChoices(value, loginSiteOrigins(publishLoginEnv(), await readProvisioned(getD1())));
  return list.length ? list : null;
}

export default async function LoginPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  // Which sign-ins are on is decided here, on the server, per request: the grace switch (PASSWORD_LOGIN)
  // and whether the LeftHandDev client is set up (no button that goes nowhere).
  const passwordLogin = passwordLoginAllowed();
  if (site().showcase) {
    const q = await searchParams;
    const choices = await serverChoices();
    // Back from LeftHandDev with several sites, but no list to show (cleared once shown, two minutes old, or dropped).
    const error = q?.error ?? (q?.choose && !choices ? 'choices_expired' : undefined);
    return (
      <>
        {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
        <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
        <PublishChrome current="/login" makers={await makersLink()}>
          <PublishLogin passwordLogin={passwordLogin} lhdReady={publishLhdConfig(publishLoginEnv()) !== null} error={typeof error === 'string' ? error : undefined} initialChoices={choices} />
        </PublishChrome>
      </>
    );
  }
  return (
    <BuiltPage pageKey="login" title="Sign in">
      {/* `customers` is the config's: the owner's classes switch never takes a way of signing in away.
          No LeftHandDev button of its own, but publiSH can hand people here (publishLogin + the shared secret): the
          button goes to publiSH's one login page, which signs them in and sends them back (lib/sign-in-status.ts). */}
      <LoginClient passwordLogin={passwordLogin} lhdReady={isLhdAuthEnabled()} publishLoginUrl={publishLoginUrlFor({ lhdOwn: isLhdAuthEnabled(), publishLogin: takesHandoff(), handoffSecret: handoffSecret(), customers: hasCustomers(configuredSite()) })} />
    </BuiltPage>
  );
}
