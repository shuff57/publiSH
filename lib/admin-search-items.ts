// What "Find anything" can find on one site: every place in its menu (app/(admin)/admin/layout.tsx), then the actions, pages
// and settings behind those places. Each extra has the same condition as the screen it opens, so a result never
// leads to "Page not found" or to a card this site does not show.
import type { NavItem } from '@/components/AdminMobileMenu';
import { PAGE_INFO, PAGE_KEYS, pageInfo } from '@/components/site-sections/defaults';
import { siteLinks } from '@/components/site-sections/links';
import { servedPath } from '@/components/site-sections/page-status';
import type { AdminSearchItem } from './admin-search';
import { contactPathOf } from './contact-path';
import { GIFT_CARDS_SELLABLE } from './gift-card-flag';
import { hasOrderPolicies, hasShop, ORDER_POLICY_PATHS } from './legal';
import { productGroup, shopWords } from './shop-words';
import type { SiteConfig } from './sites';
import { isDropStore } from './storefront';

export interface AdminSearchState {
  /** Settings shows "Set up payments" (publiSH's payment connection is set up for this site). */
  connect: boolean;
  /** The site can ask publiSH to open it (lib/open-site.ts canAskToOpen). */
  askToOpen: boolean;
  /** The pages the owner made. */
  ownPages: { key: string; title: string }[];
}

/** Other words for the menu's own places. */
const MENU_WORDS: Record<string, string> = {
  '/admin': 'dashboard start overview',
  '/admin/pages/home': 'website home page editor words text photos pictures design build',
  '/admin/contacts': 'inbox contact form questions enquiries replies emails from visitors',
  '/admin/classes': 'lessons workshops courses bookings dates schedule calendar',
  '/admin/pieces': 'items things for sale shop store prices stock inventory',
  '/admin/orders': 'sales purchases shipping pack mark shipped handed over refunds cart reminder gift cards',
  '/admin/pages?view=facts': 'opening times open closed phone number email address location contact details business info',
  '/admin/pages': 'website pages list',
  '/admin/pages?view=tools': 'tools more links sections',
  '/admin/menus': 'group season categories',
  '/admin/restock': 'sold out back in stock waiting list',
  '/admin/discounts': 'coupon promo code sale offer money off',
  '/admin/custom': 'custom quote private listing commission bespoke',
  '/admin/email': 'mailing list campaign subscribers send news marketing',
  '/admin/reviews': 'ratings testimonials stars google review feedback',
  '/admin/report': 'statistics stats analytics numbers traffic visitors performance',
  '/admin/settings': 'preferences options account',
  '/admin/domain': 'web address url www own name .com website address',
  '/admin/policies': 'privacy terms returns legal rules',
  '/admin/privacy-requests': 'delete data gdpr erase forget customer information request',
  '/admin/get-started': 'setup checklist launch first steps',
  '/admin/help': 'how support guide instructions',
  '/admin/whats-new': 'updates new features changes videos',
  '/': 'view preview visit live website',
};

/** The menu's places, with the name of the menu section each is in. */
function flatten(nav: readonly NavItem[], inside = 'Menu'): { href: string; label: string; hint: string }[] {
  return nav.flatMap((n) => ('children' in n ? flatten(n.children, n.label === 'More' ? 'Menu' : n.label) : [{ href: n.href, label: n.label, hint: inside }]));
}

