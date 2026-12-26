import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TEMPLATES, templateDoc } from '@/components/site-sections/templates';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import DemoSite from '@/components/showcase/DemoSite';
import TryIt, { TryItProvider } from '@/components/showcase/TryIt';
import { NEUTRAL_LOOK } from '@/lib/showcase';
import { site } from '@/lib/site';
import { validateTheme } from '@/lib/site-theme';

// One template as a whole sample site, for publiSH's Templates page (lib/showcase.ts). Only the
// showcase Worker serves it: on every real site it is a 404.
export const dynamic = 'force-dynamic';

const find = (key: string) => TEMPLATES.find((t) => t.key === key);

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }): Promise<Metadata> {
  const t = site().showcase ? find((await params).key) : undefined;
  return {
    title: t ? `${t.label} template` : 'Not found',
    robots: { index: false, follow: false },
  };
}

export default async function Demo({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ in?: string; shot?: string; art?: string }> }) {
  if (!site().showcase) notFound();
  const t = find((await params).key);
  if (!t) notFound();
  const sp = await searchParams;
  const framed = sp.in === 'viewer';
  const art = sp.art === '1';
  const viewKey = art ? `${t.key}:art` : t.key;
  const name = t.sample ?? t.label;
  const { look, ...doc } = templateDoc(t.key, name, art);
  const v = validateTheme(look ?? NEUTRAL_LOOK);
  // The visitor can restyle the sample (Try it). Its button is in publiSH's bar above the sample site (DemoSite), or,
  // inside the template viewer, in the viewer's bar (Viewer.tsx, talking to this frame by message): it never sits over
  // the sample site. ?shot=1 hides the bar's button for card pictures.
  return (
    <TryItProvider>
      <DemoSite name={name} label={t.label} templateKey={t.key} category={t.category} framed={framed} art={art} tryButton={sp.shot !== '1'}>
        <TryIt
          pageKey={`publish:try:demo:${viewKey}`}
          themeKey={`publish:try:theme:demo:${viewKey}`}
          designs={[{ id: t.key, label: t.label, doc }]}
          baseTheme={v.ok ? v.value : NEUTRAL_LOOK}
          shop={sampleShopData(t.key, name)}
          title={name}
          framed={framed}
        />
      </DemoSite>
    </TryItProvider>
  );
}
