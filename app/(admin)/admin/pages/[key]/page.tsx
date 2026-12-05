import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { getPageState, listCustomPages } from '@/lib/builder/store';
import { getPageInfo, originalDoc } from '@/lib/site-pages';
import { getSiteMenus, resetMenusCache } from '@/lib/site-menus';
import PageEditor from '@/components/site-sections/PageEditor';
import { previewCtx, viewPath } from '@/lib/preview-context';
import { TEMPLATES, TEMPLATE_CATEGORIES, templateDoc } from '@/components/site-sections/templates';
import { site } from '@/lib/site';
import { getCredits } from '@/lib/ai/credits';
import { aiReady } from '@/lib/ai/client';
import { PAGE_COST } from '@/lib/ai/page-edit';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) {
  const info = await getPageInfo(getD1(), (await params).key);
  return { title: info ? `Edit ${info.name}` : 'Pages' };
}

export default async function EditPage({ params }: { params: Promise<{ key: string }> }) {
  const db = getD1();
  const info = await getPageInfo(db, (await params).key);
  if (!info) notFound();
  resetMenusCache();
  const [state, builtIn, own, ctx, menus, credits] = await Promise.all([getPageState(db, info.key), originalDoc(db, info), listCustomPages(db), previewCtx(db, info), getSiteMenus(db), getCredits(db)]);
  // Ask AI: only on sites whose plan includes it (lib/sites.ts aiCredits) and with the AI key set.
  const ai = credits.limit > 0 && aiReady() ? { endpoint: '/api/admin/ai/page', credits: { left: credits.left, limit: credits.limit }, cost: PAGE_COST } : undefined;
  return (
    <PageEditor
      // A fresh editor when the page is taken off the site or put back (Page settings → Unpublish).
      key={`${state.publishedAt ?? 'off'}`}
      info={{ key: info.key, name: info.name, path: viewPath(info, ctx), custom: info.custom, description: info.description, shareable: info.shareable, shareImage: info.shareImage, inHeader: menus.header.some((l) => l.href === info.path) }}
      pageKind={info.kind}
      ownPages={own.map((p) => ({ href: `/${p.slug}`, label: p.title }))}
      api={`/api/admin/pages/${info.key}`}
      canvasUrl={`/builder/${info.key}`}
      backHref="/admin/pages"
      ai={ai}
      initial={{ ...state, builtIn }}
      // Ordinary pages (Home, the maker, pages the owner made) can switch to a ready-made design.
      templates={info.kind === 'page' ? TEMPLATES.map((t) => ({ ...t, doc: templateDoc(t.key, site().name), preview: t.ownLook ? `/templates/previews/${t.key}.webp` : undefined })) : undefined}
      templateCategories={TEMPLATE_CATEGORIES}
      publishNote={info.key === 'home' ? 'Visitors see it within a minute.' : info.kind === 'piece' ? 'Every piece page shows it now.' : info.kind === 'pastMenu' ? 'Every past menu page shows it now.' : 'Visitors see it now.'}
    />
  );
}
