import { notFound, redirect } from 'next/navigation';
import { auth } from '@/lib/auth/config';
import { getD1 } from '@/lib/db';
import { getPageState } from '@/lib/builder/store';
import { getPageDoc, getPageInfo, loadShopData, originalDoc, siteTemplateDoc, typesOf } from '@/lib/site-pages';
import PageCanvas from '@/components/site-sections/PageCanvas';
import PageView from '@/components/site-sections/render';
import { loadFeedsFor } from '@/lib/feed';
import LiveCss from '@/components/builder/LiveCss';
import { previewCtx } from '@/lib/preview-context';
import { siteFacts } from '@/lib/site-facts';
import { sharedForEditor } from '@/lib/shared-sections';
import { site, siteTimeZone } from '@/lib/site';
import { EDITOR_TEMPLATES, templateDoc } from '@/components/site-sections/templates';
import { themeCss, validateTheme } from '@/lib/site-theme';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import { siteCheckDoc, siteCheckEligible } from '@/lib/site-check';

// The live preview inside the page editor (Admin → Pages). Admins only; the editor sends it the
// page as it is being edited, so it shows unsaved changes too. With ?look=1 it is the Site style
// preview instead: the page as visitors see it, restyled with the choices being tried.
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Preview', robots: { index: false, follow: false } };

export default async function BuilderCanvas({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ look?: string; template?: string; sample?: string; audit?: string }> }) {
  const { key } = await params;
  const session = await auth();
  if (session?.user?.role !== 'admin') redirect(`/login?callbackUrl=/admin/pages/${encodeURIComponent(key)}`);
  const db = getD1();
  const info = await getPageInfo(db, key);
  if (!info) notFound();
  const title = info.key === 'home' ? site().name : info.name;

  const sp = await searchParams;
  if (sp.audit === '1') {
    if (!siteCheckEligible(info)) notFound();
    const doc = await siteCheckDoc(db, info);
    if (!doc) notFound();
    return (
      <div data-site-audit="">
        <LiveCss />
        <PageView doc={doc} shop={await loadShopData(db, typesOf(doc), doc)} title={title} ctx={await previewCtx(db, info)} />
      </div>
    );
  }

  // The Templates gallery's Preview: a template as it would look on this site, in its own colours
  // and fonts, before anything is changed. ?sample=1 uses its sample business name (gallery cards).
  const t = EDITOR_TEMPLATES.find((x) => x.key === sp.template);
  if (t) {
    const sample = !!(sp.sample && t.sample);
    const doc = sample ? templateDoc(t.baseKey, t.sample!, t.art) : siteTemplateDoc(t.baseKey, t.art);
    const look = doc.look ? validateTheme(doc.look) : null;
    return (
      <>
        {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
        {look?.ok && <style dangerouslySetInnerHTML={{ __html: themeCss(look.value) }} />}
        <LiveCss />
        <PageView doc={doc} shop={sample ? sampleShopData(t.baseKey, t.sample!) : await loadShopData(db, typesOf(doc), doc)} title={title} ctx={await previewCtx(db, info)} />
      </>
    );
  }

  if (sp.look) {
    if (info.custom) notFound();
    const doc = await getPageDoc(db, info.key as 'home' | 'maker');
    return (
      <>
        <LiveCss />
        <PageView doc={doc} shop={await loadShopData(db, typesOf(doc), doc)} title={title} ctx={await previewCtx(db, info)} />
      </>
    );
  }

  const [state, shop, ctx, facts] = await Promise.all([getPageState(db, info.key), loadShopData(db), previewCtx(db, info), siteFacts(db)]);
  // Shared sections with their drafts, as the editor shows them (lib/shared-sections.ts).
  const doc = await sharedForEditor(db, state.draft ?? state.published ?? (await originalDoc(db, info)));
  // The draft's Feed list sections read their feeds too (lib/feed.ts); a feed address changed while editing loads
  // on the next reload of the preview.
  const feeds = await loadFeedsFor(doc);
  // LiveCss shows a draft's site look (a template's colours and fonts) before it is published.
  return (
    <>
      <LiveCss />
      <PageCanvas initialDoc={doc} shop={{ ...shop, feeds }} title={title} ctx={ctx} timeZone={siteTimeZone()} facts={facts.values} />
    </>
  );
}
