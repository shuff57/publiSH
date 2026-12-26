import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { boardIdentity, collabBucket } from '@/lib/collab-wiring';
import { boardAccess, boardPosts, myPosts, otherShopsOnAddress } from '@/lib/collab';
import { craftOf, isCraft } from '@/lib/market-crafts';
import { MakersShell, makersStyles as mk } from '@/components/showcase/Makers';
import { makersLink } from '@/lib/makers-menu';
import { BoardHead, CraftFilter, Gate, Notes, PostForm, PostList } from '@/components/showcase/Collab';
import styles from '@/components/showcase/Collab.module.css';

// The makers' collab board (lib/collab.ts): for signed-in approved makers only. Anyone else gets the sign-in prompt
// and nothing about any post. Never indexed or in the sitemap (lib/showcase.ts withCollabHeaders). publiSH's own
// site only: this static folder wins over app/makers/[craft], and on every other site it is a 404.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Collab board', robots: { index: false, follow: false } };

type Props = { searchParams?: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

export default async function CollabBoardPage({ searchParams }: Props) {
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
  const q = (await searchParams) ?? {};
  const craft = isCraft(one(q.craft)) ? (one(q.craft) as Parameters<typeof boardPosts>[2]) : undefined;
  const [posts, mine, others] = await Promise.all([boardPosts(db, access.maker, craft), myPosts(db, access.maker), otherShopsOnAddress(db, access.maker).catch(() => [])]);
  return (
    <MakersShell makers={await makersLink()}>
      <div className={mk.wrap}>
        <BoardHead />
        <Notes did={one(q.did)} error={one(q.error)} />
        <div className={styles.layout}>
          <section aria-labelledby="ideas-title">
            <h2 id="ideas-title" className={styles.sectionTitle}>Open ideas</h2>
            <CraftFilter current={craft} />
            <PostList
              posts={posts}
              empty={craft ? `No open ideas are looking for ${craftOf(craft)?.who ?? 'that craft'} right now.` : 'No open ideas yet. Yours could be the first.'}
            />
            {mine.length > 0 && (
              <>
                <h2 className={styles.sectionTitle} style={{ marginTop: '2.5rem' }}>Your posts</h2>
                <PostList posts={mine} mine empty="" />
              </>
            )}
          </section>
          <aside className={styles.side} aria-label="Post an idea">
            <form method="post" action="/api/publish/card/signout" className={styles.signedIn}>
              <p className={styles.hint}>Signed in as {access.maker.name}.</p>
              <button type="submit" className={styles.signOut}>Sign out</button>
              {others.length > 0 && (
                // One address signs in one shop (lib/market-cards.ts signInMaker): say which, and that the rest can't.
                <p className={styles.hint} style={{ flexBasis: '100%', margin: 0 }}>
                  Your email also belongs to {others.join(', ')}. The board signs in one shop per email address, so you post and answer as {access.maker.name}.
                </p>
              )}
            </form>
            <PostForm photos={!!collabBucket()} />
          </aside>
        </div>
      </div>
    </MakersShell>
  );
}
