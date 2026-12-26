import BuiltPage from '@/components/site-sections/BuiltPage';
import { notFound } from 'next/navigation';
import { hasOrderPolicies } from '@/lib/legal';
import { getD1 } from '@/lib/db';
import { previewKind } from '@/lib/privacy-policy';
import { editedPolicy } from '@/components/policies/EditedPolicy';
import { MakerReturns, ShopReturns } from '@/components/policies/ReturnsBody';
import { site, sellsOrSold } from '@/lib/site';
import { canonicalAlternates } from '@/lib/canonical';

export async function generateMetadata() {
  return { title: 'Returns', ...(await canonicalAlternates('/returns')) };
}
// Laid out in Admin → Pages; the policy text itself stays as written here.
export const dynamic = 'force-dynamic';

export default async function ReturnsPage({ searchParams }: { searchParams?: Promise<{ pack?: string }> }) {
  // A site that takes orders by message has no Returns page: its Terms say what happens if something is wrong.
  // Kept after selling is switched off: order emails and order pages link here.
  if (!hasOrderPolicies({ orderBy: site().orderBy, noShop: !sellsOrSold() })) notFound();
  // An admin can read the ready-made words (?pack=) even where the owner has their own copy (Admin → Policies).
  if (!(await previewKind((await searchParams)?.pack))) {
    const edited = await editedPolicy(getD1(), 'returns');
    if (edited) return edited;
  }
  return (
    <BuiltPage pageKey="returns" title="Returns">
      {site().shopWords === 'menu' ? <MakerReturns /> : <ShopReturns />}
    </BuiltPage>
  );
}
