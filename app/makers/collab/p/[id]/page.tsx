import type { Metadata } from 'next';
import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { boardIdentity, collabBucket } from '@/lib/collab-wiring';
import { boardAccess, viewPost } from '@/lib/collab';
import { MakersShell, makersStyles as mk } from '@/components/showcase/Makers';
import { makersLink } from '@/lib/makers-menu';
import { BOARD, BoardHead, Gate, Notes, OwnTools, PostView, ReplyForm, ReportForm } from '@/components/showcase/Collab';
import styles from '@/components/showcase/Collab.module.css';

// One idea on the makers' collab board (lib/collab.ts). The poster edits, closes or deletes it here; anyone else on
// the board replies by email or reports it. Signed-out, pending, hidden and blocked visitors get only the sign-in
// prompt, and a post they may not see is the same 404 as one that doesn't exist.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Collab board', robots: { index: false, follow: false } };

type Props = { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

export default async function CollabPostPage({ params, searchParams }: Props) {
  if (!site().showcase) notFound();
  const db = getD1();
  const access = await boardAccess(db, await boardIdentity(db, (await headers()).get('cookie')));
  if (access.state !== 'in') {
    return (
      <MakersShell makers={await makersLink()}>
        <div className={mk.wrap}>
          <BoardHead />
          <Gate access={access} />
        </div>
      </MakersShell>
    );
  }
  const id = Number((await params).id);
  const post = await viewPost(db, access.maker, id);
  if (!post) notFound();
  const q = (await searchParams) ?? {};
  const error = one(q.error);
  const own = post.makerId === access.maker.id;
  return (
    <MakersShell makers={await makersLink()}>
      <div className={mk.wrap}>
        <p className={mk.back}>
          <Link href={BOARD}>← Collab board</Link>
        </p>
        <div className={styles.layout}>
          <div>
            <Notes did={one(q.did)} error={error} />
            <PostView p={post} />
          </div>
          <div className={styles.side}>
            {own ? (
              <OwnTools p={post} photos={!!collabBucket()} editOpen={!!error && error !== 'own'} />
            ) : (
              <>
                <ReplyForm p={post} />
                <ReportForm p={post} />
              </>
            )}
          </div>
        </div>
      </div>
    </MakersShell>
  );
}
