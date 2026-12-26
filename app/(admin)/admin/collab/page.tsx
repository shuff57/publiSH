import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import CollabBoard from '@/components/owner/CollabBoard';
import { currentOwner } from '@/lib/publish-owner';
import { blockableMakers, blockedMakers, postCount, reportedPosts } from '@/lib/collab';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Collab', robots: { index: false, follow: false } };

// publiSH's own Collab tab (lib/collab.ts): the owner only. Reported posts with Restore and Delete, and the makers
// blocked from the board with Unblock, and a list to block any listed maker (an abusive replier too).
export default async function CollabAdminPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!site().showcase) notFound();
  const owner = await currentOwner((await headers()).get('cookie'));
  if (!owner) redirect('/admin');
  const q = (await searchParams) ?? {};
  const db = getD1();
  const [reported, blocked, blockable, total] = await Promise.all([
    reportedPosts(db).catch(() => null),
    blockedMakers(db).catch(() => null),
    blockableMakers(db).catch(() => []),
    postCount(db).catch(() => 0),
  ]);
  return <CollabBoard owner={owner} reported={reported} blocked={blocked} blockable={blockable} total={total} did={typeof q.did === 'string' ? q.did : undefined} error={typeof q.error === 'string'} />;
}
