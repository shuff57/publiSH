import type { Metadata } from 'next';
import BuiltPage from '@/components/site-sections/BuiltPage';
import PublishChrome from '@/components/showcase/PublishChrome';
import PublishLogin from '@/components/showcase/PublishLogin';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { site } from '@/lib/site';
import { themeCss } from '@/lib/site-theme';
import { passwordLoginAllowed } from '@/lib/auth/grace';
import { isLhdAuthEnabled } from '@/lib/auth/lefthanddev';
import { publishLhdConfig } from '@/lib/publish-lhd';
import { publishLoginEnv } from '@/lib/publish-login';
import LoginClient from './LoginClient';

// Laid out in Admin → Pages → Sign in; the form itself is fixed.
export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  // publiSH's one login page (lib/publish-login.ts): out of search results and the sitemap.
  if (site().showcase) return { title: 'Log in', robots: { index: false, follow: true } };
  return { title: 'Sign in' };
}

export default async function LoginPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  // Which sign-ins are on is decided here, on the server, per request: the grace switch (PASSWORD_LOGIN)
  // and whether the LeftHandDev client is set up (no button that goes nowhere).
  const passwordLogin = passwordLoginAllowed();
  if (site().showcase) {
    const error = (await searchParams)?.error;
    return (
      <>
        {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
        <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
        <PublishChrome current="/login">
          <PublishLogin passwordLogin={passwordLogin} lhdReady={publishLhdConfig(publishLoginEnv()) !== null} error={typeof error === 'string' ? error : undefined} />
        </PublishChrome>
      </>
    );
  }
  return (
    <BuiltPage pageKey="login" title="Sign in">
      <LoginClient passwordLogin={passwordLogin} lhdReady={isLhdAuthEnabled()} />
    </BuiltPage>
  );
}
