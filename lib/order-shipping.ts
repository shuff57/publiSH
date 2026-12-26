import { getSettings } from '@/lib/catalog';
import { site } from '@/lib/site';
import { quotedShipping } from '@/lib/storefront';

/**
 * What an order's pages and email say about shipping on a shop that quotes it afterwards (SiteConfig.shippingNote).
 * `quoted` is the note that stands where a price would; `included` means the order came from a quote, whose price
 * already covers shipping.
 */
export async function orderShipping(db: D1Database, orderId: number, o: { shippingAmount?: number | null; taxAmount?: number | null; pickup: boolean }): Promise<{ quoted: string | null; included: boolean }> {
  const note = site().shippingNote;
  if (!note || o.shippingAmount || o.pickup) return { quoted: null, included: false };
  // SELECT *: a database without 0106 has no quote_id column, and naming it would fail the whole query.
  const row = await Promise.resolve()
    .then(() => db.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first<{ quote_id?: number | null; tax_calculation_id?: string | null }>())
    .catch(() => null);
  if (row?.quote_id) return { quoted: null, included: true };
  const flat = await getSettings(db).then((s) => s.shippingFlat, () => 0);
  // Tax worked out as $0 was still handled at checkout: the calculation id says so.
  return { quoted: quotedShipping(note, flat, false, Boolean(o.taxAmount || row?.tax_calculation_id)), included: false };
}
