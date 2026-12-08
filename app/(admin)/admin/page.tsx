import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { OwnerSignIn, OwnerSites, ownerError } from '@/components/owner/OwnerAdmin';
import { publishLhdConfig } from '@/lib/publish-lhd';
import { publishLoginEnv } from '@/lib/publish-login';
import { currentOwner, ownerSecret } from '@/lib/publish-owner';
import { ownerSiteRows, reachability } from '@/lib/publish-owner-sites';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return site().showcase ? { title: 'Owner', robots: { index: false, follow: false } } : {};
}

// A hosted site: the admin layout checks the session; the admin home is the pieces list.
// publiSH's own site (showcase): the platform owner's page (lib/publish-owner.ts).
export default async function AdminRootPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!site().showcase) redirect('/admin/pieces');
  const q = (await searchParams) ?? {};
  const code = typeof q.error === 'string' ? q.error : undefined;
  const owner = await currentOwner((await headers()).get('cookie'));
  if (!owner) {
    const ready = Boolean(ownerSecret() && publishLhdConfig(publishLoginEnv()));
    return <OwnerSignIn error={ownerError(code)} notice={q.signed_out ? 'Signed out.' : undefined} ready={ready} />;
  }
  const rows = ownerSiteRows();
  const reach = await reachability(rows);
  return <OwnerSites owner={owner} rows={rows} reach={reach} error={ownerError(code)} />;
}
