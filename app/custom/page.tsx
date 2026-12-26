import { permanentRedirect } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { builtInMetadata } from '@/lib/site-pages';
import ContactPage from '@/components/ContactPage';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';
import { contactPathOf, queryString } from '@/lib/contact-path';

// Laid out in Admin → Pages → Bespoke pieces & repairs; reads ?piece= and ?topic= per request. A site whose contact
// page is at /contact (lib/contact-path.ts) sends visitors on there, keeping the query (a #part stays with the browser).
export const dynamic = 'force-dynamic';

type Query = Record<string, string | string[] | undefined>;

export async function generateMetadata() {
  return builtInMetadata(getD1(), 'custom', shopWords(site()).custom);
}

const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

export default async function CustomPage({ searchParams }: { searchParams: Promise<Query> }) {
  const q = await searchParams;
  if (contactPathOf(site()) === '/contact') permanentRedirect(`/contact${queryString(q)}`);
  return <ContactPage piece={one(q.piece)} topic={one(q.topic)} first={one(q.first)} second={one(q.second)} words={one(q.words)} />;
}
