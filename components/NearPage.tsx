'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { nearPage, type NearLink } from '@/lib/near-page';
import styles from './NearPage.module.css';

/** On "Page not found": the page the address most likely meant, as the first thing to press. Nothing close: nothing shown. */
export default function NearPage({ links }: { links: NearLink[] }) {
  const near = nearPage(usePathname() ?? '', links);
  if (!near) return null;
  return (
    <div className={`site-container ${styles.near}`}>
      <p>Did you mean {near.label}?</p>
      <Link href={near.href} className="btn">Go to {near.label}</Link>
    </div>
  );
}
