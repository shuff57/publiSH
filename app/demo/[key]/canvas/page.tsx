import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import LiveCss from '@/components/builder/LiveCss';
import PageCanvas from '@/components/site-sections/PageCanvas';
import PageView from '@/components/site-sections/render';
import { TEMPLATES, EDITOR_TEMPLATES, templateDoc } from '@/components/site-sections/templates';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import { PublishedLook, SampleForms } from '@/components/showcase/SandboxCanvasExtras';
import { NEUTRAL_LOOK } from '@/lib/showcase';
import { site } from '@/lib/site';
import { themeCss, validateTheme } from '@/lib/site-theme';

// The sandbox editor's preview frame (app/demo/[key]/edit): the template's sample page, which the
// editor redraws as the visitor edits it. ?template=<other> is the Templates gallery's preview of
// another design with this sample business. Showcase Worker only; a 404 on every real site.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Preview', robots: { index: false, follow: false } };

const lookCss = (look: unknown) => {
  const v = validateTheme(look ?? NEUTRAL_LOOK);
  return themeCss(v.ok ? v.value : NEUTRAL_LOOK);
};

export default async function SandboxCanvas({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ template?: string; art?: string }> }) {
  if (!site().showcase) notFound();
  const { key } = await params;
  const t = TEMPLATES.find((x) => x.key === key);
  if (!t) notFound();
  const name = t.sample ?? t.label;
  const sp = await searchParams;
  const other = EDITOR_TEMPLATES.find((x) => x.key === sp.template);
  if (other) {
    const doc = templateDoc(other.baseKey, name, other.art);
    return (
      <SampleForms>
        {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
        <style dangerouslySetInnerHTML={{ __html: lookCss(doc.look) }} />
        <LiveCss />
        <PageView doc={doc} shop={sampleShopData(t.key, name)} title={name} ctx={{}} />
      </SampleForms>
    );
  }
  const art = sp.art === '1';
  const { look, ...doc } = templateDoc(t.key, name, art);
  return (
    <SampleForms>
      <style dangerouslySetInnerHTML={{ __html: lookCss(look) }} />
      <PublishedLook templateKey={art ? `${t.key}:art` : t.key} />
      <LiveCss />
      <PageCanvas initialDoc={doc} shop={sampleShopData(t.key, name)} title={name} />
    </SampleForms>
  );
}
