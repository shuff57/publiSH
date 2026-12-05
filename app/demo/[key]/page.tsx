import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TEMPLATES, templateDoc } from '@/components/site-sections/templates';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import DemoSite from '@/components/showcase/DemoSite';
import TryIt from '@/components/showcase/TryIt';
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

export default async function Demo({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ in?: string; shot?: string }> }) {
  if (!site().showcase) notFound();
  const t = find((await params).key);
  if (!t) notFound();
  const sp = await searchParams;
  const name = t.sample ?? t.label;
  const { look, ...doc } = templateDoc(t.key, name);
  const v = validateTheme(look ?? NEUTRAL_LOOK);
  return (
    <DemoSite name={name} label={t.label} templateKey={t.key} category={t.category} framed={sp.in === 'viewer'}>
      {/* The visitor can restyle the sample (Try it); ?shot=1 hides the button for card pictures. */}
      <TryIt
        pageKey={`publish:try:demo:${t.key}`}
        themeKey={`publish:try:theme:demo:${t.key}`}
        designs={[{ id: t.key, label: t.label, doc }]}
        baseTheme={v.ok ? v.value : NEUTRAL_LOOK}
        shop={sampleShopData(t.key, name)}
        title={name}
        hideButton={sp.shot === '1'}
      />
    </DemoSite>
  );
}
