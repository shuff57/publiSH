import { getD1 } from '@/lib/db';
import { getPageDoc, loadShopData, typesOf, builtInMetadata } from '@/lib/site-pages';
import PageView from '@/components/site-sections/render';
import { site } from '@/lib/site';
import PublishPage, { publishMetadata } from '@/components/showcase/PublishPage';
import JsonLd from '@/components/JsonLd';
import { homeJsonLd } from '@/lib/structured-data-site';
import { siteOrigin } from '@/lib/page-meta';
import { cookies } from 'next/headers';
import { getPublishedBySlug } from '@/lib/builder/store';
import { PREVIEW_HOME_COOKIE, previewAltSlug, previewHomes } from '@/lib/preview-home';

// Built in Admin → Pages (the page builder); until the owner publishes a change it shows the
// built-in layout (components/site-sections/defaults.ts). Rendered per request.
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  // publiSH's own home page on the showcase Worker (lib/showcase.ts).
  if (site().showcase) return publishMetadata('home');
  return builtInMetadata(getD1(), 'home', undefined);
}

export default async function HomePage() {
  if (site().showcase) return <PublishPage pageKey="home" />;
  const db = getD1();
  // An open preview with two homes (lib/preview-home.ts): the other one when the visitor switched to it and it
  // is published; otherwise, and always on a trial or a live site, the real home.
  // Only such a preview reads the cookie at all.
  const altSlug = previewHomes(site()) ? previewAltSlug(site(), (await cookies()).get(PREVIEW_HOME_COOKIE)?.value) : null;
  const alt = altSlug ? await getPublishedBySlug(db, altSlug) : null;
  const doc = alt?.doc ?? (await getPageDoc(db, 'home'));
  const [shop, business] = await Promise.all([
    loadShopData(db, typesOf(doc)),
    // Structured data for search engines (lib/structured-data.ts); a failure only leaves it out.
    homeJsonLd(db, doc, siteOrigin()).catch((err) => {
      console.error('[structured-data] home failed', err);
      return null;
    }),
  ]);
  return (
    <>
      <JsonLd data={business} />
      {alt ? (
        <div data-preview-home={site().previewHomes?.alt} style={{ display: 'contents' }}>
          <PageView doc={doc} shop={shop} title={site().name} />
        </div>
      ) : (
        <PageView doc={doc} shop={shop} title={site().name} />
      )}
    </>
  );
}
