// Server side of the page builder for 4U3D: which doc a page shows, and the live shop data its shop
// sections need (current menu, ratings, quotes, past menus). Only what the page uses is loaded.
import { cache } from 'react';
import { getCurrentMenuView, listPublicMenus } from './catalog';
import { getMakerPage, SAMPLE_MAKER } from './maker';
import { ordersCount, pieceRatings, salesCountMin, shopRating, testimonials } from './guest-book';
import { getCustomPage, getPageShare, getPublishedDoc, getSearchTitle, getShareText } from './builder/store';
import type { PageDoc } from './builder/types';
import { showingNow } from './builder/when';
import { fillDoc, mayUseFacts } from './builder/facts';
import { siteFacts } from './site-facts';
import { sharedForVisitors } from './shared-sections';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import type { Metadata } from 'next';
import { firstPhoto, pageMetadata } from './page-meta';
import type { Menu, MenuView } from './catalog-types';
import type { PublicReview, Rating } from './guest-book';
import { defaultDoc, homeDefault, isPageKey, storyDefault, untouchedMaker, isStarterKey, PAGE_INFO, pageInfo, starterDoc, type PageKey } from '@/components/site-sections/defaults';
import { isTemplateKey, templateDoc, withClasses, type TemplateKey } from '@/components/site-sections/templates';
import type { MakerPage } from './catalog-types';
import { site, siteTimeZone } from './site';
import { isDropStore } from './storefront';
import { loadFeedsFor, type FeedResult } from './feed';
import { snippetsForPage } from './html-snippets';
import { snippetNamesOf } from './snippet-id';
import { shopWords } from './shop-words';
import { listPublicClasses } from './classes';
import { formatWhen } from './zoned-time';
import { formatPrice } from './utils';
import { hasOrderPolicies, hasShop } from './legal';
import { contactPathOf } from './contact-path';
import { shopSection } from './shop-section';
import { tryPickFor } from './try-render';
import { withVersion } from './try-tests';
import { canonicalOn } from './canonical';

/** A template as this site would use it: its own name, and its real classes when it takes bookings. */
export function siteTemplateDoc(key: TemplateKey, art = false, name = site().name): PageDoc {
  const doc = templateDoc(key, name, art);
  return site().classes ? withClasses(doc) : doc;
}

/** A built-in page before the owner changes it. Home is the site's starting template, if it has one. */
function builtInDoc(key: PageKey, maker: MakerPage): PageDoc {
  const s = site();
  if (key === 'home' && isTemplateKey(s.homeTemplate)) return siteTemplateDoc(s.homeTemplate);
  // Only the built-in layout: a Home its owner has saved is a row of its own and is read before this.
  if (key === 'home' && s.key === '4u3d') return homeDefault(maker, true);
  // "Our story" nobody has written yet: 4U3D's sample story is about 3D printing, so other sites get plain words.
  if (key === 'maker' && s.shopWords !== 'menu' && untouchedMaker(maker)) {
    const w = shopWords(s);
    const hero = isTemplateKey(s.homeTemplate) ? templateDoc(s.homeTemplate, s.name).sections.find((x) => typeof x.content.image === 'string' && x.content.image) : undefined;
    return storyDefault({
      name: s.name,
      about: s.description,
      ...(hero ? { photo: { src: String(hero.content.image), alt: String(hero.content.imageAlt ?? '') } } : {}),
      ...(hasShop(s) && (!isTemplateKey(s.homeTemplate) || shopSection(templateDoc(s.homeTemplate, s.name))) ? { next: { label: w.current, href: w.backHref } } : s.classes ? { next: { label: 'Book a class', href: '/classes' } } : {}),
    });
  }
  return defaultDoc(key, maker, s.shopWords !== 'menu', shopWords(s), hasOrderPolicies(s) ? false : s.orderBy?.href.startsWith('tel:') ? 'phone' : 'message');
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
  /** A drop shop's own look for its sections (lib/storefront.ts). */
  storefront?: 'drop';
  /** Made-up products (components/site-sections/sample-shop.ts): shown, but not links. */
  sample?: boolean;
  /** The line under the current menu card, from the site's shop words (none when missing). */
  sign?: string;
  /** Classes open for booking (the Classes section; lib/classes.ts), soonest first. */
  classes?: ClassCard[];
  /** The page's Feed list sections' feeds, by "<address>#<list>" (lib/feed.ts). */
  feeds?: Record<string, FeedResult>;
  /** The site's HTML snippets, already cleaned on the server, by short name (lib/html-snippets.ts snippetsForPage). */
  snippets?: Record<string, string>;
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
  /** Hidden from search (Page settings; migration 0100). */
  noindex: boolean;
  /** Its own search title, or '' (Page settings; migration 0114). */
  searchTitle: string;
  /** Its own share title and share text, or '' (Page settings → Share title, Share text; migration 0117). */
  shareTitle: string;
  shareDescription: string;
}

/** Built-in pages whose search description and share picture the owner sets in Page settings. The piece
 *  and past-menu layouts take theirs from each piece and menu; the cart, sign-in and policies need none. */
export const SHAREABLE_PAGES = new Set<string>(['home', 'maker', 'custom', 'menus']);

