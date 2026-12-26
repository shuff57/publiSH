import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import JoinForm from '@/components/showcase/JoinForm';
import PublishChrome from '@/components/showcase/PublishChrome';
import { makersLink } from '@/lib/makers-menu';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { site } from '@/lib/site';
import { themeCss } from '@/lib/site-theme';

// publiSH's invite-only intake (lib/join.ts). A page of publiSH's own site only: on any other site /join does
// not exist. The invite code is in the link's #fragment, so this server never sees it (the form reads it, takes
// it out of the address bar, and sends it in a POST body). Never cached, indexed or referred (lib/showcase.ts
// withJoinHeaders), and the visitor counter is not loaded on it (withShowcaseAnalytics).
export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return site().showcase ? { title: 'Your site', robots: { index: false, follow: false }, referrer: 'no-referrer' } : {};
}

export default async function JoinPage() {
  if (!site().showcase) notFound();
  return (
    <>
      {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
      <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
      <PublishChrome current="/join" makers={await makersLink()}>
        <JoinForm />
      </PublishChrome>
    </>
  );
}
