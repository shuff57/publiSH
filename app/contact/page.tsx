import { redirect } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { builtInMetadata } from '@/lib/site-pages';
import ContactPage from '@/components/ContactPage';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';
import { contactPathOf, queryString } from '@/lib/contact-path';
import DropContactPage from '@/components/storefront/drop/ContactPage';
import { isDropStore } from '@/lib/storefront';

// The contact page at /contact, for a site that keeps it there (lib/contact-path.ts); every other site sends
// visitors on to /custom. A drop store (lib/storefront.ts) has its own page and form here.
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  if (contactPathOf(site()) !== '/contact') return {};
  return builtInMetadata(getD1(), 'custom', shopWords(site()).custom);
}

const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

export default async function ContactAddress({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = site();
  if (isDropStore(s)) return <DropContactPage intro={s.contactIntro} />;
  const q = await searchParams;
  // Every other site keeps it at /custom, where /contact has always sent visitors: a temporary 307 with the query kept,
  // as next.config.ts redirects() did before.
  if (contactPathOf(site()) !== '/contact') redirect(`/custom${queryString(q)}`);
  return <ContactPage piece={one(q.piece)} topic={one(q.topic)} first={one(q.first)} second={one(q.second)} words={one(q.words)} />;
}
