import Link from 'next/link';
import { connection } from 'next/server';
import PublishChrome from '@/components/showcase/PublishChrome';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { themeCss } from '@/lib/site-theme';
import { site } from '@/lib/site';

// Any address that leads nowhere. On a site it is the "Page not found" page from Admin → Pages, so the
// owner can word it and add sections. Next.js answers it with status 404 and a noindex tag.
// connection(): one build serves every site, so this must be read per request, never prerendered.
export default async function NotFound() {
  await connection();
  // publiSH's own site has no database: a plain message in its own look.
  if (site().showcase) {
    return (
      <>
        <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
        <PublishChrome current="">
          <div className="site-container" style={{ padding: '96px 0', textAlign: 'center' }}>
            <h1 className="page-title">Page not found</h1>
            <p>The page may have moved, or the address may have a typo.</p>
            <p>
              <Link href="/">Go to the home page</Link>
            </p>
          </div>
        </PublishChrome>
      </>
    );
  }
  return <BuiltPage pageKey="notFound" title="Page not found" />;
}
