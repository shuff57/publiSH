import NoSuchPage from './NoSuchPage';
import { auth } from '@/lib/auth/config';
import { isPlatformOwnerSession } from '@/lib/auth/guards';
import { isOpenPreview, isTrial } from '@/lib/preview';
import { canAskToOpen, openRequestMode } from '@/lib/open-site';
import { getShopStatus } from '@/lib/go-live';
import { getD1 } from '@/lib/db';
import { getPageState, listCustomPages, listPageStatus } from '@/lib/builder/store';
import { getPageInfo, originalDoc, siteTemplateDoc } from '@/lib/site-pages';
import { getEditableMenus } from '@/lib/site-menus';
import PageEditor, { type PageList } from '@/components/site-sections/PageEditor';
import { PAGE_INFO, PAGE_KEYS, pageGroups, pageInfo } from '@/components/site-sections/defaults';
import { builtInStatus, ownStatus, pageMeta, servedPath } from '@/components/site-sections/page-status';
import { contactPathOf } from '@/lib/contact-path';
import { siteDomainUrl } from '@/lib/site-domain';
import { shopWords } from '@/lib/shop-words';
import { ORDER_POLICY_PATHS, hasOrderPolicies } from '@/lib/legal';
import { siteLinks } from '@/components/site-sections/links';
import { DEFAULT_THEME, getSiteTheme, resetThemeCache } from '@/lib/site-theme';
import { previewCtx, viewPath } from '@/lib/preview-context';
import { EDITOR_TEMPLATES, EDITOR_TEMPLATE_CATEGORIES } from '@/components/site-sections/templates';
import { site, siteTimeZone } from '@/lib/site';
import { getCredits } from '@/lib/ai/credits';
import { aiReady } from '@/lib/ai/client';
import { readFollowUp } from '@/lib/ai/follow-up';
import { PAGE_COST } from '@/lib/ai/page-edit';
import { POLICY_WORDING, isBusinessKind } from '@/lib/privacy-kinds';
import { getSitePolicy } from '@/lib/privacy-policy';
import type { PageDoc } from '@/lib/builder/types';
import { getProfile, profileProgress } from '@/lib/site-profile';
import { shownPhrases } from '@/lib/seo-phrase-boxes';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { siteFacts } from '@/lib/site-facts';
import { listShared, sharedForEditor } from '@/lib/shared-sections';
import { listRedirects, movedLinks } from '@/lib/redirects';
import { siteOrigin } from '@/lib/page-meta';
import { phraseBoxes } from '@/lib/seo-phrase-boxes';
import { noPublishSince } from '@/lib/make-it-yours';
import { readTour } from '@/lib/make-it-yours-data';
import TourBar from '@/components/admin-ui/TourBar';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) {
  const info = await getPageInfo(getD1(), (await params).key);
  return { title: info ? `Edit ${info.name}` : 'Pages' };
}

