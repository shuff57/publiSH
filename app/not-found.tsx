import Link from 'next/link';
import { connection } from 'next/server';
import PublishChrome from '@/components/showcase/PublishChrome';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { site } from '@/lib/site';
import { makersLink } from '@/lib/makers-menu';
import NearPage from '@/components/NearPage';
import { getD1 } from '@/lib/db';
import { getSiteMenus } from '@/lib/site-menus';
import { getPageDoc } from '@/lib/site-pages';
import { getSiteCss, themeCss } from '@/lib/site-theme';
import { mainHeadingId } from '@/components/site-sections/render';
import { getPublishedDoc } from '@/lib/builder/store';
import { isDropStore } from '@/lib/storefront';

/** The 404's secondary ways on: underlined text in the page's colours, a 44px-tall target. */
const TEXT_LINK = { display: 'inline-flex', alignItems: 'center', minHeight: 44, color: 'var(--text)', textDecoration: 'underline', textUnderlineOffset: 4 } as const;

// Any address that leads nowhere. On a site it is the "Page not found" page from Admin → Pages, so the
// owner can word it and add sections. Next.js answers it with status 404 and a noindex tag.
// connection(): one build serves every site, so this must be read per request, never prerendered.
export default async function NotFound() {
  await connection();
  // publiSH's own site: a plain message in its own look.
  if (site().showcase) {
    return (
      <>
        <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
        <PublishChrome current="" makers={await makersLink()}>
          <div className="site-container" style={{ padding: '96px 0', textAlign: 'center' }}>
            <h1 className="page-title">Page not found</h1>
            <p>We can’t find that page.</p>
            {/* One button out of a dead end; the other two ways on are plain text links, still 44px tall. */}
            <p style={{ display: 'flex', flexWrap: 'wrap', gap: '0 20px', justifyContent: 'center', alignItems: 'center', marginTop: 28 }}>
              <Link href="/" className="btn">Go to the home page</Link>
              <Link href="/pricing" style={TEXT_LINK}>Pricing</Link>
              <Link href="/start" style={TEXT_LINK}>Start your site</Link>
            </p>
          </div>
        </PublishChrome>
      </>
    );
  }
  // A drop shop's old site showed a bare "404 | This page could not be found."; that stays until the owner publishes
  // a Page not found of their own.
  if (isDropStore(site()) && !(await getPublishedDoc(getD1(), 'notFound'))) {
    const line = { display: 'inline-block', margin: 0, lineHeight: '49px', verticalAlign: 'top' } as const;
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <div>
          <h1 style={{ ...line, marginRight: 20, paddingRight: 23, fontSize: 24, fontWeight: 500, borderRight: '1px solid color-mix(in srgb, var(--text) 30%, transparent)' }}>404</h1>
          <h2 style={{ ...line, fontSize: 14, fontWeight: 400 }}>This page could not be found.</h2>
        </div>
      </div>
    );
  }
  const db = getD1();
  const menus = await getSiteMenus(db).catch(() => null);
  const links = menus ? [...menus.header, ...menus.footer.items].map(({ label, href }) => ({ label, href })) : [];
  // Under the page's own words: first what happened, then the page they were most likely after. Over the page where its
  // heading is not in a part that can hold it, and on a site with its own CSS, as it was.
  const [doc, css] = await Promise.all([getPageDoc(db, 'notFound'), getSiteCss(db).catch(() => '')]);
  const inside = !css && doc.sections.find((s) => s.id === mainHeadingId(doc))?.type === 'cta';
  const near = <NearPage links={links} />;
  return (
    <>
      {!inside && near}
      <BuiltPage pageKey="notFound" title="Page not found" ctx={inside ? { near } : undefined} />
    </>
  );
}
