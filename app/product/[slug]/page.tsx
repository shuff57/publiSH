// A drop shop's product addresses: the piece page under the address the shop has always used.
import { notFound } from 'next/navigation';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';
import PiecePage, { generateMetadata as pieceMetadata } from '@/app/piece/[slug]/page';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata(props: Props) {
  return isDropStore(site()) ? pieceMetadata(props) : {};
}

export default async function ProductRoute({ params }: Props) {
  if (!isDropStore(site())) notFound();
  return <PiecePage params={Promise.resolve({ slug: (await params).slug, product: true })} />;
}