export default async function EditPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ panel?: string }> }) {
  const db = getD1();
  const { key: pageKey } = await params;
  const info = await getPageInfo(db, pageKey);
  // A wrong address stays inside the admin (the public site's 404 would leave it).
  if (!info) return <NoSuchPage pageKey={pageKey} />;
  const { panel } = await searchParams;
  resetThemeCache();
  const [state, builtIn, own, ctx, menus, credits, policy, statuses, theme, answers, facts, moved, shopStatus, boxes] = await Promise.all([
    getPageState(db, info.key),
    originalDoc(db, info),
    listCustomPages(db),
    previewCtx(db, info),
    getEditableMenus(db),
    getCredits(db),
    getSitePolicy(db),
    listPageStatus(db),
    getSiteTheme(db),
    getProfile(db, (u) => IMAGE_URL.test(u) && !u.startsWith('https://')),
    siteFacts(db),
    listRedirects(db),
    getShopStatus(db),
    phraseBoxes(),
  ]);
  // Checks judge only the phrases the owner can see in Get started (lib/seo-phrase-boxes.ts); any kept beyond them stay stored.
  const phrases = await shownPhrases(answers.profile.phrases);
  // Shared sections (lib/builder/shared.ts): the editor shows each one's draft, and offers them in Add.
  const [draft, published, scheduled, shared] = await Promise.all([sharedForEditor(db, state.draft), sharedForEditor(db, state.published), sharedForEditor(db, state.scheduled), listShared(db)]);
  // Every page, for the editor's Pages panel (as Admin → Pages lists them; the narrow panel shows the path without the host).
  const served = { links: siteLinks(site()), contactPath: contactPathOf(site()) };
  const pageList: PageList = {
    groups: pageGroups(shopWords(site())).map((g) => ({
      id: g.id,
      title: g.title,
      pages: PAGE_KEYS.filter((k) => PAGE_INFO[k].group === g.id && (hasOrderPolicies() || !ORDER_POLICY_PATHS.includes(PAGE_INFO[k].path))).map((k) => {
        const s = statuses.get(k);
        return { key: k, name: pageInfo(k, shopWords(site())).name, meta: pageMeta(builtInStatus(!!s?.hasDraft), servedPath({ key: k, ...PAGE_INFO[k] }, served)) };
      }),
    })),
    own: own.map((p) => ({ key: p.key, name: p.title, meta: pageMeta(ownStatus(p), p.isPublished ? `/${p.slug}` : null) })),
  };
  const ownLinks = own.filter((p) => p.isPublished).map((p) => ({ href: `/${p.slug}`, label: p.title }));
  // A template's kind of business switches the privacy policy's wording, from Home only
  // (app/api/admin/pages/[key] POST): other pages get the template without it.
  const template = (key: string, art: boolean): { doc: PageDoc; note?: string } => {
    const { policy: kind, ...doc } = siteTemplateDoc(key, art);
    if (info.key !== 'home' || !isBusinessKind(kind)) return { doc };
    const note = kind === policy.kind ? undefined : `Publishing it also gives your privacy page the wording for ${POLICY_WORDING[kind].label}.`;
    return { doc: { ...doc, policy: kind }, note };
  };
  // Ask AI: only on sites whose plan includes it (lib/sites.ts aiCredits) and with the AI key set.
  const ai = credits.limit > 0 && aiReady() ? { endpoint: '/api/admin/ai/page', credits: { left: credits.left, limit: credits.limit }, cost: PAGE_COST } : undefined;
  const starterForAnswers = (info.key === 'home' && Boolean(site().homeTemplate)) || info.custom;
  const followUpProgress = starterForAnswers && ai ? await readFollowUp(db, info.key).catch(() => ({})) : {};
  // "Make it yours" (lib/make-it-yours.ts): its step bar sits above the editor while a step is open.
  const tour = !answers.failed && answers.profile.tour.startedAt ? await readTour(db, answers.profile) : null;
  const styleByDefault = info.key === 'home' && !!tour && noPublishSince(state.publishedAt, answers.profile.tour.startedAt!);
  const openMode = canAskToOpen() ? await openRequestMode(db).catch(() => 'direct') : null;
  const editor = (
    <PageEditor
      // A fresh editor for each page, and when the page is taken off the site or put back (Page settings → Unpublish).
      key={`${info.key}:${state.publishedAt ?? 'off'}`}
      info={{ key: info.key, name: info.name, path: viewPath(info, ctx), custom: info.custom, description: info.description, shareable: info.shareable, shareImage: info.shareImage, noindex: info.noindex, searchTitle: info.searchTitle, shareTitle: info.shareTitle, shareDescription: info.shareDescription, origin: siteOrigin(), liveOrigin: siteDomainUrl() ?? siteOrigin(), inHeader: menus.header.some((l) => l.href === info.path), ...(site().showcase || answers.failed ? {} : { phrases: { list: answers.profile.phrases, boxes } }), ...(info.key === 'home' && !site().showcase ? { business: { profile: { hours: answers.profile.hours, address: answers.profile.address }, search: { area: answers.profile.area, phrases } } } : {}) }}
      pageKind={info.kind}
      ownPages={own.map((p) => ({ href: `/${p.slug}`, label: p.title }))}
      pageList={pageList}
      siteTheme={theme ?? DEFAULT_THEME}
      menus={menus}
      siteLinks={siteLinks(site())}
      menuPages={[...siteLinks(site()), ...ownLinks]}
      starterForAnswers={starterForAnswers}
      followUpProgress={followUpProgress}
      answers={profileProgress(answers.profile).answered > 0 ? answers.profile : null}
      movedLinks={movedLinks(moved.rows)}
      initialPanel={panel}
      // The client is following "Make it yours": until Home's first publish, a picked look goes with it unless they say otherwise.
      styleByDefault={styleByDefault}
      api={`/api/admin/pages/${info.key}`}
      canvasUrl={`/builder/${info.key}`}
      backHref="/admin/pages"
      // A client's way out is their Home; publiSH's own admin works from the list of pages.
      exitHref={site().showcase ? undefined : '/admin'}
      timeZone={siteTimeZone()}
      // Site facts belong to client sites (the card is not on publiSH's own).
      facts={site().showcase ? undefined : facts.options}
      // The publiSH owner writes the site's HTML snippets (lib/html-snippets.ts); a site's own admins never see them.
      platformOwner={isPlatformOwnerSession(await auth())}
      ai={ai}
      initial={{ ...state, draft, published, scheduled, builtIn }}
      shared={{ ready: shared.ready, items: shared.items, api: '/api/admin/shared' }}
      // Ordinary pages (Home, the maker, pages the owner made) can switch to a ready-made design.
      templates={info.kind === 'page' ? EDITOR_TEMPLATES.map((t) => ({ ...t, ...template(t.baseKey, t.art) })) : undefined}
      templateCategories={EDITOR_TEMPLATE_CATEGORIES}
      offlineMessage={shopStatus.live ? undefined : shopStatus.offlineMessage}
      offline={!shopStatus.live && !site().showcase && !isOpenPreview()}
      notPublic={isOpenPreview() && !isTrial()}
      openAsked={openMode === 'sent'}
      openEarly={openMode === 'early' && info.key !== 'home'}
      siteName={site().name}
      publishNote={info.key === 'home' ? 'Visitors see it within a minute.' : info.kind === 'piece' ? 'Every piece page shows it now.' : info.kind === 'pastMenu' ? 'Every past menu page shows it now.' : 'Visitors see it now.'}
    />
  );
  if (!tour) return editor;
  return (
    <TourBar initial={tour} home={info.key === 'home'} closed={isOpenPreview() && !isTrial()}>
      {editor}
    </TourBar>
  );
}
