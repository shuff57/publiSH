import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TEMPLATES } from '@/components/site-sections/templates';
import { TEMPLATE_STUDIES } from '@/components/site-sections/template-studies';
import Viewer from '@/components/showcase/Viewer';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { site } from '@/lib/site';
import { themeCss } from '@/lib/site-theme';

// publiSH's viewer for one template: its sample site (/demo/<key>) at computer or phone size, with
// publiSH's bar on top. The bar's Try it button opens the sample site's own Try it panel. Showcase Worker only.
export const dynamic = 'force-dynamic';

const find = (key: string) => TEMPLATES.find((t) => t.key === key);

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }): Promise<Metadata> {
  const t = site().showcase ? find((await params).key) : undefined;
  return { title: t ? `${t.label} template` : 'Not found', robots: { index: false, follow: true } };
}

export default async function ViewTemplate({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ art?: string }> }) {
  if (!site().showcase) notFound();
  const t = find((await params).key);
  if (!t) notFound();
  const study = (await searchParams).art === '1' ? TEMPLATE_STUDIES[t.key] : undefined;
  return (
    <>
      {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
      <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
      <Viewer templateKey={t.key} label={t.label} sample={t.sample ?? t.label} medium={study?.medium} />
    </>
  );
}
