'use client';

import { usePathname } from 'next/navigation';

/** Hides the shop header and footer in the admin and on the /offline page (it has its own). */
export default function HideOnAdmin({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname?.startsWith('/admin') || pathname === '/offline') return null;
  return <>{children}</>;
}
