import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import SandboxEditor from '@/components/showcase/SandboxEditor';
import { TEMPLATES, TEMPLATE_CATEGORIES, templateDoc } from '@/components/site-sections/templates';
import { site } from '@/lib/site';
import { themeCss } from '@/lib/site-theme';
import { aiReady } from '@/lib/ai/client';

// publiSH's editor sandbox: the real page editor on one template's sample site, kept only in the
// visitor's browser tab (components/showcase/SandboxEditor.tsx). Showcase Worker only.
export const dynamic = 'force-dynamic';

const find = (key: string) => TEMPLATES.find((t) => t.key === key);

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }): Promise<Metadata> {
  const t = site().showcase ? find((await params).key) : undefined;
  return { title: t ? `Try the editor: ${t.label}` : 'Not found', robots: { index: false, follow: false } };
}

/** The editor's own chrome in Left Hand Dev's ink (the page inside keeps the template's look). */
const CHROME = themeCss({ palette: 'lhd-ink', accent: null, fonts: 'lhd', buttons: 'soft' });

export default async function SandboxEdit({ params }: { params: Promise<{ key: string }> }) {
  if (!site().showcase) notFound();
  const t = find((await params).key);
  if (!t) notFound();
  const name = t.sample ?? t.label;
  const { look: _look, ...doc } = templateDoc(t.key, name);
  void _look;
  const templates = TEMPLATES.map((x) => ({ ...x, doc: templateDoc(x.key, name), preview: x.ownLook ? `/templates/previews/${x.key}.webp` : undefined }));
  // Every photo the templates use, for the photo picker.
  const photos = [...new Set(JSON.stringify(templates.map((x) => x.doc)).match(/\/templates\/photos\/[a-z0-9-]+\.webp/g) ?? [])].sort();
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: CHROME }} />
      <SandboxEditor templateKey={t.key} label={t.label} name={name} doc={doc} templates={templates} categories={TEMPLATE_CATEGORIES} photos={photos} ai={aiReady()} />
    </>
  );
}
