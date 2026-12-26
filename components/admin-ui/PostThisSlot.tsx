import PostThis from './PostThis';
import { getD1 } from '@/lib/db';
import { postTarget, postThisKey, type PostKind } from '@/lib/post-this';
import { getCredits } from '@/lib/ai/credits';
import { aiReady } from '@/lib/ai/client';

/**
 * Where "Post this" may go (a piece, a class, a page in the admin): the button, only when haSHtag is for sale, on for
 * this site and its key is set, and only for something with a working public page now (lib/post-this.ts). Else nothing.
 */
export default async function PostThisSlot({ kind, item, style }: { kind: PostKind; item: string; style?: React.CSSProperties }) {
  if (!(await postThisKey())) return null;
  const db = getD1();
  const target = await postTarget(db, kind, item).catch(() => null);
  if (!target) return null;
  const credits = await getCredits(db).catch(() => null);
  return (
    <div style={style}>
      <PostThis kind={kind} item={item} title={target.title} aiOn={!!credits && credits.limit > 0 && aiReady()} />
    </div>
  );
}