export async function getPageInfo(db: D1Database, key: string): Promise<PageInfo | null> {
  if (isPageKey(key)) {
    const b = pageInfo(key, shopWords(site()));
    const shareable = SHAREABLE_PAGES.has(key);
    const [share, searchTitle, shareText] = shareable
      ? await Promise.all([getPageShare(db, key), getSearchTitle(db, key), getShareText(db, key)])
      : [{ description: '', shareImage: '', noindex: false }, '', { title: '', description: '' }];
    return { key, name: b.name, path: key === 'custom' ? contactPathOf(site()) : b.path, kind: b.kind, core: b.core, custom: false, offline: false, shareable, ...share, searchTitle, shareTitle: shareText.title, shareDescription: shareText.description };
  }
  if (!/^c-[a-z0-9]{6,20}$/.test(key)) return null;
  const [m, searchTitle, shareText] = await Promise.all([getCustomPage(db, key), getSearchTitle(db, key), getShareText(db, key)]);
  return m
    ? { key, name: m.title, path: `/${m.slug}`, kind: 'page', custom: true, description: m.description, offline: !m.isPublished, starter: m.starter, shareable: true, shareImage: m.shareImage, noindex: m.noindex, searchTitle, shareTitle: shareText.title, shareDescription: shareText.description }
    : null;
}

/** The layout a page starts from (and History's "original layout"). */
export async function originalDoc(db: D1Database, info: PageInfo): Promise<PageDoc> {
  return info.custom ? starterDoc(info.name, isStarterKey(info.starter) ? info.starter : 'blank') : builtInDoc(info.key as PageKey, info.kind === 'page' ? await getMakerPage(db) : SAMPLE_MAKER);
}

/** A published page as visitors see it at this moment: sections outside their dates left out (lib/builder/when.ts). */
export function onSiteNow(doc: PageDoc, now = Date.now()): PageDoc {
  return showingNow(doc, now, siteTimeZone());
}

/**
 * A published page as visitors see it at this moment: shared sections put in, sections outside their dates left out, and site
 * facts ({phone}, {lesson price}) filled in (lib/builder/facts.ts). Facts are read only when the page
 * uses one.
 */
export async function liveDoc(db: D1Database, doc: PageDoc, now = Date.now()): Promise<PageDoc> {
  // Shared sections first (lib/builder/shared.ts): their dates and facts are theirs.
  const shown = onSiteNow(await sharedForVisitors(db, doc), now);
  if (!mayUseFacts(shown.sections)) return shown;
  return fillDoc(shown, (await siteFacts(db)).values, SECTION_DEFS);
}

/** The page visitors see: the published doc, or the built-in layout. Read once per request (the page's
 *  metadata and its body both ask for it). */
export const getPageDoc = cache(async function getPageDoc(db: D1Database, key: PageKey): Promise<PageDoc> {
  const published = await getPublishedDoc(db, key);
  if (published) {
    // A try-it test on the page (lib/try-tests.ts): this page load's version, before facts are filled in.
    const pick = await tryPickFor(db, key);
    return liveDoc(db, pick ? withVersion(published, pick.test, pick.version) : published);
  }
  // Only Home and Maker are built from the maker's words; the rest need no extra read.
  return builtInDoc(key, key === 'home' || key === 'maker' ? await getMakerPage(db) : SAMPLE_MAKER);
});

/** Search and link-preview metadata for a built-in page (Page settings, or the page's first photo). */
export async function builtInMetadata(db: D1Database, key: PageKey, title?: string): Promise<Metadata> {
  const shareable = SHAREABLE_PAGES.has(key);
  const [doc, share, canonical, searchTitle, shareText] = await Promise.all([
    getPageDoc(db, key),
    shareable ? getPageShare(db, key) : Promise.resolve({ description: '', shareImage: '', noindex: false }),
    canonicalOn(db),
    shareable ? getSearchTitle(db, key) : Promise.resolve(''),
    shareable ? getShareText(db, key) : Promise.resolve({ title: '', description: '' }),
  ]);
  let shareImage = share.shareImage;
  // Home's big photo is the current menu's lead piece (render.tsx MenuHero), not a photo of its own.
  if (!shareImage && !firstPhoto(doc) && typesOf(doc).has('menuHero')) {
    const view = await getCurrentMenuView(db).catch(() => null);
    const lead = view ? (view.courses[view.courses.length - 1]?.pieces[0] ?? view.pieces[0]) : null;
    shareImage = lead?.images[0] ?? '';
  }
  return pageMetadata({ title, searchTitle, shareTitle: shareText.title, shareDescription: shareText.description, description: share.description, shareImage, noindex: share.noindex, doc, path: key === 'custom' ? contactPathOf(site()) : PAGE_INFO[key].path, canonical });
}

/** Loads shop data for the section types on the page (all of them when `types` is omitted, for the editor). */
/** `doc`: the page, so the feeds its Feed list sections read are loaded with it (lib/feed.ts). */
export async function loadShopData(db: D1Database, types?: Set<string>, doc?: PageDoc): Promise<ShopData> {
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
    ...(isDropStore(site()) ? { storefront: 'drop' as const } : {}),
    sign: shopWords(site()).sign,
    ...(site().classes && has('classes') ? { classes: await classCards(db) } : {}),
    ...(doc && has('feedList') ? { feeds: await loadFeedsFor(doc) } : {}),
    // HTML blocks and Numbered list cards show snippets (lib/snippet-id.ts snippetsIn); a page naming none reads nothing.
    ...(has('htmlBlock') || has('numberedList') ? { snippets: await snippetsForPage(db, doc ? snippetNamesOf(doc) : undefined) } : {}),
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
