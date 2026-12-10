// Server side of the page builder for 4U3D: which doc a page shows, and the live shop data its shop
// sections need (current menu, ratings, quotes, past menus). Only what the page uses is loaded.
import { cache } from 'react';
import { getCurrentMenuView, listPublicMenus } from './catalog';
import { getMakerPage, SAMPLE_MAKER } from './maker';
import { ordersCount, pieceRatings, salesCountMin, shopRating, testimonials } from './guest-book';
import { getCustomPage, getPageShare, getPublishedDoc } from './builder/store';
import type { PageDoc } from './builder/types';
import type { Metadata } from 'next';
import { firstPhoto, pageMetadata } from './page-meta';
import type { Menu, MenuView } from './catalog-types';
import type { PublicReview, Rating } from './guest-book';
import { defaultDoc, isPageKey, isStarterKey, PAGE_INFO, pageInfo, starterDoc, type PageKey } from '@/components/site-sections/defaults';
import { isTemplateKey, templateDoc } from '@/components/site-sections/templates';
import type { MakerPage } from './catalog-types';
import { site, siteTimeZone } from './site';
import { shopWords } from './shop-words';
import { listPublicClasses } from './classes';
import { formatWhen } from './zoned-time';
import { formatPrice } from './utils';

/** A built-in page before the owner changes it. Home is the site's starting template, if it has one. */
function builtInDoc(key: PageKey, maker: MakerPage): PageDoc {
  const s = site();
  if (key === 'home' && isTemplateKey(s.homeTemplate)) return templateDoc(s.homeTemplate, s.name);
  return defaultDoc(key, maker, s.shopWords !== 'menu', shopWords(s));
}

export interface ShopData {
  view: MenuView | null;
  ratings: Record<number, Rating>;
  shop: Rating;
  quotes: PublicReview[];
  orders: number;
  soldMin: number;
  past: (Menu & { pieceCount: number })[];
  /**
   * The name at the top of the menu card: the site's own (set on the server, since the card also
   * renders in the browser, where site() does not know the site), or a template's sample business.
   */
  brand?: string;
  /** Made-up products (components/site-sections/sample-shop.ts): shown, but not links. */
  sample?: boolean;
  /** The line under the current menu card, from the site's shop words (none when missing). */
  sign?: string;
  /** Classes open for booking (the Classes section; lib/classes.ts), soonest first. */
  classes?: ClassCard[];
}

/** A class on the Classes section: dates are already written out on the site's clock. */
export interface ClassCard {
  slug: string;
  name: string;
  summary: string;
  image: string;
  price: string;
  kind: 'class' | 'course';
  when: string;
  full: boolean;
}

const NEEDS_VIEW = new Set(['menuHero', 'menuCard', 'pieceGallery', 'products']);

/** A page the editor can open: Home and Maker (built in), or one the owner made. */
export interface PageInfo {
  key: string;
  name: string;
  path: string;
  /** Made by the owner: has its own address and settings, and is hidden until published. */
  custom: boolean;
  description: string;
  /** Custom pages only: has never been published, or was unpublished. */
  offline: boolean;
  /** Which sections it may have (SectionDef.scope); custom pages are 'page'. */
  kind: string;
  /** Fixed pages: what their own part is. */
  core?: string;
  /** Custom pages: the starting layout it was made from. */
  starter?: string;
  /** Search description and share picture can be set (custom pages and the main built-in pages). */
  shareable: boolean;
  shareImage: string;
}

/** Built-in pages whose search description and share picture the owner sets in Page settings. The piece
 *  and past-menu layouts take theirs from each piece and menu; the cart, sign-in and policies need none. */
export const SHAREABLE_PAGES = new Set<string>(['home', 'maker', 'custom', 'menus']);

export async function getPageInfo(db: D1Database, key: string): Promise<PageInfo | null> {
  if (isPageKey(key)) {
    const b = pageInfo(key, shopWords(site()));
    const shareable = SHAREABLE_PAGES.has(key);
    const share = shareable ? await getPageShare(db, key) : { description: '', shareImage: '' };
    return { key, name: b.name, path: b.path, kind: b.kind, core: b.core, custom: false, offline: false, shareable, ...share };
  }
  if (!/^c-[a-z0-9]{6,20}$/.test(key)) return null;
  const m = await getCustomPage(db, key);
  return m
    ? { key, name: m.title, path: `/${m.slug}`, kind: 'page', custom: true, description: m.description, offline: !m.isPublished, starter: m.starter, shareable: true, shareImage: m.shareImage }
    : null;
}

