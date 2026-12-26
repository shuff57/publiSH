import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import SandboxEditor from '@/components/showcase/SandboxEditor';
import { TEMPLATES, EDITOR_TEMPLATE_CATEGORIES, EDITOR_TEMPLATES, templateDoc } from '@/components/site-sections/templates';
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

export default async function SandboxEdit({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ art?: string }> }) {
  if (!site().showcase) notFound();
  const t = find((await params).key);
  if (!t) notFound();
  const art = (await searchParams).art === '1';
  const name = t.sample ?? t.label;
  const { look: _look, ...doc } = templateDoc(t.key, name, art);
  void _look;
  const templates = EDITOR_TEMPLATES.map((x) => ({ ...x, doc: templateDoc(x.baseKey, name, x.art) }));
  // Every photo the templates use, for the photo picker.
  const photos = [...new Set(JSON.stringify(templates.map((x) => x.doc)).match(/\/templates\/photos\/[a-z0-9-]+\.webp/g) ?? [])].sort();
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: CHROME }} />
      <SandboxEditor templateKey={t.key} label={t.label} name={name} art={art} doc={doc} templates={templates} categories={EDITOR_TEMPLATE_CATEGORIES} photos={photos} ai={aiReady()} />
    </>
  );
}
