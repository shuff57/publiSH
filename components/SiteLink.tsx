'use client';

import Link from 'next/link';
import type { AnchorHTMLAttributes } from 'react';
import { useSite } from '@/components/SiteProvider';
import { isOtherPath } from '@/lib/other-paths';

/**
 * Every link in a site's own content (sections, menus, the footer): Next.js's <Link>, except a link to a path another
 * app serves on the same address (lib/other-paths.ts), which is a plain <a> so the browser loads it itself.
 */
export default function SiteLink({ href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const { otherPaths } = useSite();
  if (isOtherPath(href, otherPaths)) return <a href={href} {...rest} />;
  return <Link href={href} {...rest} />;
}
