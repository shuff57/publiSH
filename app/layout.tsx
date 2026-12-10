import type { Metadata, Viewport } from 'next';
import './globals.css';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import HideOnAdmin from '@/components/HideOnAdmin';
import AuthProvider from '@/components/AuthProvider';
import { CartProvider } from '@/lib/cart';
import { FONT_VARIABLE_CLASSES } from '@/lib/font-loaders';
import { getD1 } from '@/lib/db';
import { DEFAULT_MENUS, getSiteMenus } from '@/lib/site-menus';
import { DEFAULT_THEME, getSiteTheme, paletteOf, themeCss, photoToneCss } from '@/lib/site-theme';
import { siteDescription } from '@/lib/page-meta';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { publicSite, site } from '@/lib/site';
import SiteProvider from '@/components/SiteProvider';
import PreviewGuard from '@/components/PreviewGuard';
import { isOpenPreview, previewEmail, previewOff } from '@/lib/preview';
import { notesOnHere } from '@/lib/preview-notes-store';
import { previewHomes } from '@/lib/preview-home';
import { CHUNK_RECOVERY_JS } from '@/lib/chunk-recovery';
import { hasOrderPolicies } from '@/lib/legal';
import DiscountLink from '@/components/DiscountLink';
import { getSocialLinks, socialList } from '@/lib/social-links';

// Every page shows the menus and the site style from Admin → Pages (D1, cached per isolate for
// 15 seconds), so pages are rendered per request rather than built once.
export const dynamic = 'force-dynamic';

/** The site's name and description (lib/sites.ts, chosen by the Worker's SITE var). */
export function generateMetadata(): Metadata {
  const name = site().name;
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
    ...(site().showcase || isOpenPreview() ? { icons: { icon: [{ url: '/templates/publish/icon.svg', type: 'image/svg+xml' }], apple: '/templates/publish/apple-touch-icon.png' } } : {}),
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
  const p = paletteOf((theme ?? DEFAULT_THEME).palette);
  // A palette that follows the device gives the browser bar both colours.
  if (p.dark) {
    const n = paletteOf(p.dark);
    return { themeColor: [{ media: '(prefers-color-scheme: light)', color: p.bg }, { media: '(prefers-color-scheme: dark)', color: n.bg }], colorScheme: 'light dark' };
  }
  return { themeColor: p.bg, colorScheme: p.scheme };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // publiSH's template demos (lib/showcase.ts): no database, account, cart, header or footer. Each
  // demo page brings its own look and sample header.
  if (site().showcase) {
    return (
      <html lang="en" className={FONT_VARIABLE_CLASSES}>
        <head>
          <script id="chunk-recovery" dangerouslySetInnerHTML={{ __html: CHUNK_RECOVERY_JS }} />
        </head>
        <body>
          <SiteProvider site={publicSite()}>
            <main id="main-content" tabIndex={-1}>{children}</main>
          </SiteProvider>
        </body>
      </html>
    );
  }
  // A missing database (e.g. a bare `next start`) shows the built-in menus and look rather than no page.
  const [menus, theme, social] = await Promise.all([
    Promise.resolve()
      .then(() => getSiteMenus(getD1()))
      .catch(() => DEFAULT_MENUS),
    Promise.resolve()
      .then(() => getSiteTheme(getD1()))
      .catch(() => null),
    Promise.resolve()
      .then(() => getSocialLinks(getD1()))
      .then((s) => socialList(s.links))
      .catch(() => []),
  ]);
  const off = previewOff(site());
  const tone = site().photoTone === 'moody';
  return (
    <html lang="en" className={FONT_VARIABLE_CLASSES}>
      {/* Built only from fixed lists and checked colours (lib/site-theme.ts), never from free text. */}
      <head>
        {/* Reloads once if a script file is missing just after a deploy (lib/chunk-recovery.ts). */}
        <script id="chunk-recovery" dangerouslySetInnerHTML={{ __html: CHUNK_RECOVERY_JS }} />
        {theme ? (
          <style id="site-theme" dangerouslySetInnerHTML={{ __html: themeCss(theme, ':root', tone) }} />
        ) : (
          tone && <style id="site-theme" dangerouslySetInnerHTML={{ __html: photoToneCss() }} />
        )}
      </head>
      <body>
        <a href="#main-content" className="skip-link">Skip to main content</a>
        <SiteProvider site={publicSite()}>
        <AuthProvider>
          <CartProvider>
            <HideOnAdmin>
              <Header nav={menus.header} />
            </HideOnAdmin>
            <main id="main-content" tabIndex={-1}>{children}</main>
            <HideOnAdmin>
              <Footer studio={menus.footer} social={social} />
              {/* A share link's ?code= is kept for checkout (Admin → Discounts). */}
              {hasOrderPolicies() && <DiscountLink />}
              {off && <PreviewGuard off={off} name={site().name} login={previewEmail(site().key)} notes={notesOnHere()} homes={previewHomes(site())} />}
            </HideOnAdmin>
          </CartProvider>
        </AuthProvider>
        </SiteProvider>
      </body>
    </html>
  );
}
