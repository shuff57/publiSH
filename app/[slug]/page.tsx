import { cache } from 'react';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getD1 } from '@/lib/db';
import { getPublishedBySlug } from '@/lib/builder/store';
import { loadShopData, typesOf } from '@/lib/site-pages';
import { pageMetadata } from '@/lib/page-meta';
import PageView from '@/components/site-sections/render';
import PublishPage, { publishMetadata } from '@/components/showcase/PublishPage';
import { isPublishPage } from '@/components/showcase/publish-pages';
import { site } from '@/lib/site';

// Pages the owner makes in Admin → Pages (e.g. /faq). The shop's own routes (cart, admin, ...) are
// matched first by Next.js, and their addresses are reserved (lib/page-slugs.ts), so a page can never
// hide one. Unpublished pages are not found.
export const dynamic = 'force-dynamic';

const load = cache((slug: string) => getPublishedBySlug(getD1(), slug));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  // publiSH's own pages on the showcase Worker (lib/showcase.ts), which has no database.
  if (site().showcase) {
    const { slug } = await params;
    return isPublishPage(slug) && slug !== 'home' ? publishMetadata(slug) : {};
  }
  const page = await load((await params).slug);
  if (!page) return {};
  return pageMetadata({ title: page.title, description: page.description, shareImage: page.shareImage, doc: page.doc, path: `/${(await params).slug}` });
}

export default async function CustomPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ template?: string }> }) {
  if (site().showcase) {
    const { slug } = await params;
    if (!isPublishPage(slug) || slug === 'home') notFound();
    return <PublishPage pageKey={slug} template={slug === 'start' ? (await searchParams).template : undefined} />;
  }
  const page = await load((await params).slug);
  if (!page) notFound();
  const shop = await loadShopData(getD1(), typesOf(page.doc));
  return <PageView doc={page.doc} shop={shop} title={page.title} />;
}
