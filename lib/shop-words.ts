// The words the shop pages use around products. 4U3D sells a seasonal "menu" of "pieces" and takes
// "bespoke" requests (SiteConfig.shopWords = 'menu'); a restaurant serves "the menu" ('food'); every
// other site gets plain shop words, so a candle maker or a bakery never reads 4U3D's menu language.
// Plain data, safe on client and server.
import type { SiteConfig } from './sites';

export interface ShopWords {
  /** The footer column with the shop's links. */
  heading: string;
  /** Footer link to the home page's products. */
  current: string;
  /** /menus: its title and the footer link. */
  past: string;
  /** Home link from the cart and the order page. */
  backHome: string;
  backHref: string;
  /** The empty cart's line. */
  cartEmpty: string;
  /** A product page whose collection has ended. */
  noLonger: (collection: string) => string;
  /** The link to /custom from the offline and order pages. */
  ask: string;
  /** /custom: its title. */
  custom: string;
  /** The line at the foot of the current menu card; empty for none. */
  sign: string;
  /** One thing for sale, and several: "3 dishes". */
  items: [string, string];
  /** /menus: the line under its title, while the owner has not written one. */
  pastIntro: string;
  /** /maker: its name in the tab, Admin → Pages and the link picker. */
  about: string;
}

const MENU: ShopWords = {
  heading: 'Shop',
  current: 'The current menu',
  past: 'Past menus',
  backHome: 'Back to the menu',
  backHref: '/#menu',
  cartEmpty: 'The current menu is a good place to start.',
  noLonger: (m) => `From ${m}. No longer available.`,
  ask: 'Ask about a bespoke piece',
  custom: 'Bespoke pieces & repairs',
  sign: 'Chosen and finished by hand.',
  items: ['piece', 'pieces'],
  pastIntro: 'Every season gets a new menu, and the old one is retired. Pieces from past menus can still be made again as a bespoke order.',
  about: 'The maker',
};

const PLAIN: ShopWords = {
  heading: 'Shop',
  current: 'Shop',
  past: 'Past products',
  backHome: 'Back to the shop',
  // The products on the home page, where "Shop" in the menu goes too.
  backHref: '/#menu',
  cartEmpty: 'The shop is a good place to start.',
  noLonger: () => 'No longer available.',
  ask: 'Contact us',
  custom: 'Contact',
  sign: '',
  items: ['product', 'products'],
  pastIntro: 'Things we sold before. You can still look at them.',
  about: 'Our story',
};

const FOOD: ShopWords = {
  heading: 'Menu',
  current: 'The menu',
  past: 'Past menus',
  backHome: 'Back to the menu',
  backHref: '/#menu',
  cartEmpty: 'The menu is a good place to start.',
  noLonger: () => 'No longer on the menu.',
  ask: 'Contact us',
  custom: 'Contact',
  sign: '',
  items: ['dish', 'dishes'],
  pastIntro: 'Earlier menus stay here to browse.',
  about: 'Our story',
};

export function shopWords(s: Pick<SiteConfig, 'shopWords'> | { shopWords?: 'menu' | 'food' }): ShopWords {
  return s.shopWords === 'menu' ? MENU : s.shopWords === 'food' ? FOOD : PLAIN;
}

/** Keep product grouping labels consistent with the storefront, including food menus. */
export function productGroup(s: Pick<SiteConfig, 'shopWords'>) {
  return s.shopWords === 'menu' || s.shopWords === 'food'
    ? { name: 'Menu', noun: 'menu', plural: 'Menus' }
    : { name: 'Collection', noun: 'collection', plural: 'Collections' };
}

/** The heading over other products where the group's name stays out of it (components/site-sections/render-pages.tsx). */
export const PIECE_MORE_PLAIN = 'You may also like';
