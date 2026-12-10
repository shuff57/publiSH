import Link from 'next/link';
import LegalPage from '@/components/LegalPage';
import { LEGAL } from '@/lib/legal';
import { menuPrice } from '@/lib/format';

/** The rate sentence, from the live shipping settings. */
export function shippingRate(s: { shippingFlat: number; freeShippingOver: number | null }): string {
  return s.shippingFlat === 0
    ? 'Shipping is free on every order.'
    : `Shipping is a flat ${menuPrice(s.shippingFlat)} per order${s.freeShippingOver !== null ? `, and free on orders of ${menuPrice(s.freeShippingOver)} or more (before shipping)` : ''}.`;
}

/**
 * The shipping page's words. `rate` is the sentence about the flat rate and `pickupNote` the owner's pickup note,
 * both read from the live shipping settings by the page (so this page always matches what checkout charges);
 * the policy picker's copy keeps them as tokens and fills them in from the same settings (lib/policy-convert.ts).
 */
export function ShippingBody({ maker, items, rate, pickupEnabled, pickupNote }: { maker: boolean; items: string; rate: string; pickupEnabled: boolean; pickupNote: string }) {
  return (
  <LegalPage title="Shipping and pickup">
    <h2>Where we ship</h2>
    <p>We ship within the United States only for now.</p>

    <h2>Cost</h2>
    <p>
      {rate} The shipping charge is shown in your cart and at checkout, and it is part of the total you pay.
      {pickupEnabled ? ' Local pickup is free.' : ''}
    </p>

    <h2>When it ships</h2>
    <ul>
      {maker ? (
        <li>
          <strong>Made to order:</strong> most pieces are printed after you order. Each piece page shows how long it
          usually takes, for example &ldquo;Ships in about 7 days&rdquo;. If you order several made-to-order pieces,
          they ship together when the slowest one is ready.
        </li>
      ) : (
        <li>
          <strong>Made to order:</strong> some {items} are made after you order. Their page shows how long that
          usually takes, for example &ldquo;Ships in about 7 days&rdquo;. If you order several of them, they ship
          together when the slowest one is ready.
        </li>
      )}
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

    {pickupEnabled && (
      <>
        <h2>Local pickup</h2>
        <p>
          Choose Local pickup at checkout to collect your order yourself, free. {pickupNote}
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
  );
}
