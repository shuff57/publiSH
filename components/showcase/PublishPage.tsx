import type { Metadata } from 'next';
import TryIt, { TryItProvider } from './TryIt';
import PublishChrome from './PublishChrome';
import PlanTable from './PlanTable';
import CheckoutThanks from './CheckoutThanks';
import TemplatesGrid from './TemplatesGrid';
import RunningOn from './RunningOn';
import { PUBLISH_PAGES, designDoc, type PublishPageKey } from './publish-pages';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import { TEMPLATES, TEMPLATE_CATEGORIES } from '@/components/site-sections/templates';
import { TEMPLATE_STUDIES } from '@/components/site-sections/template-studies';
import { DESIGNED } from '@/components/site-sections/templates-designed';
import { SHOWCASE_THEME } from '@/lib/showcase';

// One of publiSH's own pages (components/showcase/publish-pages.ts) on the showcase Worker, with the
// Try it panel to switch its design and restyle it. The pages have no shop: nothing loads data.

const ORIGIN = 'https://publish.lefthanddev.com';
/** A picture of each page for link previews (public/templates/publish/share-*.jpg, 1200x630). */
const SHARE: Record<PublishPageKey, string> = { home: 'home', templates: 'templates', pricing: 'pricing', start: 'home' };

export function publishMetadata(key: PublishPageKey): Metadata {
  const p = PUBLISH_PAGES[key];
  const title = key === 'home' ? 'publiSH' : `${p.title} | publiSH`;
  const image = { url: `${ORIGIN}/templates/publish/share-${SHARE[key]}.jpg`, width: 1200, height: 630, alt: `publiSH: ${p.title}` };
  return {
    title: key === 'home' ? { absolute: `publiSH: ${p.title.toLowerCase()}` } : p.title,
    description: p.description,
    alternates: { canonical: `${ORIGIN}${p.path}` },
    openGraph: { title, description: p.description, url: `${ORIGIN}${p.path}`, siteName: 'publiSH', type: 'website', images: [image] },
    twitter: { card: 'summary_large_image', title, description: p.description, images: [image.url] },
  };
}

export default function PublishPage({ pageKey, template, art = false, makers, thanks = false }: { pageKey: PublishPageKey; template?: string; art?: boolean; makers: boolean; thanks?: boolean }) {
  const p = PUBLISH_PAGES[pageKey];
  const picked = template ? TEMPLATES.find((t) => t.key === template) : undefined;
  const core =
    pageKey === 'templates' ? (
      <TemplatesGrid
        key={art ? 'art' : 'templates'}
        art={art}
        templates={TEMPLATES.flatMap((t) => {
          const study = art ? TEMPLATE_STUDIES[t.key] : undefined;
          if (art && !study) return [];
          return [{ ...t, sample: t.sample ?? t.label, medium: study?.medium, image: study?.image }];
        })}
        categories={TEMPLATE_CATEGORIES}
      />
    ) : pageKey === 'pricing' ? (
      <PlanTable />
    ) : undefined;
  // The header's Try other looks button (PublishChrome, Home and Templates only: hasTryIt) and the panel (TryIt) share
  // whether it is open. The other pages draw the panel with no button anywhere.
  return (
    <TryItProvider>
      <PublishChrome current={p.path} makers={makers}>
        {/* Back from Checkout (lib/billing-stripe.ts success_url): above the page it returns to, so it is the first thing read. */}
        {thanks && <CheckoutThanks />}
        <TryIt
          pageKey={`publish:try:page:${p.key}`}
          themeKey="publish:try:theme:site"
          designs={p.designs.map((d) => ({ id: d.id, label: d.label, doc: designDoc(d) }))}
          baseTheme={SHOWCASE_THEME}
          shop={sampleShopData('', 'publiSH')}
          title={p.title}
          ctx={{ core, ...(picked ? { contactValues: { template: picked.label } } : {}) }}
          looks={DESIGNED.map((d) => ({ key: d.key, label: d.sample, look: d.look }))}
        />
        {pageKey === 'home' && <RunningOn />}
      </PublishChrome>
    </TryItProvider>
  );
}
