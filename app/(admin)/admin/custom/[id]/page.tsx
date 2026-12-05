import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import { DEFAULT_EXPIRY_DAYS, getListing } from '@/lib/private-listings';
import CustomForm from '@/components/admin-ui/CustomForm';

export const metadata = { title: 'Private listing' };
export const dynamic = 'force-dynamic';

export default async function EditCustomPage({ params }: { params: Promise<{ id: string }> }) {
  const listing = await getListing(getD1(), Number((await params).id));
  if (!listing) notFound();
  const { piece } = listing;
  // The link to copy uses the site this admin is on (production or staging).
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? '';
  const origin = host ? `${h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https')}://${host}` : '';
  return (
    <CustomForm
      defaultDays={DEFAULT_EXPIRY_DAYS}
      origin={origin}
      listing={{
        id: piece.id,
        token: listing.token,
        name: piece.name,
        story: piece.story,
        price: piece.price,
        images: piece.images,
        forNote: listing.forNote,
        expiresOn: listing.expiresAt ? listing.expiresAt.slice(0, 10) : null,
        status: listing.status,
      }}
    />
  );
}
