import { cache } from 'react';
import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getD1 } from '@/lib/db';
import { getPublishedBySlug, getSearchTitle, getShareText } from '@/lib/builder/store';
import { liveDoc, loadShopData, typesOf } from '@/lib/site-pages';
import { pageMetadata } from '@/lib/page-meta';
import PageView from '@/components/site-sections/render';
import PublishPage, { publishMetadata } from '@/components/showcase/PublishPage';
import { makersLink } from '@/lib/makers-menu';
import { HOSTED_SITES_SLUG } from '@/lib/showcase';
import HostedSites, { hostedSitesMetadata } from '@/components/showcase/HostedSites';
import { isPublishPage } from '@/components/showcase/publish-pages';
import { site } from '@/lib/site';
import { queryString } from '@/lib/contact-path';
import { isCopyrightPage } from '@/lib/storefront';
import { tryPickFor } from '@/lib/try-render';
import { withVersion } from '@/lib/try-tests';
import TryClick from '@/components/site-sections/TryClick';
import { shareTarget } from '@/lib/share-target';
import { firstPhoto } from '@/lib/page-meta-photo';
import { canonicalOn } from '@/lib/canonical';

// Pages the owner makes in Admin → Pages (e.g. /faq). The shop's own routes (cart, admin, ...) are
// matched first by Next.js, and their addresses are reserved (lib/page-slugs.ts), so a page can never
// hide one. Unpublished pages are not found.
export const dynamic = 'force-dynamic';

// Sections outside their dates are left out for visitors (lib/builder/when.ts), and site facts filled in
// (lib/builder/facts.ts).
const load = cache(async (slug: string) => {
  const db = getD1();
  const page = await getPublishedBySlug(db, slug);
  if (!page) return null;
  // A try-it test on the page (lib/try-tests.ts): this page load's version, before facts are filled in.
  const pick = await tryPickFor(db, page.key);
  return { ...page, doc: await liveDoc(db, pick ? withVersion(page.doc, pick.test, pick.version) : page.doc) };
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  // publiSH's own pages on the showcase Worker (lib/showcase.ts), which has no database.
  if (site().showcase) {
    const { slug } = await params;
    if (slug === HOSTED_SITES_SLUG) return hostedSitesMetadata;
    return isPublishPage(slug) && slug !== 'home' ? publishMetadata(slug) : {};
  }
  const page = await load((await params).slug);
  if (!page) return {};
  const [searchTitle, share] = await Promise.all([getSearchTitle(getD1(), page.key), getShareText(getD1(), page.key)]);
  return pageMetadata({ title: page.title, searchTitle, shareTitle: share.title, shareDescription: share.description, description: page.description, shareImage: page.shareImage, noindex: page.noindex, doc: page.doc, path: `/${(await params).slug}`, canonical: await canonicalOn() });
}

export default async function CustomPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (site().showcase) {
    const { slug } = await params;
    if (slug === HOSTED_SITES_SLUG) return <HostedSites makers={await makersLink()} />;
    if (!isPublishPage(slug) || slug === 'home') notFound();
    const sp = await searchParams;
    const template = slug === 'start' ? sp.template : undefined;
    // Back from Stripe's Checkout page (lib/billing-stripe.ts): say the payment was received, without claiming the plan is on.
    const thanks = slug === 'pricing' && sp.thanks === '1';
    return <PublishPage pageKey={slug} template={typeof template === 'string' ? template : undefined} art={slug === 'templates' && sp.art === '1'} makers={await makersLink()} thanks={thanks} />;
  }
  const { slug } = await params;
  const page = await load(slug);
  if (!page) {
    // /about has always sent visitors to the maker's page (a 307 with the query kept, as next.config.ts redirects() did);
    // a site with its own /about page shows that instead.
    if (slug === 'about') redirect(`/maker${queryString(await searchParams)}`);
    notFound();
  }
  const db = getD1();
  const [shop, target] = await Promise.all([
    loadShopData(db, typesOf(page.doc), page.doc),
    // A Share section shares this page's own address (lib/share-buttons.ts), with its share picture for Pinterest.
    typesOf(page.doc).has('share') ? shareTarget(db, { path: `/${slug}`, title: page.title, image: page.shareImage || firstPhoto(page.doc) }) : Promise.resolve(null),
  ]);
  return (
    <>
      <PageView doc={page.doc} shop={shop} title={page.title} ctx={{ ...(target ? { share: { target } } : {}), ...(isCopyrightPage(site(), `/${slug}`) ? { copyright: true } : {}) }} />
      <TryClick pageKey={page.key} />
    </>
  );
}
