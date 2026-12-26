'use client';

import type { ReactNode } from 'react';
import { startLook } from '@/lib/owner-look';

/** A link from the admin to a page of the site, in the same tab, with a bar there that leads back (lib/owner-look.ts). */
export default function SeeOnSite({ href, back, to, className, children }: {
  href: string;
  /** Where "Back to …" goes; this page when left out. */
  back?: string;
  /** What that place is called: "my classes". */
  to: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a href={href} className={className} onClick={() => startLook({ href: back ?? window.location.pathname + window.location.search, to })}>
      {children}
    </a>
  );
}
