import type { Metadata, Viewport } from 'next';
import './globals.css';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import LandAtTop from '@/components/LandAtTop';
import AnnouncementBar from '@/components/storefront/drop/AnnouncementBar';
import DropHeader from '@/components/storefront/drop/Header';
import DropFooter from '@/components/storefront/drop/Footer';
import ViewCartMiniBar from '@/components/storefront/drop/ViewCartMiniBar';
import TabBar from '@/components/storefront/drop/TabBar';
import { isDropStore } from '@/lib/storefront';
import { giftCardsOffered } from '@/lib/gift-cards';
import HideOnAdmin from '@/components/HideOnAdmin';
import OwnerLook from '@/components/OwnerLook';
import AuthProvider from '@/components/AuthProvider';
import { CartProvider } from '@/lib/cart';
import { FONT_VARIABLE_CLASSES } from '@/lib/font-loaders';
import { getD1 } from '@/lib/db';
import { builtInMenus, getSiteMenus } from '@/lib/site-menus';
import { visitInfo } from '@/lib/visit-site';
import { headerThatLeads, homeHasShop } from '@/lib/home-shop';
import { DEFAULT_THEME, getSiteCss, getSiteTheme, themeCss, themePalettes, photoToneCss } from '@/lib/site-theme';
import { THEME_MODE_JS } from '@/lib/theme-mode';
import { customCssForStyle } from '@/lib/custom-css';
import SiteCustomCss from '@/components/SiteCustomCss';
import { siteDescription } from '@/lib/page-meta';
import { contactPathOf } from '@/lib/contact-path';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { publicSite, site, siteTimeZone } from '@/lib/site';
import { formatToday } from '@/lib/today';
import SiteProvider from '@/components/SiteProvider';
import PreviewGuard from '@/components/PreviewGuard';
import { isOpenPreview, isTrial, previewEmail, previewOff } from '@/lib/preview';
import { notesOnHere } from '@/lib/preview-notes-store';
import { previewHomes } from '@/lib/preview-home';
import { CHUNK_RECOVERY_JS } from '@/lib/chunk-recovery';
import { hasOrderPolicies } from '@/lib/legal';
import DiscountLink from '@/components/DiscountLink';
import { getSocialLinks, socialList } from '@/lib/social-links';
import { iconsMetadata, siteIcons } from '@/lib/site-icons';
import { testScopeActive } from '@/lib/test-scope';
import { SampleForms } from '@/components/ContactEmbed';

// Every page shows the menus and the site style from Admin → Pages (D1, cached per isolate for
// 15 seconds), so pages are rendered per request rather than built once.
export const dynamic = 'force-dynamic';

/** The site's name and description (lib/sites.ts, chosen by the Worker's SITE var). */
export function generateMetadata(): Metadata {
  const name = site().name;
  const ownIcons = siteIcons(site());
  return {
    title: { default: name, template: `%s | ${name}` },
    description: siteDescription(),
    openGraph: {
      title: name,
      description: siteDescription(),
      type: 'website',
    },
    // publiSH's icons (its brand kit) on publiSH's own site and on an open preview (lib/preview.ts),
    // which has no icon of its own yet; the install manifest only on publiSH's site. Elsewhere the platform's.
    // A site with icons of its own (lib/site-icons.ts) shows those, in every stage.
    ...(ownIcons ? { icons: iconsMetadata(ownIcons) } : site().showcase || isOpenPreview() ? { icons: { icon: [{ url: '/templates/publish/icon.svg', type: 'image/svg+xml' }], apple: '/templates/publish/apple-touch-icon.png' } } : {}),
    ...(site().showcase ? { manifest: '/templates/publish/site.webmanifest' } : {}),
  };
}

