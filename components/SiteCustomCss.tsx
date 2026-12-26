'use client';

import { usePathname } from 'next/navigation';
import { customCssAllowedOn } from '@/lib/custom-css';

/**
 * The site's custom CSS (lib/custom-css.ts) on its pages and the page editor's preview. Never in the admin (a site's
 * own CSS must not break the place where it is fixed), nor where people sign in or pay (customCssAllowedOn).
 * `css` is already checked and escaped on the server (customCssForStyle). Rendered after the site's own styles,
 * so it wins ties.
 */
export default function SiteCustomCss({ css }: { css: string }) {
  const pathname = usePathname() ?? '/';
  if (!css || !customCssAllowedOn(pathname)) return null;
  return <style id="site-custom-css" dangerouslySetInnerHTML={{ __html: css }} />;
}
