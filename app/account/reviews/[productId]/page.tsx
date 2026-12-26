import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import { notFound, redirect } from 'next/navigation';
import Reviews from '@/components/storefront/drop/Reviews';
import { getD1 } from '@/lib/db';
import { pathId, reviewViewer } from '@/lib/review-api';
import { reviewableProduct } from '@/lib/reviews';
import { site } from '@/lib/site';
import { isDropStore, piecePath } from '@/lib/storefront';
import account from '../../account.module.css';

export const metadata = { title: 'Product reviews' };

/**
 * One product's reviews where signing in works. A drop shop at its own domain shows them on its product pages, but the
 * session lives on the lefthanddev address (lib/site-domain.ts: /account and /login never leave it), so writing,
 * voting, replying and reporting happen here. Signed out: to the login page, and back here.
 */
export default async function ProductReviewsPage({ params }: { params: Promise<{ productId: string }> }) {
  if (!isDropStore(site())) notFound();
  const id = pathId((await params).productId);
  const product = id ? await reviewableProduct(getD1(), id) : null;
  if (!product) notFound();
  const viewer = await reviewViewer();
  if (!viewer.customerId && !viewer.isAdmin) redirect(`/login?callbackUrl=${encodeURIComponent(`/account/reviews/${product.id}`)}`);

  return (
    <div className={account.page}>
      {/* A plain link: the product page may be on the site's own domain. */}
      <a href={piecePath(site(), product.slug)} className={account.back}>
        <ArrowLeft size={14} weight="light" aria-hidden="true" /> {product.name}
      </a>
      <h1 className={account.title}>Reviews of {product.name}</h1>
      <Reviews productId={product.id} />
    </div>
  );
}
