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
};

const PLAIN: ShopWords = {
  heading: 'Shop',
  current: 'Shop',
  past: 'Past collections',
  backHome: 'Back to the shop',
  backHref: '/',
  cartEmpty: 'The shop is a good place to start.',
  noLonger: () => 'No longer available.',
  ask: 'Get in touch',
  custom: 'Contact',
  sign: '',
};

const FOOD: ShopWords = {
  heading: 'Menu',
  current: 'The menu',
  past: 'Past menus',
  backHome: 'Back to the menu',
  backHref: '/#menu',
  cartEmpty: 'The menu is a good place to start.',
  noLonger: () => 'No longer on the menu.',
  ask: 'Get in touch',
  custom: 'Contact',
  sign: '',
};

export function shopWords(s: Pick<SiteConfig, 'shopWords'> | { shopWords?: 'menu' | 'food' }): ShopWords {
  return s.shopWords === 'menu' ? MENU : s.shopWords === 'food' ? FOOD : PLAIN;
}
