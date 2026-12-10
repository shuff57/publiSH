import Link from 'next/link';
import LegalPage from '@/components/LegalPage';
import { LEGAL } from '@/lib/legal';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';

/** 4U3D's own returns policy: printed, hand-finished pieces, bespoke pieces and repairs. */
export function MakerReturns() {
  const d = LEGAL.damageReportDays;
  return (
    <LegalPage title="Returns">
      <p>
        Every piece is chosen, printed and finished by hand, and most are made after you order, often with
        your choice of finish, size or name. Because of that, <strong>all sales are final</strong>: we do not
        accept returns or exchanges because you changed your mind or ordered the wrong option.
      </p>

      <h2>If something is wrong</h2>
      <p>
        If your piece arrives damaged, has a defect from printing or finishing, or is not what you ordered
        (for example the wrong finish, or a name spelled differently from what you typed), we will make it right.
      </p>
      <ul>
        <li>
          Email {LEGAL.supportEmail} within <strong>{d} days</strong> of delivery (or of picking it up), with your
          order number and a photo of the problem. Keep the packaging until we reply.
        </li>
        <li>
          We will reprint the piece and send it at no cost to you, or, if you prefer or a reprint is not possible
          (for example a limited run that is sold out), refund what you paid for it, including its share of
          shipping. Refunds go back to the original payment method; your bank may take a few days to show them.
        </li>
        <li>
          We review each report by hand and reply by email. We may ask you to send the piece back; if we do, we
          pay for the return label.
        </li>
      </ul>
      <p>
        A small variation from the photos is part of a printed, hand-finished piece: fine layer lines, slight
        differences in color between filament batches, and small marks where supports were removed are not
        defects.
      </p>

      <h2>Personalization</h2>
      <p>
        We print personalized text exactly as you type it at checkout. Please check spelling before you pay.
        If you spot a mistake right after ordering, email us straight away: if we have not started printing,
        we will fix it. Once a personalized piece is made with the text you entered, it cannot be changed or
        returned.
      </p>

      <h2>Lost or late deliveries</h2>
      <p>
        If tracking shows your order delivered but you cannot find it, or it has not arrived well after the
        expected date, email us with your order number and we will work with the carrier. See{' '}
        <Link href="/shipping">Shipping and pickup</Link>.
      </p>

      <h2>Bespoke pieces and repairs</h2>
      <p>
        Bespoke pieces and repairs are agreed with you by email before we make them, so they are final too. The same
        damage and defect promise above applies.
      </p>

      <p>
        Questions: {LEGAL.businessName} &middot; {LEGAL.supportEmail}
      </p>
    </LegalPage>
  );
}

/** Any other shop that takes orders on the site: all sales final, and damaged, faulty or wrong orders put right. */
export function ShopReturns() {
  const d = LEGAL.damageReportDays;
  const [item, items] = shopWords(site()).items;
  return (
    <LegalPage title="Returns">
      <p>
        <strong>All sales are final</strong>: we do not accept returns or exchanges because you changed your mind or
        ordered the wrong option.
      </p>

      <h2>If something is wrong</h2>
      <p>
        If your order arrives damaged, has a defect, or is not what you ordered (for example the wrong option, or a name
        spelled differently from what you typed), we will make it right.
      </p>
      <ul>
        <li>
          Email {LEGAL.supportEmail} within <strong>{d} days</strong> of delivery (or of picking it up), with your order
          number and a photo of the problem. Keep the packaging until we reply.
        </li>
        <li>
          We will replace the {item} and send it at no cost to you, or, if you prefer or a replacement is not possible
          (for example it has sold out), refund what you paid for it, including its share of shipping. Refunds go back to
          the original payment method; your bank may take a few days to show them.
        </li>
        <li>
          We review each report by hand and reply by email. We may ask you to send the {item} back; if we do, we pay for
          the return label.
        </li>
      </ul>

      <h2>Personalization</h2>
      <p>
        Personalized text is used exactly as you type it at checkout. Please check spelling before you pay. If you spot a
        mistake right after ordering, email us straight away: if we have not started on it, we will fix it. Once a
        personalized {item} is made with the text you entered, it cannot be changed or returned.
      </p>

      <h2>Lost or late deliveries</h2>
      <p>
        If tracking shows your order delivered but you cannot find it, or it has not arrived well after the expected
        date, email us with your order number and we will work with the carrier. See{' '}
        <Link href="/shipping">Shipping and pickup</Link>.
      </p>

      <p>
        Questions about {items} or orders: {LEGAL.businessName} &middot; {LEGAL.supportEmail}
      </p>
    </LegalPage>
  );
}
