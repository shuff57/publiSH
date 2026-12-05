import Link from 'next/link';
import LegalPage from '@/components/LegalPage';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { LEGAL } from '@/lib/legal';
import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import { menuPrice } from '@/lib/format';

export const metadata = { title: 'Shipping and pickup' };
// Reads the live shipping settings, so this page always matches what checkout charges.
export const dynamic = 'force-dynamic';

export default async function ShippingPage() {
  const s = await getSettings(getD1());
  const rate =
    s.shippingFlat === 0
      ? 'Shipping is free on every order.'
      : `Shipping is a flat ${menuPrice(s.shippingFlat)} per order${s.freeShippingOver !== null ? `, and free on orders of ${menuPrice(s.freeShippingOver)} or more (before shipping)` : ''}.`;

  return (
    <BuiltPage pageKey="shipping" title="Shipping and pickup">
      <LegalPage title="Shipping and pickup">
        <h2>Where we ship</h2>
        <p>We ship within the United States only for now.</p>

        <h2>Cost</h2>
        <p>
          {rate} The shipping charge is shown in your cart and at checkout, and it is part of the total you pay.
          {s.pickupEnabled ? ' Local pickup is free.' : ''}
        </p>

        <h2>When it ships</h2>
        <ul>
          <li>
            <strong>Made to order:</strong> most pieces are printed after you order. Each piece page shows how long it
            usually takes, for example &ldquo;Ships in about 7 days&rdquo;. If you order several made-to-order pieces,
            they ship together when the slowest one is ready.
          </li>
          <li>
            <strong>Ready to ship and limited runs:</strong> these are already made, and our target is to send them
            within {LEGAL.inStockShipDays} business days. That is a target, not a guarantee.
          </li>
        </ul>
        <p>
          If an order will take noticeably longer than shown, we email you to tell you the new date. You can then
          wait, or ask us to cancel it for a full refund.
        </p>

        <h2>Tracking and order emails</h2>
        <p>
          You get an order confirmation as soon as you pay. After that, we email you when we change your order to
          being made, ready for pickup, shipped (with the carrier and tracking number), out for delivery, delivered
          or refunded. We do not email when an order goes back to &ldquo;received&rdquo;, and we cannot email an order
          whose customer record has been deleted. Every email links to your order&rsquo;s status page.
        </p>

        {s.pickupEnabled && (
          <>
            <h2>Local pickup</h2>
            <p>
              Choose Local pickup at checkout to collect your order yourself, free. {s.pickupNote}
            </p>
            <p>
              We do not publish the pickup address. When your order is ready, we email you the address and how to
              arrange a time. Orders are held for {LEGAL.pickupHoldDays} days after that email. If an order is not
              collected by then, we email you before doing anything else, and we can ship it instead if you pay the
              shipping.
            </p>
          </>
        )}

        <h2>Your address</h2>
        <p>
          Please check your shipping address at checkout. If it is wrong, email {LEGAL.supportEmail} as soon as
          possible; we can change it until the order ships. If a parcel comes back to us because the address was
          wrong, we will ship it again once you pay the new shipping.
        </p>

        <h2>Damage and lost parcels</h2>
        <p>
          If your order arrives damaged or does not arrive, see <Link href="/returns">Returns</Link>. Report damage
          within {LEGAL.damageReportDays} days of delivery.
        </p>
      </LegalPage>
    </BuiltPage>
  );
}