/** The layout a page starts from (and History's "original layout"). */
export async function originalDoc(db: D1Database, info: PageInfo): Promise<PageDoc> {
  return info.custom ? starterDoc(info.name, isStarterKey(info.starter) ? info.starter : 'blank') : builtInDoc(info.key as PageKey, info.kind === 'page' ? await getMakerPage(db) : SAMPLE_MAKER);
}

/** The page visitors see: the published doc, or the built-in layout. Read once per request (the page's
 *  metadata and its body both ask for it). */
export const getPageDoc = cache(async function getPageDoc(db: D1Database, key: PageKey): Promise<PageDoc> {
  const published = await getPublishedDoc(db, key);
  if (published) return published;
  // Only Home and Maker are built from the maker's words; the rest need no extra read.
  return builtInDoc(key, key === 'home' || key === 'maker' ? await getMakerPage(db) : SAMPLE_MAKER);
});

/** Search and link-preview metadata for a built-in page (Page settings, or the page's first photo). */
export async function builtInMetadata(db: D1Database, key: PageKey, title?: string): Promise<Metadata> {
  const [doc, share] = await Promise.all([getPageDoc(db, key), SHAREABLE_PAGES.has(key) ? getPageShare(db, key) : Promise.resolve({ description: '', shareImage: '' })]);
  let shareImage = share.shareImage;
  // Home's big photo is the current menu's lead piece (render.tsx MenuHero), not a photo of its own.
  if (!shareImage && !firstPhoto(doc) && typesOf(doc).has('menuHero')) {
    const view = await getCurrentMenuView(db).catch(() => null);
    const lead = view ? (view.courses[view.courses.length - 1]?.pieces[0] ?? view.pieces[0]) : null;
    shareImage = lead?.images[0] ?? '';
  }
  return pageMetadata({ title, description: share.description, shareImage, doc, path: PAGE_INFO[key].path });
}

/** Loads shop data for the section types on the page (all of them when `types` is omitted, for the editor). */
export async function loadShopData(db: D1Database, types?: Set<string>): Promise<ShopData> {
  const has = (t: string) => !types || types.has(t);
  const wantView = !types || [...types].some((t) => NEEDS_VIEW.has(t));
  const [view, menus] = await Promise.all([
    wantView ? getCurrentMenuView(db) : Promise.resolve(null),
    has('pastMenus') ? listPublicMenus(db) : Promise.resolve([]),
  ]);
  const guest = has('guestBook');
  const [ratings, shop, quotes, orders, soldMin] = await Promise.all([
    view && has('menuCard') ? pieceRatings(db, view.pieces.map((p) => p.id)) : Promise.resolve(new Map<number, Rating>()),
    guest ? shopRating(db) : Promise.resolve({ average: 0, count: 0 }),
    guest ? testimonials(db, 6) : Promise.resolve([]),
    guest ? ordersCount(db) : Promise.resolve(0),
    guest ? salesCountMin(db) : Promise.resolve(Number.MAX_SAFE_INTEGER),
  ]);
  return {
    view: view && view.pieces.length > 0 ? view : null,
    ratings: Object.fromEntries(ratings),
    shop,
    quotes,
    orders,
    soldMin,
    past: menus.filter((m) => m.status === 'past'),
    brand: site().name,
    sign: shopWords(site()).sign,
    ...(site().classes && has('classes') ? { classes: await classCards(db) } : {}),
  };
}

async function classCards(db: D1Database): Promise<ClassCard[]> {
  const tz = siteTimeZone();
  const list = await listPublicClasses(db).catch(() => []);
  return list.map((c) => ({
    slug: c.slug,
    name: c.name,
    summary: c.summary,
    image: c.image,
    price: c.priceCents ? formatPrice(c.priceCents / 100) : 'Free',
    kind: c.kind,
    when: c.dates[0] ? `${c.kind === 'course' ? `${c.dates.length} dates, from ` : ''}${formatWhen(c.dates[0].startsAt, tz)}` : '',
    full: c.kind === 'course' ? c.courseLeft === 0 : c.dates.every((d) => d.left === 0),
  }));
}

export function typesOf(doc: PageDoc): Set<string> {
  return new Set(doc.sections.filter((s) => !s.hidden).map((s) => s.type));
}