export function adminSearchItems(s: SiteConfig, nav: readonly NavItem[], { connect, askToOpen, ownPages }: AdminSearchState): AdminSearchItem[] {
  const shop = hasShop(s);
  /** Sells from a cart: orders, shipping, taxes. A site that takes orders by message has none of these. */
  const cart = hasOrderPolicies(s);
  const words = shopWords(s);
  const item = (href: string, label: string, hint: string, other = '', common = false): AdminSearchItem => ({ href, label, hint, ...(other ? { words: other } : {}), ...(common ? { common } : {}) });
  const settings = (id: string, label: string, other: string) => item(`/admin/settings#${id}`, label, 'Settings', other);
  const editor = (panel: string, label: string, other: string, common = false) => item(`/admin/pages/home?panel=${panel}`, label, 'Edit my site', other, common);

  const menu = flatten(nav).map((n) => item(n.href, n.label, n.hint, MENU_WORDS[n.href], n.href === '/admin/pages/home' || n.href === '/admin/pages?view=facts' || n.href === '/admin/contacts'));
  const actions = [
    ...(shop ? [
      item('/admin/pieces/new', 'Add a product', 'Products', 'new item create sell upload', true),
      item('/admin/menus/new', `New ${productGroup(s).noun}`, productGroup(s).plural, 'add create group season category'),
      item('/admin/pieces/import', 'Bring things over from Etsy', 'Products', 'import copy move shop listings'),
    ] : []),
    ...(s.showcase ? [] : [item('/admin/settings#classes', 'Switch classes on or off', 'Settings', 'teach lessons workshops courses bookings')]),
    ...(!s.showcase && s.noShop ? [item('/admin/settings#selling', 'Start selling on your site', 'Settings', 'shop products cart payments store')] : []),
    ...(s.classes ? [
      item('/admin/classes/new', 'Add a class', 'Classes', 'new create lesson workshop course date', true),
      item('/admin/classes/passes', 'Class passes', 'Classes', 'bundle several classes punch card package'),
    ] : []),
    ...(shop && GIFT_CARDS_SELLABLE ? [item('/admin/gift-cards', 'Gift cards', 'Orders', 'voucher certificate present')] : []),
    item('/admin/custom/new', 'New special request', 'Special requests', 'add create custom quote private listing payment link'),
    item('/admin/contacts?view=people', 'Address book', 'Messages', 'customers people contacts list tags'),
    ...(askToOpen ? [item('/admin/open', 'Ask to open my site', 'Your site', 'go live launch publish let everyone see')] : []),
  ];
  const site = [
    editor('logo', 'Change your logo', 'brand mark picture header', true),
    editor('looks', 'Colors and fonts', 'site colours style theme look design typeface lettering buttons'),
    editor('menus', 'Website links', 'navigation menu header footer tabs top bottom'),
    editor('add', 'Add a part to your home page', 'section block gallery photo map video form insert'),
    editor('settings', 'Home page settings for search', 'google seo description share picture title search engines'),
    item('/admin/pages?view=choose', 'Make a new page', 'Pages', 'add create another'),
    item('/admin/pages/check-site', 'Check site', 'Site tools', 'problems errors fix accessibility seo broken links'),
    item('/admin/pages?view=shared', 'Shared sections', 'Site tools', 'reuse parts on several pages'),
    item('/admin/pages?view=moved', 'Old addresses', 'Site tools', 'redirect moved links'),
    ...(s.showcase ? [] : [item('/admin/pages?view=visits', 'Visits', 'Site tools', 'visitors views traffic statistics analytics')]),
  ];
  const served = { links: siteLinks(s), contactPath: contactPathOf(s) };
  const builtIn = PAGE_KEYS.filter((key) => {
    const page = PAGE_INFO[key];
    if (key === 'home') return false;
    if (!cart && (page.group === 'shopping' || ORDER_POLICY_PATHS.includes(page.path))) return false;
    if (!shop && (page.kind === 'piece' || page.kind === 'pastMenu' || page.kind === 'menus')) return false;
    return servedPath({ key, ...page }, served) !== null;
  }).map((key) => item(`/admin/pages/${key}`, `Edit page: ${pageInfo(key, words).name}`, 'Pages', `${PAGE_INFO[key].path.replace(/[/…-]+/g, ' ')}${PAGE_INFO[key].group === 'policies' ? ' policy' : ''}`));
  const own = ownPages.map((p) => item(`/admin/pages/${encodeURIComponent(p.key)}`, `Edit page: ${p.title || 'Untitled page'}`, 'Pages'));

  const cards = [
    ...(connect ? [settings('stripe-connect', 'Set up payments', 'stripe bank card money payout get paid')] : []),
    settings('launch', 'Open or close your site', `take shop store offline online live holiday vacation closed message ${cart ? 'go live set up payments stripe' : 'go live'}`),
    ...(cart ? [
      settings('st-ship', 'Shipping charges', 'delivery postage free shipping rate cost'),
      settings('st-pickup', 'Local pickup', 'collect collection in person private pickup details address'),
      settings('st-mail', 'Where new order emails go', 'email notification alerts'),
      settings('settings-taxes', 'Sales tax', 'taxes vat'),
      settings('st-proof', 'Sold numbers', 'sales counts show how many sold'),
      item('/admin/settings#pf-title', 'Product feeds', 'Settings', 'google shopping pinterest facebook catalog'),
    ] : []),
    ...(isDropStore(s) ? [settings('ann-title', 'Announcement bar', 'banner notice message top')] : []),
    settings('sl-title', 'Social links', 'instagram facebook tiktok youtube social media'),
    settings('sb-title', 'Share buttons', 'social share facebook pinterest'),
    ...(s.showcase ? [] : [
      settings('ai-crawlers-title', 'AI training crawlers', 'artificial intelligence bots block'),
      settings('mk-title', 'Makers market', 'directory listing craft publish makers'),
    ]),
    settings('pw-title', 'Your password', 'sign in login account and downloads'),
    settings('admins-title', 'People who can sign in', 'admins invite someone add staff helper team user'),
    settings('st-export', 'Download your site', 'export backup copy take with you'),
  ];
  return [...menu, ...actions, ...site, ...cards, ...builtIn, ...own];
}
