// A drop shop's list of everything it sells. On every other site /products is the home page, as before.
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import ProductsPage from '@/components/storefront/drop/ProductsPage';
import { canonicalAlternates } from '@/lib/canonical';
import { getMenuView, listPublicMenus } from '@/lib/catalog';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return isDropStore(site()) ? { title: 'Products', ...(await canonicalAlternates('/products')) } : {};
}

export default async function Products({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  // A visitor's campaign tags travel with them, as they did when this was a next.config redirect.
  if (!isDropStore(site())) {
    const kept = new URLSearchParams(Object.entries(query).flatMap(([k, v]) => (v === undefined ? [] : [v].flat().map((x): [string, string] => [k, x])))).toString();
    redirect(kept ? `/?${kept}` : '/');
  }
  const { search } = query;
  const db = getD1();
  const menus = await listPublicMenus(db);
  const views = (await Promise.all(menus.map((m) => getMenuView(db, m.slug)))).filter((v) => v !== null).filter((v) => v.pieces.length > 0);
  return <ProductsPage views={views} query={(typeof search === 'string' ? search : '').trim().slice(0, 100)} />;
}
