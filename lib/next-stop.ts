// One way on after a message is sent (components/ContactPage.tsx): the shop, in the words Home's own button uses ("See our
// candles"), else the classes. Null when the site has neither. Server only.
import { listPublicClasses } from './classes';
import { homeHasShop } from './home-shop';
import { hasShop } from './legal';
import { shopWords } from './shop-words';
import { site } from './site';
import { getPageDoc } from './site-pages';
import type { PageDoc } from './builder/types';

export interface NextStop { label: string; href: string }

/** The words of Home's first button or link to the shop. */
export function shopLinkWords(doc: Pick<PageDoc, 'sections'>): string | null {
  for (const sec of doc.sections) {
    if (sec.hidden) continue;
    for (const v of Object.values(sec.content)) {
      const l = v as { label?: unknown; href?: unknown } | null;
      if (l && typeof l === 'object' && typeof l.label === 'string' && l.label.trim() && l.label.length <= 30 && /^\/?#(menu|products)$/.test(String(l.href))) return l.label.trim();
    }
  }
  return null;
}

export async function nextStop(db: D1Database): Promise<NextStop | null> {
  try {
    const words = shopWords(site());
    if (hasShop(site()) && (await homeHasShop(db))) {
      return { label: shopLinkWords(await getPageDoc(db, 'home')) ?? words.backHome.replace(/^Back to/, 'See'), href: words.backHref };
    }
    return site().classes && (await listPublicClasses(db)).length ? { label: 'See the classes', href: '/classes' } : null;
  } catch {
    return null;
  }
}
