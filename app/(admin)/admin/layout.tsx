import { productGroup } from '@/lib/shop-words';
import { hasOrderPolicies, hasShop, LEGAL } from '@/lib/legal';
import { launchPaymentProblems, paymentRequestMode } from '@/lib/payment-setup';
import { PaymentRequestProvider } from '@/components/admin-ui/PaymentSetupRequest';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { recoveryKey } from '@/lib/product-recovery';
import { auth } from '@/lib/auth/config';
import { listPageStatus } from '@/lib/builder/store';
import { getD1 } from '@/lib/db';
import { countUnshipped } from '@/lib/admin-orders';
import { countToAnswer } from '@/lib/contact-replies';
import { Eye } from '@phosphor-icons/react/dist/ssr';
import SeeOnSite from '@/components/admin-ui/SeeOnSite';
import ShopStatusLink from '@/components/admin-ui/ShopStatusLink';
import { getShopStatus } from '@/lib/go-live';
import { MenuDraftProvider } from '@/components/admin-ui/MenuDraft';
import { ProductDraftProvider } from '@/components/admin-ui/NewProductDraft';
import AdminMobileMenu from '@/components/AdminMobileMenu';
import AdminTabs, { AdminNav, type AdminPlace } from '@/components/AdminTabs';
import AdminSearch from '@/components/admin-ui/AdminSearch';
import { adminSearchItems } from '@/lib/admin-search-items';
import { connectConfig } from '@/lib/stripe-connect';
import { EDIT_SITE } from '@/lib/admin-home';
import type { NavItem } from '@/components/AdminMobileMenu';
import Wordmark from '@/components/showcase/Wordmark';
import { ADMIN_THEME, themeCss } from '@/lib/site-theme';
import styles from './admin-layout.module.css';
import { site } from '@/lib/site';
import { isOpenPreview, isTrial } from '@/lib/preview';
import { canAskToOpen, openRequestMode } from '@/lib/open-site';
import { syncPiecesSoon } from '@/lib/credits-site';
import { shopDomainAvailable } from '@/lib/shop-domain-client';
import { isDropStore } from '@/lib/storefront';

