import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import MakersBoard from '@/components/owner/MakersBoard';
import { currentOwner } from '@/lib/publish-owner';
import { boardMakers } from '@/lib/market';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Makers', robots: { index: false, follow: false } };

// publiSH's own Makers tab (lib/market.ts): the owner only. Every maker on the directory, waiting ones first, with
// Approve and Hide. Nothing shows on /makers until it is approved here.
export default async function MakersPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!site().showcase) notFound();
  const owner = await currentOwner((await headers()).get('cookie'));
  if (!owner) redirect('/admin');
  const q = (await searchParams) ?? {};
  // Copied market cards can still contain real shop links and photos; don't expose them on a test board.
  const scoped = siteContactScope(publishLoginEnv()).active;
  const makers = scoped ? [] : await boardMakers(getD1()).catch(() => null);
  const did = q.did === 'approve' || q.did === 'hide' ? q.did : undefined;
  const id = typeof q.id === 'string' && /^\d{1,12}$/.test(q.id) ? Number(q.id) : undefined;
  return <MakersBoard owner={owner} makers={makers} did={did} id={id} error={typeof q.error === 'string'} scoped={scoped} />;
}
