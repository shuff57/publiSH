import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { site } from '@/lib/site';
import CardSignIn from '@/components/showcase/CardSignIn';
import { CardShell, cardStyles as styles } from '@/components/showcase/CardShell';
import { makersLink } from '@/lib/makers-menu';
import { marketShopEnabled, shopMessageReturn } from '@/lib/market-shop-pilot';

// The free card's emailed sign-in link lands here (lib/market-cards.ts). publiSH's own site only; never cached,
// indexed or referred (lib/showcase.ts), and the visitor counter is not loaded on it.
export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return site().showcase ? { title: 'Sign in', robots: { index: false, follow: false }, referrer: 'same-origin' } : {};
}

export default async function CardSignInPage({ searchParams }: { searchParams?: Promise<{ shop?: string; next?: string }> }) {
  if (!site().showcase) notFound();
  const query = await searchParams;
  const shop = query?.shop === '1' && marketShopEnabled();
  return (
    <CardShell makers={await makersLink()}>
      <div className={styles.card}>
        <CardSignIn shop={shop} next={shop ? shopMessageReturn(query?.next) : ''} />
      </div>
    </CardShell>
  );
}
