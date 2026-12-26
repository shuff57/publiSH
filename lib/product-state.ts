// Whether customers can see a product, in the owner's words. A product only sells when it is switched on
// AND its collection is the current one, so the list, the form and the note after a save all ask here.
// Plain data, safe on client and server.
import type { MenuStatus } from './catalog-types';

/** One line for the products list and the top of the product's own screen. */
export function productState(visible: boolean, status: MenuStatus | null | undefined, noun: string): { inShop: boolean; text: string } {
  if (!visible) return { inShop: false, text: 'Saved for later. Customers can’t see it yet.' };
  if (status === 'current') return { inShop: true, text: 'In your shop' };
  if (status === 'draft') return { inShop: false, text: `Not in your shop yet. Its ${noun} isn’t in your shop.` };
  if (status === 'past') return { inShop: false, text: `Not for sale now. Its ${noun} has ended.` };
  return { inShop: false, text: `Not in your shop yet. Choose a ${noun} for it.` };
}

/** A collection's own state, beside its name. */
export const MENU_STATE: Record<MenuStatus, string> = {
  current: 'In your shop',
  draft: 'Not in your shop yet',
  past: 'Not for sale now',
};

export type SavedProduct = {
  id: number;
  name: string;
  /** Its public page is /piece/<slug>. */
  slug?: string;
  visible: boolean;
  /** Customers can buy it now: switched on and in the current collection. */
  inShop: boolean;
  /** What was just done: put in the shop (or saved for the first time), changed, or taken out of sight. */
  what: 'new' | 'changed' | 'hidden';
  needsPhoto: boolean;
  menuId: number | null;
  /** How many there are, when they are counted. */
  have?: number;
  /** False while the whole shop is switched off. */
  live: boolean;
};

/** What a save did, and what that means for customers. */
export function savedMessage(p: SavedProduct, noun: string): { title: string; detail: string } {
  if (!p.visible)
    return p.what === 'hidden'
      ? { title: `${p.name} is hidden.`, detail: 'Customers can’t see it now.' }
      : { title: `${p.name} is saved for later.`, detail: 'Customers can’t see it yet.' };
  if (!p.inShop) return { title: `${p.name} is saved.`, detail: `Customers can’t buy it now, because its ${noun} isn’t in your shop.` };
  const detail = p.live ? '' : 'Customers will see it when your shop opens.';
  return p.what === 'changed'
    ? { title: `${p.name} is saved.`, detail: detail || 'Customers see your changes now.' }
    : { title: `${p.name} is in your shop.`, detail: [p.have ? `You have ${p.have}.` : p.have === 0 && 'You have 0, so customers see “Sold out”.', detail].filter(Boolean).join(' ') };
}