export const metadata = { title: 'Admin' };
// One admin look for every site on the platform (decided 2026-12-06): publiSH's own, Left Hand Dev's
// colours light or dark with the device, whatever the site's style. The site's pages still preview in
// their own style inside the editor. The client's logo sits next to publiSH's at the top.
export const viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F4F4F1' },
    { media: '(prefers-color-scheme: dark)', color: '#1B1E23' },
  ],
  colorScheme: 'light dark' as const,
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // publiSH's own site has no shop admin: /admin there is the platform owner's page, which checks its
  // own session (app/(admin)/admin/page.tsx, lib/publish-owner.ts). Auth.js is never asked.
  if (site().showcase) return <>{children}</>;
  const session = await auth();
  if (!session || session.user?.role !== 'admin') {
    redirect('/login?callbackUrl=/admin');
  }
  syncPiecesSoon(getD1());

  // Badge on Orders = paid orders not shipped yet. A failure here (for example a DB hiccup) must not
  // take the whole admin shell down, so it just shows no badge.
  let unshipped = 0;
  try {
    unshipped = await countUnshipped(getD1());
  } catch (err) {
    console.error('[admin-layout] unshipped count failed', err);
  }
  // Badge on Messages = people waiting for an answer; opening a message is not answering it. Same rule: a failure shows
  // no badge.
  let toAnswer = 0;
  try {
    toAnswer = await countToAnswer(getD1());
  } catch (err) {
    console.error('[admin-layout] to-answer count failed', err);
  }
  const pageDrafts = await listPageStatus(getD1()).then(rows => Array.from(rows.values()).filter(row => row.hasDraft).length).catch(() => 0);
  const { live } = await getShopStatus(getD1());
  const s = site();
  // Its still wordmark if it has one (a logo may be animated), else its logo, else its name.
  const mark = s.wordmark ?? s.logo;
  const shop = hasShop(s);
  const preview = isTrial() ? 'Trial' : isOpenPreview() ? 'Preview' : undefined;
  const openAsked = canAskToOpen() && (await openRequestMode(getD1()).catch(() => 'direct')) === 'sent';
  const paymentsNeeded = shop && !live && (await launchPaymentProblems()).length > 0;
  const requested = paymentsNeeded && (await paymentRequestMode(getD1()).catch(() => 'manual')) === 'sent';
  let recovery = null;
  try {
    const env = getCloudflareContext().env as { AUTH_SECRET?: string };
    recovery = await recoveryKey(env.AUTH_SECRET || process.env.AUTH_SECRET || '', s.key, session.user.id, session.user.email ?? '');
  } catch {
    // Without recovery the in-memory copy still works for this tab.
  }
  const menuIds = shop && recovery ? await getD1().prepare('SELECT id FROM menus').all<{ id: number }>()
    .then(rows => rows.results.map(row => row.id)).catch(() => null) : null;
  // The everyday places come first and by their own names; everything else is one press further, under More.
  // A site whose orders come by message (hasOrderPolicies) has no order list to look after, so no Orders place.
  const takesOrders = hasOrderPolicies() || unshipped > 0;
  const messages = { href: '/admin/contacts', label: 'Messages', badge: toAnswer, badgeLabel: `${toAnswer} to answer` };
  const orders = { href: '/admin/orders', label: 'Orders', badge: unshipped, badgeLabel: `${unshipped} to pack` };
  const places: AdminPlace[] = [
    { href: '/admin', label: 'Home' },
    { href: EDIT_SITE, label: 'Edit my site', short: 'Edit site', unpublished: pageDrafts },
    messages,
    ...(s.classes ? [{ href: '/admin/classes', label: 'Classes' }] : []),
    ...(shop ? [{ href: '/admin/pieces', label: 'Products' }] : []),
    ...(shop && takesOrders ? [orders] : []),
  ];
  const domain = shopDomainAvailable();
  const nav: NavItem[] = [
    ...places.map(({ href, label, badge, badgeLabel }) => ({ href, label, badge, badgeLabel })),
    { href: '/admin/pages?view=facts', label: 'Phone, address and hours' },
    { label: 'More', children: [
      { href: '/admin/pages', label: 'All pages' },
      { href: '/admin/pages?view=tools', label: 'Site tools' },
      ...(shop ? [{ href: '/admin/menus', label: productGroup(s).plural }] : []),
      ...(isDropStore(s) ? [{ href: '/admin/restock', label: 'Waiting for restock' }] : []),
      ...(shop && hasOrderPolicies() ? [{ href: '/admin/discounts', label: 'Discounts' }] : []),
      // Its order list still holds the reminder switch and gift cards.
      ...(shop && !takesOrders ? [{ href: '/admin/orders', label: 'Orders' }] : []),
      { href: '/admin/custom', label: 'Special requests' },
      { href: '/admin/email', label: 'Email newsletters' },
      { href: '/admin/reviews', label: 'Reviews' },
      { href: '/admin/report', label: 'Monthly report' },
    ] },
    { label: 'Settings', children: [
      { href: '/admin/settings', label: 'Site settings' },
      ...(domain ? [{ href: '/admin/domain', label: 'Domain' }] : []),
      { href: '/admin/policies', label: 'Policies' },
      { href: '/admin/privacy-requests', label: 'Privacy requests' },
    ] },
    { label: 'Help', children: [
      { href: '/admin/get-started', label: 'Get started' },
      { href: '/admin/help', label: 'Help' },
      { href: '/admin/whats-new', label: 'What’s new' },
    ] },
    { href: '/', label: 'See my site' },
  ];

  // "Find anything" is built from the menu above. It also opens the owner's own pages; a failed read only leaves them out.
  const ownPages = await Promise.resolve()
    .then(() => getD1().prepare('SELECT key, title FROM site_pages WHERE slug IS NOT NULL ORDER BY created_at, key').all<{ key: string; title: string | null }>())
    .then(rows => (rows.results ?? []).map(r => ({ key: r.key, title: r.title ?? '' })))
    .catch(() => []);
  const searchItems = adminSearchItems(s, nav, { connect: connectConfig() !== null, askToOpen: canAskToOpen(), ownPages });

  return (
    <ProductDraftProvider key={recovery ? session.user.id : undefined} recovery={recovery} shop={shop}>
    <MenuDraftProvider ids={menuIds}>
    <PaymentRequestProvider siteName={s.name} siteUrl={LEGAL.siteUrl} requested={requested}>
    <div className={styles.shell}>
      {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
      <style dangerouslySetInnerHTML={{ __html: themeCss(ADMIN_THEME, `.${styles.shell}`) }} />
      <header className={styles.header}>
        <Link href="/admin" className={styles.brand} aria-label={`${s.name} admin, on publiSH`}>
          <Wordmark className={styles.wordmark} />
          <span className={styles.brandSep} aria-hidden="true" />
          {mark ? (
            // eslint-disable-next-line @next/next/no-img-element -- the site's own small wordmark or logo
            <img src={mark.src} alt="" width={mark.width} height={mark.height} className={styles.siteLogo} data-recolor={mark.recolor || undefined} />
          ) : (
            <span className={styles.siteName}>{s.name}</span>
          )}
        </Link>
        <AdminNav places={places} />
        <div className={styles.actions}>
          <AdminSearch items={searchItems} />
          <SeeOnSite href="/" to="where you were" className={styles.seeSite}><Eye size={18} weight="bold" aria-hidden="true" /> See my site</SeeOnSite>
          <AdminMobileMenu nav={nav} />
        </div>
      </header>
      {/* In a row of its own, so nothing in the bar above moves when a site opens. */}
      <ShopStatusLink key={paymentsNeeded ? 'pending' : 'ready'} live={live} preview={preview} openAsked={openAsked} shop={shop} paymentsNeeded={paymentsNeeded} />

      <div className={styles.main}>{children}</div>
      <AdminTabs places={places} />
    </div>
    </PaymentRequestProvider>
    </MenuDraftProvider>
    </ProductDraftProvider>
  );
}
