import Image from 'next/image';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { getShopStatus } from '@/lib/go-live';
import { LEGAL, hasOrderPolicies } from '@/lib/legal';
import styles from './offline.module.css';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';
import { liftPlus } from '@/components/LiftPlus';

// Where shop pages send visitors while the shop is offline (Admin → Settings → Go Live).
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Opening soon', robots: { index: false, follow: false } };

export default async function OfflinePage() {
  const status = await getShopStatus(getD1());
  if (status.live) redirect('/');

  const brand = site();
  return (
    <div className={styles.page}>
      {brand.wordmark ? (
        <Image src={brand.wordmark.src} alt={brand.name} width={Math.round((brand.wordmark.width * 60) / brand.wordmark.height)} height={60} className={styles.mark} style={brand.wordmark.recolor ? undefined : { filter: 'none' }} priority />
      ) : (
        <p className={styles.mark}>{liftPlus(brand.name)}</p>
      )}
      <h1 className={styles.title}>{status.offlineMessage}</h1>
      <div className={styles.actions}>
        <Link href="/custom" className="btn">{shopWords(brand).ask}</Link>
        <a href={`mailto:${LEGAL.supportEmail}`} className="btn-outline">Email us</a>
      </div>
      <nav className={styles.legal} aria-label="Policies">
        {hasOrderPolicies(brand) && (
          <>
            <Link href="/shipping">Shipping</Link>
            <Link href="/returns">Returns</Link>
          </>
        )}
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/accessibility">Accessibility</Link>
      </nav>
    </div>
  );
}
