'use client';

import Canvas from '@/components/builder/Canvas';
import { sectionName } from '@/lib/builder/ops';
import type { PageDoc } from '@/lib/builder/types';
import type { ShopData } from '@/lib/site-pages';
import { SECTION_DEFS } from './defs';
import PageView from './render';
import type { PageCtx } from './context';

/** The editor's preview of a 3D4U page: the engine's Canvas with this site's sections. */
export default function PageCanvas({ initialDoc, shop, title, ctx }: { initialDoc: PageDoc; shop: ShopData; title: string; ctx?: PageCtx }) {
  return (
    <Canvas initialDoc={initialDoc} labelOf={(s) => sectionName(s, SECTION_DEFS)}>
      {(doc, wrap) => <PageView doc={doc} shop={shop} title={title} editing wrap={wrap} ctx={ctx} />}
    </Canvas>
  );
}
