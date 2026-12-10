import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { getPageState, listCustomPages, listPageStatus } from '@/lib/builder/store';
import { getPageInfo, originalDoc } from '@/lib/site-pages';
import { getSiteMenus, resetMenusCache } from '@/lib/site-menus';
import PageEditor, { type PageList } from '@/components/site-sections/PageEditor';
import { PAGE_INFO, PAGE_KEYS, pageGroups, pageInfo } from '@/components/site-sections/defaults';
import { shopWords } from '@/lib/shop-words';
import { ORDER_POLICY_PATHS, hasOrderPolicies } from '@/lib/legal';
import { siteLinks } from '@/components/site-sections/links';
import { DEFAULT_THEME, getSiteTheme, resetThemeCache } from '@/lib/site-theme';
import { previewCtx, viewPath } from '@/lib/preview-context';
import { TEMPLATES, TEMPLATE_CATEGORIES, templateDoc } from '@/components/site-sections/templates';
import { site } from '@/lib/site';
import { getCredits } from '@/lib/ai/credits';
import { aiReady } from '@/lib/ai/client';
import { PAGE_COST } from '@/lib/ai/page-edit';
import { POLICY_WORDING, isBusinessKind } from '@/lib/privacy-kinds';
import { getSitePolicy } from '@/lib/privacy-policy';
import type { PageDoc } from '@/lib/builder/types';
import { getProfile, profileProgress } from '@/lib/site-profile';
import { IMAGE_URL } from '@/lib/catalog-validate';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) {
  const info = await getPageInfo(getD1(), (await params).key);
  return { title: info ? `Edit ${info.name}` : 'Pages' };
}

export default async function EditPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ panel?: string }> }) {
  const db = getD1();
  const info = await getPageInfo(db, (await params).key);
  if (!info) notFound();
  const { panel } = await searchParams;
  resetMenusCache();
  resetThemeCache();
  const [state, builtIn, own, ctx, menus, credits, policy, statuses, theme, answers] = await Promise.all([
    getPageState(db, info.key),
    originalDoc(db, info),
    listCustomPages(db),
    previewCtx(db, info),
    getSiteMenus(db),
    getCredits(db),
    getSitePolicy(db),
    listPageStatus(db),
    getSiteTheme(db),
    getProfile(db, (u) => IMAGE_URL.test(u) && !u.startsWith('https://')),
  ]);
  // Every page, for the editor's Pages panel (as Admin → Pages lists them).
  const pageList: PageList = {
    groups: pageGroups(shopWords(site())).map((g) => ({
      id: g.id,
      title: g.title,
      pages: PAGE_KEYS.filter((k) => PAGE_INFO[k].group === g.id && (hasOrderPolicies() || !ORDER_POLICY_PATHS.includes(PAGE_INFO[k].path))).map((k) => {
        const s = statuses.get(k);
        return { key: k, name: pageInfo(k, shopWords(site())).name, meta: `${PAGE_INFO[k].path}, ${s?.hasDraft ? 'unpublished changes' : s?.isPublished ? 'published' : 'original layout'}` };
      }),
    })),
    own: own.map((p) => ({ key: p.key, name: p.title, meta: `/${p.slug}, ${!p.isPublished ? 'not on the site yet' : p.hasDraft ? 'unpublished changes' : 'published'}` })),
  };
  const ownLinks = own.filter((p) => p.isPublished).map((p) => ({ href: `/${p.slug}`, label: p.title }));
  // A template's kind of business switches the privacy policy's wording, from Home only
  // (app/api/admin/pages/[key] POST): other pages get the template without it.
  const template = (key: string): { doc: PageDoc; note?: string } => {
    const { policy: kind, ...doc } = templateDoc(key, site().name);
    if (info.key !== 'home' || !isBusinessKind(kind)) return { doc };
    const note = kind === policy.kind ? undefined : `Publishing it also gives your privacy page the wording for ${POLICY_WORDING[kind].label}.`;
    return { doc: { ...doc, policy: kind }, note };
  };
  // Ask AI: only on sites whose plan includes it (lib/sites.ts aiCredits) and with the AI key set.
  const ai = credits.limit > 0 && aiReady() ? { endpoint: '/api/admin/ai/page', credits: { left: credits.left, limit: credits.limit }, cost: PAGE_COST } : undefined;
  return (
    <PageEditor
      // A fresh editor for each page, and when the page is taken off the site or put back (Page settings → Unpublish).
      key={`${info.key}:${state.publishedAt ?? 'off'}`}
      info={{ key: info.key, name: info.name, path: viewPath(info, ctx), custom: info.custom, description: info.description, shareable: info.shareable, shareImage: info.shareImage, inHeader: menus.header.some((l) => l.href === info.path), ...(info.key === 'home' && !site().showcase ? { business: { profile: { hours: answers.profile.hours, address: answers.profile.address } } } : {}) }}
      pageKind={info.kind}
      ownPages={own.map((p) => ({ href: `/${p.slug}`, label: p.title }))}
      pageList={pageList}
      siteTheme={theme ?? DEFAULT_THEME}
      menus={menus}
      siteLinks={siteLinks(site())}
      menuPages={[...siteLinks(site()), ...ownLinks]}
      answers={profileProgress(answers.profile).answered > 0 ? answers.profile : null}
      initialPanel={panel}
      api={`/api/admin/pages/${info.key}`}
      canvasUrl={`/builder/${info.key}`}
      backHref="/admin/pages"
      ai={ai}
      initial={{ ...state, builtIn }}
      // Ordinary pages (Home, the maker, pages the owner made) can switch to a ready-made design.
      templates={info.kind === 'page' ? TEMPLATES.map((t) => ({ ...t, ...template(t.key), preview: t.ownLook ? `/templates/previews/${t.key}.webp` : undefined })) : undefined}
      templateCategories={TEMPLATE_CATEGORIES}
      publishNote={info.key === 'home' ? 'Visitors see it within a minute.' : info.kind === 'piece' ? 'Every piece page shows it now.' : info.kind === 'pastMenu' ? 'Every past menu page shows it now.' : 'Visitors see it now.'}
    />
  );
}
