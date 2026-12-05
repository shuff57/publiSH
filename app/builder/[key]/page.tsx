import { notFound, redirect } from 'next/navigation';
import { auth } from '@/lib/auth/config';
import { getD1 } from '@/lib/db';
import { getPageState } from '@/lib/builder/store';
import { getPageDoc, getPageInfo, loadShopData, originalDoc, typesOf } from '@/lib/site-pages';
import PageCanvas from '@/components/site-sections/PageCanvas';
import PageView from '@/components/site-sections/render';
import LiveCss from '@/components/builder/LiveCss';
import { previewCtx } from '@/lib/preview-context';
import { site } from '@/lib/site';
import { TEMPLATES, isTemplateKey, templateDoc } from '@/components/site-sections/templates';
import { themeCss, validateTheme } from '@/lib/site-theme';
import { sampleShopData } from '@/components/site-sections/sample-shop';

// The live preview inside the page editor (Admin → Pages). Admins only; the editor sends it the
// page as it is being edited, so it shows unsaved changes too. With ?look=1 it is the Site style
// preview instead: the page as visitors see it, restyled with the choices being tried.
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Preview', robots: { index: false, follow: false } };

export default async function BuilderCanvas({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ look?: string; template?: string; sample?: string }> }) {
  const { key } = await params;
  const session = await auth();
  if (session?.user?.role !== 'admin') redirect(`/login?callbackUrl=/admin/pages/${encodeURIComponent(key)}`);
  const db = getD1();
  const info = await getPageInfo(db, key);
  if (!info) notFound();
  const title = info.key === 'home' ? site().name : info.name;

  const sp = await searchParams;
  // The Templates gallery's Preview: a template as it would look on this site, in its own colours
  // and fonts, before anything is changed. ?sample=1 uses its sample business name (gallery cards).
  if (sp.template && isTemplateKey(sp.template)) {
    const t = TEMPLATES.find((x) => x.key === sp.template)!;
    const sample = !!(sp.sample && t.sample);
    const doc = templateDoc(t.key, sample ? t.sample! : site().name);
    const look = doc.look ? validateTheme(doc.look) : null;
    return (
      <>
        {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
        {look?.ok && <style dangerouslySetInnerHTML={{ __html: themeCss(look.value) }} />}
        <LiveCss />
        <PageView doc={doc} shop={sample ? sampleShopData(t.key, t.sample!) : await loadShopData(db, typesOf(doc))} title={title} ctx={await previewCtx(db, info)} />
      </>
    );
  }

  if (sp.look) {
    if (info.custom) notFound();
    const doc = await getPageDoc(db, info.key as 'home' | 'maker');
    return (
      <>
        <LiveCss />
        <PageView doc={doc} shop={await loadShopData(db, typesOf(doc))} title={title} ctx={await previewCtx(db, info)} />
      </>
    );
  }

  const [state, shop, ctx] = await Promise.all([getPageState(db, info.key), loadShopData(db), previewCtx(db, info)]);
  const doc = state.draft ?? state.published ?? (await originalDoc(db, info));
  // LiveCss shows a draft's site look (a template's colours and fonts) before it is published.
  return (
    <>
      <LiveCss />
      <PageCanvas initialDoc={doc} shop={shop} title={title} ctx={ctx} />
    </>
  );
}
