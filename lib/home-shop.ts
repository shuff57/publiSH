// Whether Home has a place where the shop shows, with something in it. Server only.
import { getPageDoc } from './site-pages';
import { shopSection } from './shop-section';
import type { MenuLink } from './site-menus';

/** False only when it is known: a failed read keeps the link. */
export async function homeHasShop(db: D1Database): Promise<boolean> {
  const something = db.prepare(`SELECT 1 FROM products p JOIN menus m ON m.id = p.menu_id
    WHERE m.status = 'current' AND p.visible = 1 AND p.archived_at IS NULL LIMIT 1`).first();
  return Promise.all([getPageDoc(db, 'home'), something]).then(([doc, row]) => shopSection(doc) !== null && !!row).catch(() => true);
}

/** The header a site starts with, without its Shop link when nothing is for sale or Home has no shop to land on. An
 *  owner's saved header is never changed. */
export function headerThatLeads(header: MenuLink[], builtIn: MenuLink[], shopShows: boolean): MenuLink[] {
  if (shopShows || JSON.stringify(header) !== JSON.stringify(builtIn)) return header;
  return header.filter((l) => l.href !== '/#menu');
}
