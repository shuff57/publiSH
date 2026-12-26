import PostThis from './PostThis';
import { getD1 } from '@/lib/db';
import { postTarget, postThisKey } from '@/lib/post-this';
import { SHAREABLE_PAGES } from '@/lib/site-pages';
import { getCredits } from '@/lib/ai/credits';
import { aiReady } from '@/lib/ai/client';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

/**
 * Admin → Pages: "Post this" for each page visitors can open now (lib/post-this.ts). Shown only when haSHtag is for
 * sale, on for this site, and its key is set; a page not published (or with nothing on it) is left out.
 */
export default async function PostPagesCard({ own }: { own: { key: string }[] }) {
  if (!(await postThisKey())) return null;
  const db = getD1();
  const keys = [...SHAREABLE_PAGES, ...own.map((p) => p.key)];
  const pages = (await Promise.all(keys.map(async (key) => ({ key, target: await postTarget(db, 'page', key).catch(() => null) })))).filter((p) => p.target);
  if (!pages.length) return null;
  const credits = await getCredits(db).catch(() => null);
  const aiOn = !!credits && credits.limit > 0 && aiReady();
  return (
    <section className={ui.section} aria-labelledby="pg-post">
      <h2 id="pg-post" className={ui.sectionTitle}>Post a page</h2>
      <p className={ui.sectionHelp}>Make a draft post in haSHtag that links to one of your pages. Nothing goes out until you schedule it there.</p>
      <ul className={ui.rows}>
        {pages.map(({ key, target }) => (
          <li key={key} style={{ display: 'grid', gap: 10, padding: '12px 0' }}>
            <span className={ui.rowName}>{target!.title}</span>
            <PostThis kind="page" item={key} title={target!.title} aiOn={aiOn} />
          </li>
        ))}
      </ul>
    </section>
  );
}
