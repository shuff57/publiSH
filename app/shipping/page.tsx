import { previewKind } from '@/lib/privacy-policy';
import { editedPolicy } from '@/components/policies/EditedPolicy';
import { ShippingBody, shippingRate } from '@/components/policies/ShippingBody';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import { notFound } from 'next/navigation';
import { hasOrderPolicies } from '@/lib/legal';
import { site, sellsOrSold } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';
import { canonicalAlternates } from '@/lib/canonical';

export async function generateMetadata() {
  return { title: 'Shipping and pickup', ...(await canonicalAlternates('/shipping')) };
}
// Reads the live shipping settings, so this page always matches what checkout charges.
export const dynamic = 'force-dynamic';

export default async function ShippingPage({ searchParams }: { searchParams?: Promise<{ pack?: string }> }) {
  // A site that takes orders by message ships nothing from here (its Terms say how ordering works).
  // Kept after selling is switched off: order emails and order pages link here.
  if (!hasOrderPolicies({ orderBy: site().orderBy, noShop: !sellsOrSold() })) notFound();
  // An admin can read the ready-made words (?pack=) even where the owner has their own copy (Admin → Policies).
  if (!(await previewKind((await searchParams)?.pack))) {
    const edited = await editedPolicy(getD1(), 'shipping');
    if (edited) return edited;
  }
  // 4U3D's words (pieces printed to order); any other shop says the same of its own items.
  const maker = site().shopWords === 'menu';
  const items = shopWords(site()).items[1];
  const s = await getSettings(getD1());
  const rate = shippingRate(s, Boolean(site().shippingNote));

  return (
    <BuiltPage pageKey="shipping" title="Shipping and pickup">
      <ShippingBody maker={maker} items={items} rate={rate} pickupEnabled={s.pickupEnabled} pickupNote={s.pickupNote} />
    </BuiltPage>
  );
}
