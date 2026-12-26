import type { Metadata } from 'next';
import ResumeCart from './ResumeCart';
import styles from '@/app/review/[token]/review.module.css';

// The cart reminder's link back (lib/cart-reminders.ts): its path carries the cart, signed, with its expiry inside. This
// page puts those pieces back in the cart on this device (priced from the shop now; anything no longer for sale is left
// out) and goes to checkout. Never indexed or cached, and it sends no Referer (next.config.ts headers).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your cart', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ResumeCartPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <div className={`site-container ${styles.page}`}>
      <p className={styles.eyebrow}>Your cart</p>
      <h1 className={styles.title}>Picking up where you left off</h1>
      <ResumeCart token={token} />
    </div>
  );
}
