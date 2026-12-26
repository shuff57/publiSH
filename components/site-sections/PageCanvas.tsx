'use client';

import Canvas from '@/components/builder/Canvas';
import { fillDoc, type FactValues } from '@/lib/builder/facts';
import { sectionName } from '@/lib/builder/ops';
import type { PageDoc } from '@/lib/builder/types';
import type { ShopData } from '@/lib/site-pages';
import { SECTION_DEFS } from './defs';
import PageView from './render';
import type { PageCtx } from './context';

/**
 * The editor's preview of a 4U3D page: the engine's Canvas with this site's sections. Site facts are
 * shown filled in, as visitors see them; typing into the page starts from the saved {phone} (EditApi.raw).
 */
export default function PageCanvas({ initialDoc, shop, title, ctx, timeZone, facts }: { initialDoc: PageDoc; shop: ShopData; title: string; ctx?: PageCtx; timeZone?: string; facts?: FactValues }) {
  return (
    <Canvas initialDoc={initialDoc} labelOf={(s) => (s.shared ? `${sectionName(s, SECTION_DEFS)} (shared)` : sectionName(s, SECTION_DEFS))} timeZone={timeZone}>
      {(doc, wrap, editing) => <PageView doc={facts ? fillDoc(doc, facts, SECTION_DEFS) : doc} shop={shop} title={title} editing={editing} wrap={wrap} ctx={ctx} />}
    </Canvas>
  );
}