/** The phone's browser bar takes the page colour of the chosen palette (the admin is always dark). */
export async function generateViewport(): Promise<Viewport> {
  const theme = site().showcase
    ? SHOWCASE_THEME
    : await Promise.resolve()
        .then(() => getSiteTheme(getD1()))
        .catch(() => null);
  const [p, n] = themePalettes(theme ?? DEFAULT_THEME);
  // A palette that follows the device gives the browser bar both colours.
  if (n && !p.manualDark) return { themeColor: [{ media: '(prefers-color-scheme: light)', color: p.bg }, { media: '(prefers-color-scheme: dark)', color: n.bg }], colorScheme: 'light dark' };
  return { themeColor: p.bg, colorScheme: p.scheme };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const sampleForms = testScopeActive();
  // publiSH's template demos (lib/showcase.ts): no database, account, cart, header or footer. Each
  // demo page brings its own look and sample header.
  if (site().showcase) {
    return (
      <html lang="en" className={FONT_VARIABLE_CLASSES} data-own-css="">
        <head>
          <script id="chunk-recovery" dangerouslySetInnerHTML={{ __html: CHUNK_RECOVERY_JS }} />
        </head>
        <body>
          <SiteProvider site={publicSite()}>
            <SampleForms active={sampleForms}><main id="main-content" tabIndex={-1}>{children}</main></SampleForms>
          </SiteProvider>
        </body>
      </html>
    );
  }
  // A missing database (e.g. a bare `next start`) shows the built-in menus and look rather than no page.
  const [siteMenus, theme, social, customCss, giftCards, currentMenu, visit, homeShop] = await Promise.all([
    Promise.resolve()
      .then(() => getSiteMenus(getD1()))
      .catch(() => builtInMenus(site())),
    Promise.resolve()
      .then(() => getSiteTheme(getD1()))
      .catch(() => null),
    Promise.resolve()
      .then(() => getSocialLinks(getD1()))
      .then((s) => socialList(s.links))
      .catch(() => []),
    // The site's own CSS, checked again and escaped for <style> (lib/custom-css.ts).
    Promise.resolve()
      .then(() => getSiteCss(getD1()))
      .then(customCssForStyle)
      .catch(() => ''),
    // Gift cards on sale (lib/gift-cards.ts): the footer links to them.
    Promise.resolve()
      .then(() => giftCardsOffered(getD1()))
      .catch(() => false),
    // The current collection, so the header underlines the shop's link (not Past menus) on its own pages.
    Promise.resolve()
      .then(() => getD1().prepare(`SELECT slug FROM menus WHERE status = 'current'`).first<{ slug: string }>())
      .then((r) => r?.slug ?? null)
      .catch(() => null),
    // The address, phone and hours for the footer (lib/visit-site.ts).
    Promise.resolve()
      .then(() => visitInfo(getD1()))
      .catch(() => null),
    Promise.resolve()
      .then(() => homeHasShop(getD1()))
      .catch(() => true),
  ]);
  const menus = { ...siteMenus, header: headerThatLeads(siteMenus.header, builtInMenus(site()).header, homeShop && currentMenu !== null) };
  const off = previewOff(site());
  // A drop shop has its own header, footer and phone tab bar (lib/storefront.ts).
  const drop = isDropStore(site());
  const instagram = social.find((l) => l.network === 'instagram')?.url ?? null;
  const copyright = drop
    ? await Promise.resolve()
        .then(() => getD1().prepare(`SELECT 1 AS ok FROM site_pages WHERE slug = 'copyright' AND published IS NOT NULL`).first())
        .then((r) => !!r)
        .catch(() => false)
    : false;
  // A header note's {today} and {year} as the server writes them, in the site's time zone (components/LiveDate.tsx).
  const now = new Date();
  const today = { date: formatToday(now, false, siteTimeZone()), year: formatToday(now, true, siteTimeZone()) };
  const tone = site().photoTone === 'moody';
  // The palette's dark is by the switch only (Palette.manualDark): the switch must not read the device (lib/theme-mode.ts).
  const ignoresDevice = !!theme?.toggle && !!themePalettes(theme)[0].manualDark;
  return (
    // suppressHydrationWarning: the visitor's Light / Dark choice is set on <html data-theme> by the early script
    // below, before React starts (lib/theme-mode.ts). It covers this element's own attributes only.
    <html lang="en" className={FONT_VARIABLE_CLASSES} data-theme-device={ignoresDevice ? 'ignore' : undefined} data-own-css={customCss || drop ? '' : undefined} suppressHydrationWarning={!!theme?.toggle}>
      {/* Built only from fixed lists and checked colours (lib/site-theme.ts), never from free text. */}
      <head>
        {/* Reloads once if a script file is missing just after a deploy (lib/chunk-recovery.ts). */}
        <script id="chunk-recovery" dangerouslySetInnerHTML={{ __html: CHUNK_RECOVERY_JS }} />
        {/* A visitor's own Light / Dark choice, before the first paint (lib/theme-mode.ts): only with the switch on. */}
        {theme?.toggle && <script id="theme-mode" dangerouslySetInnerHTML={{ __html: THEME_MODE_JS }} />}
        {theme ? (
          <style id="site-theme" dangerouslySetInnerHTML={{ __html: themeCss(theme, ':root', tone) }} />
        ) : (
          tone && <style id="site-theme" dangerouslySetInnerHTML={{ __html: photoToneCss() }} />
        )}
      </head>
      <body data-storefront={drop ? 'drop' : undefined}>
        <a href="#main-content" className="skip-link">Skip to main content</a>
        <SiteProvider site={publicSite()}>
        <SampleForms active={sampleForms}>
        <AuthProvider>
          <CartProvider>
            <HideOnAdmin>
              {drop ? (
                <>
                  <AnnouncementBar />
                  <DropHeader name={site().name} logo={site().logo} ownLogo={menus.headerInfo?.logo} nav={menus.header} instagram={instagram} themeToggle={!!theme?.toggle} currentMenu={currentMenu} />
                </>
              ) : (
                <Header nav={menus.header} themeToggle={!!theme?.toggle} info={menus.headerInfo} today={today} currentMenu={currentMenu} ownCss={!!customCss} visit={visit} contact={contactPathOf(site())} />
              )}
            </HideOnAdmin>
            <LandAtTop />
            <main id="main-content" tabIndex={-1}>{children}</main>
            <HideOnAdmin>
              {drop ? (
                <>
                  <DropFooter name={site().name} menus={menus.footer} social={social} giftCards={giftCards} copyright={copyright} />
                  <TabBar />
                  <ViewCartMiniBar />
                </>
              ) : (
                <Footer studio={menus.footer} social={social} giftCards={giftCards} visit={visit} />
              )}
              {/* A share link's ?code= is kept for checkout (Admin → Discounts). */}
              {hasOrderPolicies() && <DiscountLink />}
              {off && <PreviewGuard off={off} name={site().name} login={previewEmail(site().key)} notes={notesOnHere()} homes={previewHomes(site())} />}
            </HideOnAdmin>
            {/* A free trial is open to everyone (lib/open-site.ts asks the same). */}
            <OwnerLook closed={isOpenPreview() && !isTrial()} />
            {/* Last, so it wins ties with the site's own styles; never in the admin (SiteCustomCss). */}
            <SiteCustomCss css={customCss} />
          </CartProvider>
        </AuthProvider>
        </SampleForms>
        </SiteProvider>
      </body>
    </html>
  );
}
